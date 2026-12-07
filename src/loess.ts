// Loess trend with a 95% band, fitted in the browser. Used only when some
// survey vendors are filtered out, so the precomputed trends (fitted in R on
// every survey) no longer apply. Mirrors the export script's fit_trend():
// R's loess(estimate ~ year) defaults — local quadratic, tricube weights,
// span 0.75, gaussian — and geom_smooth's band, fit ± t(0.975, df) × se.
// Like R, the fit is computed exactly at k-d tree vertices and interpolated
// between them, and the residual degrees of freedom use R's approximation.

export interface Fitted { x: number; estimate: number; lower: number | null; upper: number | null }

const SPAN = 0.75

// Operator rows at x0: fit(x0) = Σ l_i y_i and slope(x0) = Σ dl_i y_i
function opRows(xs: number[], x0: number): { l: number[]; dl: number[] } | null {
  const n = xs.length
  const q = Math.floor(n * SPAN)
  const d = xs.map((x) => Math.abs(x - x0))
  const sorted = [...d].sort((a, b) => a - b)
  let h = sorted[Math.max(0, q - 1)]
  if (!(h > 0)) h = sorted.find((v) => v > 0) ?? 1
  h *= 1 + 1e-12
  const w = d.map((v) => (v < h ? (1 - (v / h) ** 3) ** 3 : 0))
  // weighted normal equations for b0 + b1 u + b2 u², u = x - x0
  const S = [[0, 0, 0], [0, 0, 0], [0, 0, 0]]
  for (let i = 0; i < n; i++) {
    if (w[i] === 0) continue
    const u = xs[i] - x0
    const z = [1, u, u * u]
    for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) S[a][b] += w[i] * z[a] * z[b]
  }
  const cof = (r: number, c: number) => {
    const rs = [0, 1, 2].filter((k) => k !== r), cs = [0, 1, 2].filter((k) => k !== c)
    return ((r + c) % 2 ? -1 : 1) * (S[rs[0]][cs[0]] * S[rs[1]][cs[1]] - S[rs[0]][cs[1]] * S[rs[1]][cs[0]])
  }
  const det = S[0][0] * cof(0, 0) + S[0][1] * cof(0, 1) + S[0][2] * cof(0, 2)
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12 * Math.max(1, S[0][0] ** 3)) return null
  // rows 0 and 1 of S⁻¹ (symmetric: inverse[r][c] = cof(c, r) / det)
  const inv = (r: number, c: number) => cof(c, r) / det
  const l = xs.map((x, i) => { const u = x - x0; return w[i] * (inv(0, 0) + inv(0, 1) * u + inv(0, 2) * u * u) })
  const dl = xs.map((x, i) => { const u = x - x0; return w[i] * (inv(1, 0) + inv(1, 1) * u + inv(1, 2) * u * u) })
  return { l, dl }
}

// R's default surface = "interpolate": exact fits (value and slope) only at
// the vertices of a k-d tree over x, cubic Hermite interpolation between them.
// Cells are cut at their median point until they hold at most floor(n × span × 0.2)
// points; the outer vertices sit 0.5% of the range beyond the data.
interface Surface { v: number[]; ops: { l: number[]; dl: number[] }[] }

function buildSurface(xs: number[]): Surface | null {
  const n = xs.length
  const fc = Math.floor(n * SPAN * 0.2)
  const sx = [...xs].sort((a, b) => a - b)
  const lo = sx[0], hi = sx[n - 1]
  const mu = 0.005 * Math.max(hi - lo, 1e-10 * Math.max(Math.abs(lo), Math.abs(hi)) + 1e-30)
  const verts = new Set<number>([lo - mu, hi + mu])
  const split = (l: number, u: number, a: number, b: number) => {   // points sx[l..u] in cell [a, b]
    if (u - l + 1 <= fc) return
    // R (ehg124): m = (l + u) / 2 in 1-based indices, cut at that point's x;
    // if it ties with the next point, try m+1, m-1, m+2, m-2, … for the
    // nearest cut between distinct values
    let m = Math.floor((l + u + 2) / 2) - 1
    let off = 0
    while (m + off < u && m + off >= l) {
      if (sx[m + off] !== sx[m + off + 1]) { m += off; break }
      off = -off
      if (off >= 0) off += 1
    }
    const v = sx[m]
    if (!(v > a && v < b)) return
    verts.add(v)
    split(l, m, a, v)
    split(m + 1, u, v, b)
  }
  split(0, n - 1, lo - mu, hi + mu)
  const v = [...verts].sort((a, b) => a - b)
  const ops = []
  for (const x of v) { const r = opRows(xs, x); if (!r) return null; ops.push(r) }
  return { v, ops }
}

