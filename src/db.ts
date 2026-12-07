// DuckDB-WASM setup and queries. The engine runs in a web worker; the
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
  n?: number            // respondents in the group (unweighted)
  n_w?: number          // weighted N (sum of survey weights; weights average 1)
  // percentage mode only
  share_low?: number
  share_mid?: number | null
  share_high?: number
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

const TABLES = ['estimates', 'trends', 'percentages', 'pct_trends', 'gaps', 'gap_trends']

export async function initDb(): Promise<void> {
  const bundle = await duckdb.selectBundle(bundles)
  const worker = new Worker(bundle.mainWorker!)
  const db = new duckdb.AsyncDuckDB(new duckdb.VoidLogger(), worker)
  await db.instantiate(bundle.mainModule, bundle.pthreadWorker)
  for (const f of TABLES) {
    await db.registerFileURL(`${f}.parquet`, abs(`data/${f}.parquet`),
      duckdb.DuckDBDataProtocol.HTTP, false)
  }
  conn = await db.connect()
  await Promise.all(TABLES.map((f) => conn!.query(`CREATE TABLE ${f} AS SELECT * FROM '${f}.parquet'`)))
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
    `SELECT "group", file_id, source, date, year, estimate, lower, upper, n, n_w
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
    upper: Number(d.upper),
    n: Number(d.n),
    n_w: Number(d.n_w)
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
            share_low, share_mid, share_high, n, n_w, has_mid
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
    n_w: Number(d.n_w),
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

// Within-survey gap between two groups, A minus B. The table stores each
// pair once (in menu order); the other order is the same gap with its sign
// (and CI) flipped. side is '' for the average-position view.
export interface GapRow extends Estimate { a: number; b: number; n_a: number; n_b: number }

export async function queryGaps(mode: string, side: string, dv: string, iv: string, a: string, b: string,
  from: number, to: number): Promise<GapRow[]> {
  const r = await rows(
    `SELECT file_id, source, date, year,
            CASE WHEN group_a = ? THEN a ELSE b END AS va,
            CASE WHEN group_a = ? THEN b ELSE a END AS vb,
            CASE WHEN group_a = ? THEN n_a ELSE n_b END AS na,
            CASE WHEN group_a = ? THEN n_b ELSE n_a END AS nb,
            CASE WHEN group_a = ? THEN gap ELSE -gap END AS g,
            CASE WHEN group_a = ? THEN lower ELSE -upper END AS lo,
            CASE WHEN group_a = ? THEN upper ELSE -lower END AS hi
       FROM gaps
      WHERE mode = ? AND side = ? AND dv = ? AND iv = ?
        AND ((group_a = ? AND group_b = ?) OR (group_a = ? AND group_b = ?))
        AND year >= ? AND year < ?
      ORDER BY year`,
    [a, a, a, a, a, a, a, mode, side, dv, iv, a, b, b, a, from, to + 1]
  )
  return r.map((d) => ({
    group: 'gap',
    file_id: d.file_id as string,
    source: d.source as string,
    date: new Date(`${d.date as string}T00:00:00Z`),
    year: Number(d.year),
    estimate: Number(d.g),
    lower: Number(d.lo),
    upper: Number(d.hi),
    a: Number(d.va),
    b: Number(d.vb),
    n_a: Number(d.na),
    n_b: Number(d.nb)
  }))
}

export async function queryGapTrends(mode: string, side: string, dv: string, iv: string, a: string, b: string,
  from: number, to: number): Promise<TrendPoint[]> {
  const r = await rows(
    `SELECT seg, year,
            CASE WHEN group_a = ? THEN gap ELSE -gap END AS g,
            CASE WHEN group_a = ? THEN lower ELSE -upper END AS lo,
            CASE WHEN group_a = ? THEN upper ELSE -lower END AS hi
       FROM gap_trends
      WHERE mode = ? AND side = ? AND dv = ? AND iv = ?
        AND ((group_a = ? AND group_b = ?) OR (group_a = ? AND group_b = ?))
        AND year >= ? AND year < ?
      ORDER BY seg, year`,
    [a, a, a, mode, side, dv, iv, a, b, b, a, from, to + 1]
  )
  return r.map((d) => ({
    group: 'gap',
    seg: Number(d.seg),
    date: yearToDate(Number(d.year)),
    estimate: Number(d.g),
    lower: band(d.lo),
    upper: band(d.hi)
  }))
}

// How many of this question's surveys offered a middle option?
export async function middleInfo(dv: string): Promise<{ withMid: number; surveys: number }> {
  const r = await rows(
    `SELECT count(*) FILTER (WHERE has_mid) AS w, count(*) AS n
       FROM (SELECT DISTINCT file_id, has_mid FROM percentages WHERE dv = ?)`, [dv])
  return { withMid: Number(r[0].w), surveys: Number(r[0].n) }
}

// Full answer breakdown per group and survey (Breakdown view, survey card). The
// shares are carried on every side's row, so read them from the 'high' rows.
export interface ShareRow {
  group: string; file_id: string; source: string; date: Date; year: number
  low: number; mid: number | null; high: number; has_mid: boolean; n: number; n_w: number
  // "strongly" shares (scale endpoints); null where the survey doesn't grade that side
  low_strong: number | null; high_strong: number | null
}
export async function queryShares(dv: string, iv: string, from: number, to: number): Promise<ShareRow[]> {
  const r = await rows(
    `SELECT "group", file_id, source, date, year, share_low, share_mid, share_high, has_mid, n, n_w,
            share_low_strong, share_high_strong
       FROM percentages
      WHERE dv = ? AND iv = ? AND side = 'high' AND year >= ? AND year < ?
      ORDER BY year`,
    [dv, iv, from, to + 1]
  )
  return r.map((d) => ({
    group: d.group as string,
    file_id: d.file_id as string,
    source: d.source as string,
    date: new Date(`${d.date as string}T00:00:00Z`),
    year: Number(d.year),
    low: Number(d.share_low),
    mid: d.share_mid == null ? null : Number(d.share_mid),
    high: Number(d.share_high),
    has_mid: Boolean(d.has_mid),
    n: Number(d.n),
    n_w: Number(d.n_w),
    low_strong: d.share_low_strong == null ? null : Number(d.share_low_strong),
    high_strong: d.share_high_strong == null ? null : Number(d.share_high_strong)
  }))
}

// Survey vendors, alphabetical (case-insensitive, so "Canadian…" precedes "CVPA…")
export async function querySources(): Promise<{ source: string; surveys: number }[]> {
  const r = await rows(
    `SELECT source, count(DISTINCT file_id) AS n FROM percentages GROUP BY source`, [])
  return r.map((d) => ({ source: d.source as string, surveys: Number(d.n) }))
    .sort((a, b) => a.source.localeCompare(b.source, 'en-CA', { sensitivity: 'base' }))
}
