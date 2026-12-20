// Percent mode, full answer distribution:
//   drawAnswers   — "All answers": one panel per answer side (agree / middle /
//                   disagree), groups as colours, points and/or trend lines
//   drawBreakdown — "Breakdown" view: one panel per group, each survey a
//                   stacked column of answer shares (strongly / somewhat shaded)
import * as Plot from '@observablehq/plot'
import type { Estimate, ShareRow, TrendPoint } from './db'

export type Side = 'high' | 'mid' | 'low'
export interface Sides { high: string; mid: string; low: string }
export interface Strong { high: string; low: string }

const fmtN = (x: number) => Math.round(x).toLocaleString('en-CA')
const fmtDate = (d: Date) => d.toLocaleDateString('en-CA', { year: 'numeric', month: 'short', timeZone: 'UTC' })
const pctTicks = [0, 25, 50, 75, 100]
const pctFmt = (v: number) => `${v}%`

// ── All answers ──────────────────────────────────────────────────────────────

export interface AnswersArgs {
  sides: Side[]; names: Sides; groups: string[]; colours: Record<string, string>; allGroups: string[]
  est: (Estimate & { side: Side })[]; trends: (TrendPoint & { side: Side })[]
  from: number; to: number; points: boolean; trend: boolean; width: number; height: number
}

export function drawAnswers(a: AnswersArgs): SVGElement | HTMLElement {
  const narrow = a.width < 640
  const d = a.est.filter((r) => a.groups.includes(r.group))
  const t = a.trends.filter((r) => a.groups.includes(r.group))
  const showTrend = a.trend || !a.points
  // bands wider than 40 points (too few surveys) are left out
  const band = t.filter((r) => r.lower != null && r.upper != null && r.upper - r.lower <= 40)
  const [x0, x1] = [new Date(Date.UTC(a.from, 0, 1)), new Date(Date.UTC(a.to + 1, 0, 1))]
  // Narrow screens stack the panels; wide ones put them side by side
  const facet = narrow ? 'fy' : 'fx'
  const panelW = narrow ? a.width - 56 : (a.width - 64) / a.sides.length
  const msPerPx = (x1.getTime() - x0.getTime()) / Math.max(1, panelW)
  const k = a.groups.length
  const pos = d.map((r) => ({ ...r, xd: new Date(r.date.getTime() + (a.groups.indexOf(r.group) - (k - 1) / 2) * 3 * msPerPx) }))
  const label = (sd: Side) => `% ${a.names[sd]}`
  const answer = { value: (r: { side: Side }) => a.names[r.side], label: 'Answer' }
  const z = (r: TrendPoint) => `${r.group}|${r.seg}`
  const axisText = { fontSize: narrow ? 12 : 14, fontWeight: 'bold', fill: '#323f4b' } as const
  const height = narrow ? Math.max(a.height, 190 * a.sides.length + 40) : a.height
  return Plot.plot({
    width: a.width, height, marginLeft: 48, marginRight: 16, marginTop: narrow ? 8 : 30, marginBottom: 30,
    style: { fontSize: '12px', fontFamily: 'inherit' },
    [facet]: { domain: a.sides, label: null, padding: narrow ? 0.18 : 0.06, axis: null },
    x: { type: 'utc', domain: [x0, x1], label: null, ticks: narrow ? 3 : Math.max(3, Math.round(panelW / 90)) },
    y: { domain: [0, 100], label: null },
    color: { domain: a.allGroups, range: a.allGroups.map((g) => a.colours[g]) },
    marks: [
      Plot.frame({ stroke: '#e4e7eb' }),
      Plot.gridY({ ticks: pctTicks, stroke: '#e4e7eb', strokeOpacity: 1 }),
      // panel title inside the top-left corner (narrow) or above the panel (wide)
      Plot.text(a.sides, { [facet]: (s: Side) => s, text: label, frameAnchor: 'top-left', dx: narrow ? 6 : 0, dy: narrow ? 6 : -22, ...axisText }),
      Plot.axisY({ ticks: pctTicks, tickFormat: pctFmt, fontSize: 11 }),
      Plot.axisX({ fontSize: 11, label: null }),
      !a.points ? Plot.areaY(band, { [facet]: 'side', x: 'date', y1: 'lower', y2: 'upper', fill: 'group', fillOpacity: 0.16, z, curve: 'natural' }) : null,
      a.points ? Plot.ruleX(pos, { [facet]: 'side', x: 'xd', y1: 'lower', y2: 'upper', stroke: 'group', strokeOpacity: 0.25, strokeWidth: 1.5 }) : null,
      showTrend ? Plot.line(t, { [facet]: 'side', x: 'date', y: 'estimate', stroke: 'group', strokeWidth: a.points ? 2.4 : 2.8, curve: 'natural', z }) : null,
      !a.points ? Plot.tip(t, Plot.pointer({ [facet]: 'side', x: 'date', y: 'estimate', stroke: 'group', fontSize: 12,
        channels: { Group: 'group', Answer: answer, Year: { value: (r: TrendPoint) => r.date.getUTCFullYear(), label: 'Year' },
          Trend: { value: (r: TrendPoint) => `${r.estimate.toFixed(0)}%`, label: 'Trend' },
          '95% band': { value: (r: TrendPoint) => r.lower == null || r.upper == null ? 'not estimable' : `${r.lower.toFixed(0)}–${r.upper.toFixed(0)}%`, label: '95% band' } },
        format: { fx: false, fy: false, x: false, y: false, stroke: false, Group: true, Answer: true, Year: true, Trend: true, '95% band': true } })) : null,
      a.points ? Plot.dot(pos, {
        [facet]: 'side', x: 'xd', y: 'estimate', r: narrow ? 3.2 : 3.6, fill: 'group', stroke: 'white', strokeWidth: 0.6,
        channels: { Group: 'group', Answer: answer, Survey: 'source', Fielded: { value: (r: Estimate) => fmtDate(r.date), label: 'Fielded' },
          Share: { value: (r: Estimate) => `${r.estimate.toFixed(0)}%  (95% CI ${r.lower.toFixed(0)}–${r.upper.toFixed(0)}%)`, label: 'Share' },
          N: { value: (r: Estimate) => `${fmtN(r.n_w!)}  (${fmtN(r.n!)} unweighted)`, label: 'Weighted N' } },
        tip: { format: { fx: false, fy: false, x: false, y: false, fill: false, stroke: false, strokeWidth: false, Group: true, Answer: true, Survey: true, Fielded: true, Share: true, N: true }, fontSize: 12, lineWidth: 36 }
      }) : null
    ]
  })
}