// Interpolated operator row at x
function surfRow(s: Surface, x: number): number[] {
  let k = 0
  while (k < s.v.length - 2 && x > s.v[k + 1]) k++
  const v0 = s.v[k], v1 = s.v[k + 1], h = v1 - v0, t = (x - v0) / h
  const p0 = (1 - t) ** 2 * (1 + 2 * t), p1 = t * t * (3 - 2 * t)
  const q0 = t * (1 - t) ** 2 * h, q1 = -t * t * (1 - t) * h
  const A = s.ops[k], B = s.ops[k + 1]
  return A.l.map((_, i) => p0 * A.l[i] + p1 * B.l[i] + q0 * A.dl[i] + q1 * B.dl[i])
}

// ── R's lowesa / ehg141 (one predictor, degree 2) ────────────────────────────
// Approximate delta1 = tr((I-L)ᵀ(I-L)) and delta2 = tr(((I-L)ᵀ(I-L))²) from
// trace(L), with Cleveland's fitted constants (R's loessf.f).

// ehg176: cubic Hermite interpolation over a fixed table (vertex, value, slope)
const E176: [number, number, number][] = ([
  [-0.005, -9.0572e-2, 4.4844], [1.005, -1.0856e-2, -0.7736], [0.3705, -5.3718e-2, -0.3495],
  [0.2017, 2.6152e-2, -0.7286], [0.5591, -5.8387e-2, 0.1611], [0.1204, 9.5807e-2, -0.7978],
  [0.2815, -3.1926e-2, -0.4457], [0.4536, -6.4170e-2, 3.2813e-2], [0.7132, -2.0636e-2, 0.3350],
  [0.8751, 4.0172e-2, -4.1032e-2]
] as [number, number, number][]).sort((a, b) => a[0] - b[0])

function hermite(tab: [number, number, number][], x: number): number {
  let k = 0
  while (k < tab.length - 2 && x > tab[k + 1][0]) k++
  const [v0, g0, s0] = tab[k], [v1, g1, s1] = tab[k + 1]
  const h = v1 - v0, t = (x - v0) / h
  return (1 - t) ** 2 * (1 + 2 * t) * g0 + t * t * (3 - 2 * t) * g1 + (t * (1 - t) ** 2 * s0 - t * t * (1 - t) * s1) * h
}

function approxDeltas(trl: number, n: number): [number, number] {
  const k = 3   // parameters of a local quadratic in one predictor
  const corx = Math.sqrt(k / n)
  const z = Math.min(1, Math.max(0, (Math.sqrt(k / trl) - corx) / (1 - corx)))
  const c4 = Math.exp(hermite(E176, z))
  // c(13..15) and c(37..39): d = 1, degree 2
  const f = (c1: number, c2: number, c3: number) => n - trl * Math.exp(c1 * z ** c2 * (1 - z) ** c3 * c4)
  return [f(0.1611761, 0.3091323, 0.4401023), f(0.2075670, 0.2822574, 0.2369957)]
}

// ── Student t quantile (regularised incomplete beta + bisection) ─────────────

