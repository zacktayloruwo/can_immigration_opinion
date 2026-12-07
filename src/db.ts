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
  // percentage mode only
  share_low?: number
  share_mid?: number | null
  share_high?: number
  n?: number
  has_mid?: boolean
}

export interface TrendPoint {
  group: string
  seg: number
  date: Date
  estimate: number
  lower: number | null   // 95% confidence band (null where loess gives none)
  upper: number | null
}

const band = (x: unknown) => (x == null || !Number.isFinite(Number(x)) ? null : Number(x))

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
  for (const f of ['estimates', 'trends', 'percentages', 'pct_trends']) {
    await db.registerFileURL(`${f}.parquet`, abs(`data/${f}.parquet`),
      duckdb.DuckDBDataProtocol.HTTP, false)
  }
  conn = await db.connect()
  await conn.query(`CREATE TABLE estimates AS SELECT * FROM 'estimates.parquet'`)
  await conn.query(`CREATE TABLE trends AS SELECT * FROM 'trends.parquet'`)
  await conn.query(`CREATE TABLE percentages AS SELECT * FROM 'percentages.parquet'`)
  await conn.query(`CREATE TABLE pct_trends AS SELECT * FROM 'pct_trends.parquet'`)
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
    `SELECT "group", seg, year, estimate, lower, upper
       FROM trends
      WHERE dv = ? AND iv = ? AND year >= ? AND year < ?
      ORDER BY "group", seg, year`,
    [dv, iv, from, to + 1]
  )
  return r.map((d) => ({
    group: d.group as string,
    seg: Number(d.seg),
    date: yearToDate(Number(d.year)),
    estimate: Number(d.estimate),
    lower: band(d.lower),
    upper: band(d.upper)
  }))
}

// Weighted % of each group on one side of the question ('high', 'mid', 'low')
// or the net (high minus low, in percentage points).
export async function queryPct(dv: string, iv: string, side: string, from: number, to: number): Promise<Estimate[]> {
  const r = await rows(
    `SELECT "group", file_id, source, date, year, pct, lower, upper,
            share_low, share_mid, share_high, n, has_mid
       FROM percentages
      WHERE dv = ? AND iv = ? AND side = ? AND year >= ? AND year < ?
      ORDER BY year`,
    [dv, iv, side, from, to + 1]
  )
  return r.map((d) => ({
    group: d.group as string,
    file_id: d.file_id as string,
    source: d.source as string,
    date: new Date(`${d.date as string}T00:00:00Z`),
    year: Number(d.year),
    estimate: Number(d.pct),
    lower: Number(d.lower),
    upper: Number(d.upper),
    share_low: Number(d.share_low),
    share_mid: d.share_mid == null ? null : Number(d.share_mid),
    share_high: Number(d.share_high),
    n: Number(d.n),
    has_mid: Boolean(d.has_mid)
  }))
}

export async function queryPctTrends(dv: string, iv: string, side: string, from: number, to: number): Promise<TrendPoint[]> {
  const r = await rows(
    `SELECT "group", seg, year, pct, lower, upper
       FROM pct_trends
      WHERE dv = ? AND iv = ? AND side = ? AND year >= ? AND year < ?
      ORDER BY "group", seg, year`,
    [dv, iv, side, from, to + 1]
  )
  return r.map((d) => ({
    group: d.group as string,
    seg: Number(d.seg),
    date: yearToDate(Number(d.year)),
    estimate: Number(d.pct),
    lower: band(d.lower),
    upper: band(d.upper)
  }))
}

// How many of this question's surveys offered a middle option?
export async function middleInfo(dv: string): Promise<{ withMid: number; surveys: number }> {
  const r = await rows(
    `SELECT count(*) FILTER (WHERE has_mid) AS w, count(*) AS n
       FROM (SELECT DISTINCT file_id, has_mid FROM percentages WHERE dv = ?)`, [dv])
  return { withMid: Number(r[0].w), surveys: Number(r[0].n) }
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