// ── Breakdown ────────────────────────────────────────────────────────────────

// dark = strongly, light = somewhat, mid-tone = side not graded in that survey
export type Part = 'ls' | 'lm' | 'lu' | 'mid' | 'hu' | 'hm' | 'hs'
export const PART_COLOUR: Record<Part, string> = {
  // olive (high side) and brown (low side): hues no grouping uses, so answers
  // never read as parties or groups
  ls: '#5c3a1e', lm: '#d2b48c', lu: '#8b5a2b', mid: '#c4cdd5', hu: '#6b8e23', hm: '#bccf8f', hs: '#3d5a1e'
}
export const partNames = (s: Sides, strong: Strong): Record<Part, string> => ({
  ls: strong.low, lm: `Somewhat ${s.low.toLowerCase()}`, lu: `${s.low} (not graded)`, mid: s.mid,
  hu: `${s.high} (not graded)`, hm: `Somewhat ${s.high.toLowerCase()}`, hs: strong.high
})
// Parts present in these rows, top-to-bottom order (for the key)
export function partsPresent(rows: ShareRow[]): Part[] {
  const p = new Set<Part>()
  for (const r of rows) {
    if (r.low_strong == null) p.add('lu'); else { p.add('ls'); p.add('lm') }
    if (r.has_mid) p.add('mid')
    if (r.high_strong == null) p.add('hu'); else { p.add('hm'); p.add('hs') }
  }
  return (['hs', 'hm', 'hu', 'mid', 'lu', 'lm', 'ls'] as Part[]).filter((x) => p.has(x))
}

export interface BreakdownArgs {
  rows: ShareRow[]; groups: string[]; names: Sides; strong: Strong; partLabels?: Record<Part, string>
  from: number; to: number; width: number; height: number
}

