// DuckDB-WASM setup and queries. The engine runs in a web worker; the two
// Parquet files are registered by URL and loaded into in-memory tables once.
import * as duckdb from '@duckdb/duckdb-wasm'
import mvpWasm from '@duckdb/duckdb-wasm/dist/duckdb-mvp.wasm?url'
import mvpWorker from '@duckdb/duckdb-wasm/dist/duckdb-browser-mvp.worker.js?url'
import ehWasm from '@duckdb/duckdb-wasm/dist/duckdb-eh.wasm?url'
import ehWorker from '@duckdb/duckdb-wasm/dist/duckdb-browser-eh.worker.js?url'

export interface Estimate {
  group: string
  file_id: string
  source: string
  date: Date
  year: number
  estimate: number
  lower: number
  upper: number
}

export interface TrendPoint {
  group: string
  seg: number
  date: Date
  estimate: number
}

let conn: duckdb.AsyncDuckDBConnection | null = null

const bundles: duckdb.DuckDBBundles = {
  mvp: { mainModule: mvpWasm, mainWorker: mvpWorker },
  eh: { mainModule: ehWasm, mainWorker: ehWorker }
}

function abs(path: string): string {
  return new URL(path, document.baseURI).href
}

export async function initDb(): Promise<void> {
  const bundle = await duckdb.selectBundle(bundles)
  const worker = new Worker(bundle.mainWorker!)
  const db = new duckdb.AsyncDuckDB(new duckdb.VoidLogger(), worker)
  await db.instantiate(bundle.mainModule, bundle.pthreadWorker)
  for (const f of ['estimates', 'trends']) {
    await db.registerFileURL(`${f}.parquet`, abs(`data/${f}.parquet`),
      duckdb.DuckDBDataProtocol.HTTP, false)
  }
  conn = await db.connect()
  await conn.query(`CREATE TABLE estimates AS SELECT * FROM 'estimates.parquet'`)
  await conn.query(`CREATE TABLE trends AS SELECT * FROM 'trends.parquet'`)
}

// decimal year -> Date (inverse of lubridate::decimal_date)
export function yearToDate(y: number): Date {
  const yr = Math.floor(y)
  const start = Date.UTC(yr, 0, 1)
  const end = Date.UTC(yr + 1, 0, 1)
  return new Date(start + (y - yr) * (end - start))
}

async function rows(sql: string, params: unknown[]): Promise<Record<string, unknown>[]> {
  if (!conn) throw new Error('database not ready')
  const stmt = await conn.prepare(sql)
  try {
    const t = await stmt.query(...params)
    return t.toArray().map((r) => r.toJSON())
  } finally {
    await stmt.close()
  }
}

export async function queryEstimates(dv: string, iv: string, from: number, to: number): Promise<Estimate[]> {
  const r = await rows(
    `SELECT "group", file_id, source, date, year, estimate, lower, upper
       FROM estimates
      WHERE dv = ? AND iv = ? AND year >= ? AND year < ?
      ORDER BY year`,
    [dv, iv, from, to + 1]
  )
  return r.map((d) => ({
    group: d.group as string,
    file_id: d.file_id as string,
    source: d.source as string,
    date: new Date(`${d.date as string}T00:00:00Z`),
    year: Number(d.year),
    estimate: Number(d.estimate),
    lower: Number(d.lower),
    upper: Number(d.upper)
  }))
}

export async function queryTrends(dv: string, iv: string, from: number, to: number): Promise<TrendPoint[]> {
  const r = await rows(
    `SELECT "group", seg, year, estimate
       FROM trends
      WHERE dv = ? AND iv = ? AND year >= ? AND year < ?
      ORDER BY "group", seg, year`,
    [dv, iv, from, to + 1]
  )
  return r.map((d) => ({
    group: d.group as string,
    seg: Number(d.seg),
    date: yearToDate(Number(d.year)),
    estimate: Number(d.estimate)
  }))
}

// Surveys available per year for the selected DV and grouping (for the
// range selector's density strip).
export async function querySurveyYears(dv: string, iv: string): Promise<number[]> {
  const r = await rows(
    `SELECT DISTINCT file_id, floor(year) AS y FROM estimates WHERE dv = ? AND iv = ?`,
    [dv, iv]
  )
  return r.map((d) => Number(d.y))
}