function lgamma(x: number): number {
  const c = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5]
  let y = x
  const t = x + 5.5 - (x + 0.5) * Math.log(x + 5.5)
  let s = 1.000000000190015
  for (const k of c) s += k / ++y
  return -t + Math.log(2.5066282746310005 * s / x)
}
function betacf(a: number, b: number, x: number): number {
  let c = 1, d = 1 - (a + b) * x / (a + 1)
  d = 1 / (Math.abs(d) < 1e-30 ? 1e-30 : d)
  let h = d
  for (let m = 1; m <= 200; m++) {
    const m2 = 2 * m
    let aa = m * (b - m) * x / ((a + m2 - 1) * (a + m2))
    d = 1 + aa * d; d = 1 / (Math.abs(d) < 1e-30 ? 1e-30 : d)
    c = 1 + aa / c; if (Math.abs(c) < 1e-30) c = 1e-30
    h *= d * c
    aa = -(a + m) * (a + b + m) * x / ((a + m2) * (a + m2 + 1))
    d = 1 + aa * d; d = 1 / (Math.abs(d) < 1e-30 ? 1e-30 : d)
    c = 1 + aa / c; if (Math.abs(c) < 1e-30) c = 1e-30
    const del = d * c
    h *= del
    if (Math.abs(del - 1) < 1e-12) break
  }
  return h
}
function ibeta(a: number, b: number, x: number): number {
  if (x <= 0) return 0
  if (x >= 1) return 1
  const bt = Math.exp(lgamma(a + b) - lgamma(a) - lgamma(b) + a * Math.log(x) + b * Math.log(1 - x))
  return x < (a + 1) / (a + b + 2) ? bt * betacf(a, b, x) / a : 1 - bt * betacf(b, a, 1 - x) / b
}
// upper-tail probability P(T > t), t > 0
const tUpper = (t: number, df: number) => 0.5 * ibeta(df / 2, 0.5, df / (df + t * t))
export function qt975(df: number): number {
  let lo = 0, hi = 1000
  for (let i = 0; i < 100; i++) { const mid = (lo + hi) / 2; if (tUpper(mid, df) > 0.025) lo = mid; else hi = mid }
  return (lo + hi) / 2
}

// ── Fit ──────────────────────────────────────────────────────────────────────

export function loessTrend(xs: number[], ys: number[], nGrid = 80): Fitted[] | null {
  const n = xs.length
  if (n < 4 || new Set(xs).size < 4) return null
  const surf = buildSurface(xs)
  if (!surf) return null
  // operator matrix at the data points → residual scale and degrees of freedom
  const L = xs.map((x) => surfRow(surf, x))
  const fitted = L.map((r) => r.reduce((s, l, j) => s + l * ys[j], 0))
  const rss = ys.reduce((s, y, i) => s + (y - fitted[i]) ** 2, 0)
  // R's default statistics = "approximate": delta1, delta2 from trace(L)
  const trL = L.reduce((t, r, i) => t + r[i], 0)
  const [d1, d2] = approxDeltas(trL, n)
  const sigma = d1 > 0 ? Math.sqrt(rss / d1) : NaN
  const df = d2 > 0 ? d1 * d1 / d2 : NaN
  const tcrit = Number.isFinite(df) && df > 0 ? qt975(df) : NaN
  const x0 = Math.min(...xs), x1 = Math.max(...xs)
  const out: Fitted[] = []
  for (let g = 0; g < nGrid; g++) {
    const x = x0 + (x1 - x0) * g / (nGrid - 1)
    const r = surfRow(surf, x)
    const est = r.reduce((s, l, j) => s + l * ys[j], 0)
    const se = sigma * Math.sqrt(r.reduce((s, l) => s + l * l, 0))
    const ok = Number.isFinite(se) && Number.isFinite(tcrit)
    out.push({ x, estimate: est, lower: ok ? est - tcrit * se : null, upper: ok ? est + tcrit * se : null })
  }
  return out
}

// Split one series at gaps longer than ten years (as the export script does)
// and fit each run.
export function segmentedTrend(points: { year: number; estimate: number }[]): { seg: number; fit: Fitted[] }[] {
  const pts = [...points].sort((a, b) => a.year - b.year)
  const runs: { year: number; estimate: number }[][] = []
  for (const p of pts) {
    const last = runs[runs.length - 1]
    if (!last || p.year - last[last.length - 1].year > 10) runs.push([p]); else last.push(p)
  }
  return runs.map((r, i) => ({ seg: i + 1, fit: loessTrend(r.map((p) => p.year), r.map((p) => p.estimate)) ?? [] }))
    .filter((s) => s.fit.length > 0)
}