export function drawBreakdown(a: BreakdownArgs): SVGElement | HTMLElement {
  const narrow = a.width < 640
  const groups = a.groups.filter((g) => a.rows.some((r) => r.group === g))
  const pn = a.partLabels ?? partNames(a.names, a.strong)
  // each survey drawn ~6 months wide, but never thinner than 4 px (so long
  // year ranges on phones don't shrink columns to hairlines)
  const x0 = Date.UTC(a.from, 0, 1), x1 = Date.UTC(a.to + 1, 0, 1)
  const msPerPx = (x1 - x0) / Math.max(1, a.width - (narrow ? 48 : 58) - 12)
  const half = Math.max(1000 * 60 * 60 * 24 * 90, 2 * msPerPx)
  // year lines: every year, or every five where years are under 6 px apart
  const yearPx = (365.25 * 864e5) / msPerPx
  const years = Array.from({ length: a.to - a.from + 2 }, (_, i) => a.from + i).filter((y) => yearPx >= 6 || y % 5 === 0)
  // bottom to top: low side (strongly, somewhat), middle, high side (somewhat, strongly)
  const stack = a.rows.filter((r) => groups.includes(r.group)).flatMap((r) => {
    const parts: [Part, number][] = [
      ...(r.low_strong == null ? [['lu', r.low]] as [Part, number][] : [['ls', r.low_strong], ['lm', r.low - r.low_strong]] as [Part, number][]),
      ['mid', r.mid ?? 0],
      ...(r.high_strong == null ? [['hu', r.high]] as [Part, number][] : [['hm', r.high - r.high_strong], ['hs', r.high_strong]] as [Part, number][])
    ]
    let y = 0
    return parts.map(([part, v]) => { const seg = { ...r, part, y1: y, y2: y + v, v }; y += v; return seg }).filter((x) => x.v > 0.05)
  })
  // axis labels as in the main chart: bold, 15px (12px on narrow screens)
  const axisText = { fontSize: narrow ? 12 : 15, fontWeight: 'bold', fill: '#323f4b' } as const
  return Plot.plot({
    width: a.width, height: Math.max(a.height, (narrow ? 110 : 120) * groups.length + 60),
    marginLeft: narrow ? 48 : 58, marginRight: 12, marginTop: 30, marginBottom: narrow ? 30 : 36,
    style: { fontSize: '12px', fontFamily: 'inherit' },
    fy: { domain: groups, label: null, padding: 0.22, axis: null },
    x: { type: 'utc', domain: [new Date(Date.UTC(a.from, 0, 1)), new Date(Date.UTC(a.to + 1, 0, 1))], label: null, ticks: narrow ? 3 : 10 },
    y: { domain: [0, 100], label: null },
    color: { domain: Object.keys(PART_COLOUR), range: Object.values(PART_COLOUR) },
    marks: [
      Plot.text(groups, { fy: (g: string) => g, text: (g: string) => g, frameAnchor: 'top-left', dy: -18, ...axisText }),
      Plot.axisY({ ticks: pctTicks, tickFormat: pctFmt, label: null, tickSize: 0, tickPadding: 8, ...axisText }),
      Plot.axisX({ ticks: narrow ? 3 : 10, label: null, ...axisText }),
      // one vertical line per year (darker every five), behind the columns
      Plot.ruleX(years, { x: (y: number) => new Date(Date.UTC(y, 0, 1)), stroke: (y: number) => (y % 5 === 0 ? '#cbd2d9' : '#eef0f2'), strokeWidth: 1 }),
      Plot.rect(stack, {
        fy: 'group', x1: (s: ShareRow) => new Date(s.date.getTime() - half), x2: (s: ShareRow) => new Date(s.date.getTime() + half),
        y1: 'y1', y2: 'y2', fill: 'part', inset: 0.3,
        channels: { Survey: 'source', Fielded: { value: (s: ShareRow) => fmtDate(s.date), label: 'Fielded' },
          This: { value: (s: { part: Part; v: number }) => `${pn[s.part]}: ${s.v.toFixed(0)}%`, label: 'Segment' },
          _h: { value: (s: ShareRow) => `${s.high.toFixed(0)}%`, label: a.names.high },
          _m: { value: (s: ShareRow) => (s.mid == null ? 'not offered' : `${s.mid.toFixed(0)}%`), label: a.names.mid },
          _l: { value: (s: ShareRow) => `${s.low.toFixed(0)}%`, label: a.names.low },
          N: { value: (s: ShareRow) => fmtN(s.n_w), label: 'Weighted N' } },
        tip: { format: { fy: true, x1: false, x2: false, y1: false, y2: false, fill: false, This: true }, fontSize: 12, lineWidth: 36 }
      }),
      // horizontal lines every 25% (0 and 100% included), over the columns
      Plot.ruleY(pctTicks, { stroke: '#1f2933', strokeOpacity: 0.22, strokeWidth: 1 })
    ]
  })
}
