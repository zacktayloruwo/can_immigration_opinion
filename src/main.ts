import * as Plot from '@observablehq/plot'
import './style.css'
import { initDb, queryEstimates, queryTrends, querySurveyYears, type Estimate } from './db'

interface DvMeta { id: string; label: string; theme: string; breaks: number[]; levels: string[] }
interface IvMeta {
  id: string; label: string; groups: string[]; colours: Record<string, string>
  default: string[]; controls: string[]
}
interface Meta {
  exported: string
  dvs: DvMeta[]
  ivs: IvMeta[]
  government: { start: string; end: string; party: string }[]
  gov_colours: Record<string, string>
  year_range: [number, number]
  n_surveys: number
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T

const els = {
  dv: $<HTMLSelectElement>('dv'),
  iv: $<HTMLSelectElement>('iv'),
  title: $('title'),
  subtitle: $('subtitle'),
  legend: $('legend'),
  trend: $<HTMLInputElement>('trend'),
  stripe: $('stripe'),
  chart: $('chart'),
  status: $('status'),
  note: $('note'),
  from: $<HTMLInputElement>('from'),
  to: $<HTMLInputElement>('to'),
  fromOut: $<HTMLOutputElement>('from-out'),
  toOut: $<HTMLOutputElement>('to-out'),
  trackFill: $('track-fill'),
  density: $('density'),
  reset: $<HTMLButtonElement>('reset'),
  count: $('count'),
  brandSub: $('brand-sub')
}

interface State { dv: string; iv: string; from: number; to: number; hidden: Set<string>; trend: boolean }

let meta: Meta
let state: State
let ready = false
let renderToken = 0

let MARGIN_LEFT = 150
const MARGIN_RIGHT = 24

// ── URL state ────────────────────────────────────────────────────────────────

function readHash(): Partial<State> {
  const p = new URLSearchParams(location.hash.slice(1))
  const out: Partial<State> = {}
  if (p.get('q')) out.dv = p.get('q')!
  if (p.get('by')) out.iv = p.get('by')!
  if (p.get('from')) out.from = Number(p.get('from'))
  if (p.get('to')) out.to = Number(p.get('to'))
  if (p.has('hide')) out.hidden = new Set(p.get('hide')!.split('|').filter(Boolean))
  if (p.get('trend') === '0') out.trend = false
  return out
}

function writeHash(): void {
  const p = new URLSearchParams()
  p.set('q', state.dv)
  p.set('by', state.iv)
  const [lo, hi] = meta.year_range
  if (state.from !== lo) p.set('from', String(state.from))
  if (state.to !== hi) p.set('to', String(state.to))
  const iv = currentIv()
  const defaultHidden = iv.groups.filter((g) => !iv.default.includes(g))
  const hidden = [...state.hidden]
  if (hidden.sort().join('|') !== defaultHidden.sort().join('|')) p.set('hide', hidden.join('|'))
  if (!state.trend) p.set('trend', '0')
  history.replaceState(null, '', `#${p.toString()}`)
}

const currentDv = () => meta.dvs.find((d) => d.id === state.dv)!
const currentIv = () => meta.ivs.find((d) => d.id === state.iv)!
const defaultHidden = (iv: IvMeta) => new Set(iv.groups.filter((g) => !iv.default.includes(g)))

// ── Controls ─────────────────────────────────────────────────────────────────

function buildSelects(): void {
  const themes = [...new Set(meta.dvs.map((d) => d.theme))]
  els.dv.innerHTML = themes.map((t) =>
    `<optgroup label="${t}">${meta.dvs.filter((d) => d.theme === t)
      .map((d) => `<option value="${d.id}">${d.label}</option>`).join('')}</optgroup>`
  ).join('')
  els.iv.innerHTML = meta.ivs.map((d) => `<option value="${d.id}">${d.label}</option>`).join('')
  els.dv.value = state.dv
  els.iv.value = state.iv

  els.dv.addEventListener('change', () => { state.dv = els.dv.value; refresh(true) })
  els.iv.addEventListener('change', () => {
    state.iv = els.iv.value
    state.hidden = defaultHidden(currentIv())
    refresh(true)
  })
  els.trend.checked = state.trend
  els.trend.addEventListener('change', () => { state.trend = els.trend.checked; refresh(false) })
}

function buildLegend(): void {
  const iv = currentIv()
  els.legend.innerHTML = ''
  for (const g of iv.groups) {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = 'chip'
    b.setAttribute('aria-pressed', String(!state.hidden.has(g)))
    b.style.setProperty('--c', iv.colours[g])
    b.innerHTML = `<span class="swatch"></span>${g}`
    b.title = state.hidden.has(g) ? `Show ${g}` : `Hide ${g}`
    b.addEventListener('click', () => {
      if (state.hidden.has(g)) state.hidden.delete(g)
      else if (iv.groups.length - state.hidden.size > 1) state.hidden.add(g)
      refresh(false)
    })
    els.legend.appendChild(b)
  }
}

function setupRange(): void {
  const [lo, hi] = meta.year_range
  for (const r of [els.from, els.to]) { r.min = String(lo); r.max = String(hi); r.step = '1' }
  els.from.value = String(state.from)
  els.to.value = String(state.to)

  let timer: number | undefined
  const onInput = (which: 'from' | 'to') => {
    let f = Number(els.from.value)
    let t = Number(els.to.value)
    if (f > t) { if (which === 'from') t = f; else f = t }
    els.from.value = String(f); els.to.value = String(t)
    state.from = f; state.to = t
    paintRange()
    window.clearTimeout(timer)
    timer = window.setTimeout(() => refresh(false), 60)
  }
  els.from.addEventListener('input', () => onInput('from'))
  els.to.addEventListener('input', () => onInput('to'))
  els.reset.addEventListener('click', () => {
    state.from = lo; state.to = hi
    els.from.value = String(lo); els.to.value = String(hi)
    paintRange(); refresh(false)
  })
  paintRange()
}

function paintRange(): void {
  const [lo, hi] = meta.year_range
  const pct = (y: number) => ((y - lo) / (hi - lo)) * 100
  els.trackFill.style.left = `${pct(state.from)}%`
  els.trackFill.style.right = `${100 - pct(state.to)}%`
  els.fromOut.textContent = String(state.from)
  els.toOut.textContent = String(state.to)
  els.reset.disabled = state.from === lo && state.to === hi
  // keep the upper thumb reachable when both sit at the right end
  els.from.style.zIndex = state.from >= hi - 1 ? '4' : '3'
}

async function paintDensity(): Promise<void> {
  const [lo, hi] = meta.year_range
  const years = await querySurveyYears(state.dv, state.iv)
  const counts = new Map<number, number>()
  for (const y of years) counts.set(y, (counts.get(y) ?? 0) + 1)
  const max = Math.max(1, ...counts.values())
  const n = hi - lo + 1
  els.density.innerHTML = ''
  for (let y = lo; y <= hi; y++) {
    const c = counts.get(y) ?? 0
    const bar = document.createElement('span')
    bar.style.left = `${((y - lo) / n) * 100}%`
    bar.style.width = `${100 / n}%`
    bar.style.height = c ? `${25 + 75 * (c / max)}%` : '0'
    bar.title = c ? `${y}: ${c} survey${c > 1 ? 's' : ''}` : ''
    els.density.appendChild(bar)
  }
}

// ── Chart ────────────────────────────────────────────────────────────────────

const fmt = (x: number) => x.toFixed(2)
const fmtDate = (d: Date) => d.toLocaleDateString('en-CA', { year: 'numeric', month: 'short', timeZone: 'UTC' })

function xDomain(): [Date, Date] {
  return [new Date(Date.UTC(state.from, 0, 1)), new Date(Date.UTC(state.to + 1, 0, 1))]
}

function drawStripe(width: number): void {
  const [x0, x1] = xDomain()
  const spans = meta.government
    .map((g) => ({ start: new Date(`${g.start}T00:00:00Z`), end: new Date(`${g.end}T00:00:00Z`), party: g.party }))
    .filter((g) => g.end > x0 && g.start < x1)
    .map((g) => ({ ...g, start: g.start < x0 ? x0 : g.start, end: g.end > x1 ? x1 : g.end }))
  const p = Plot.plot({
    width, height: 26,
    marginLeft: MARGIN_LEFT, marginRight: MARGIN_RIGHT, marginTop: 4, marginBottom: 4,
    x: { domain: [x0, x1], axis: null },
    y: { axis: null, domain: [0, 1] },
    marks: [
      Plot.rectY(spans, {
        x1: 'start', x2: 'end', y1: 0, y2: 1,
        fill: (d) => meta.gov_colours[d.party], inset: 0.5,
        title: (d) => `${d.party} government, ${fmtDate(d.start)} – ${fmtDate(d.end)}`
      }),
      Plot.text(['Party in power'], { frameAnchor: 'left', dx: -10, textAnchor: 'end', fontSize: 12, fill: '#52606d' })
    ]
  })
  els.stripe.replaceChildren(p)
}

function draw(data: Estimate[], trends: Awaited<ReturnType<typeof queryTrends>>): void {
  const dv = currentDv()
  const iv = currentIv()
  const shown = iv.groups.filter((g) => !state.hidden.has(g))
  const d = data.filter((r) => shown.includes(r.group))
  const t = trends.filter((r) => shown.includes(r.group))

  const width = Math.max(280, els.chart.clientWidth)
  MARGIN_LEFT = width < 640 ? 112 : 150
  const height = Math.max(300, els.chart.clientHeight)

  drawStripe(width)

  if (d.length === 0) {
    els.chart.innerHTML = `<div class="status">No surveys asked this question between ${state.from} and ${state.to}. Widen the year range below.</div>`
    return
  }

  // Offset groups a few pixels apart so same-survey estimates don't overlap
  // (positions on the time axis stay exact in the tooltip).
  const [x0, x1] = xDomain()
  const msPerPx = (x1.getTime() - x0.getTime()) / Math.max(1, width - MARGIN_LEFT - MARGIN_RIGHT)
  const k = shown.length
  const gap = Math.min(7, 18 / Math.max(1, k - 1))
  const pos = d.map((r) => ({
    ...r,
    xd: new Date(r.date.getTime() + (shown.indexOf(r.group) - (k - 1) / 2) * gap * msPerPx)
  }))

  const lo = Math.min(0, ...d.map((r) => r.lower))
  const hi = Math.max(1, ...d.map((r) => r.upper))

  // Axis labels: bold and larger. Answer labels on the y axis wrap onto
  // extra lines when they're wider than the left margin.
  const narrow = width < 640
  const axisFont = narrow ? 12 : 15
  const yPad = 8
  const maxChars = Math.max(6, Math.floor((MARGIN_LEFT - yPad - 6) / (axisFont * 0.6)))
  const tickFormat = (v: number) => {
    const i = dv.breaks.findIndex((b) => Math.abs(b - v) < 1e-6)
    return i >= 0 ? wrapLabel(dv.levels[i], maxChars) : ''
  }
  const axisText = { fontSize: axisFont, fontWeight: 'bold', fill: '#323f4b' } as const

  const p = Plot.plot({
    width, height,
    marginLeft: MARGIN_LEFT, marginRight: MARGIN_RIGHT, marginTop: 14, marginBottom: narrow ? 30 : 36,
    style: { fontSize: narrow ? '11px' : '13px', fontFamily: 'inherit', color: '#323f4b' },
    x: { type: 'utc', domain: xDomain(), label: null },
    y: { domain: [lo, hi], label: null },
    color: { domain: iv.groups, range: iv.groups.map((g) => iv.colours[g]) },
    marks: [
      Plot.gridX({ ticks: narrow ? 5 : 10 }),
      Plot.gridY(dv.breaks),
      Plot.axisX({ ticks: narrow ? 5 : 10, label: null, ...axisText }),
      Plot.axisY(dv.breaks, { tickFormat, label: null, tickSize: 0, tickPadding: yPad, lineHeight: 1.1, ...axisText }),
      Plot.ruleX(pos, { x: 'xd', y1: 'lower', y2: 'upper', stroke: 'group', strokeOpacity: 0.28, strokeWidth: 2 }),
      state.trend
        ? Plot.line(t, { x: 'date', y: 'estimate', stroke: 'group', z: (r) => `${r.group}|${r.seg}`, strokeWidth: 2.6, curve: 'natural' })
        : null,
      Plot.dot(pos, {
        x: 'xd', y: 'estimate', fill: 'group', r: width < 640 ? 4.5 : 5.5, stroke: 'white', strokeWidth: 1,
        channels: {
          Group: 'group', Survey: 'source',
          Fielded: { value: (r: Estimate) => fmtDate(r.date), label: 'Fielded' },
          Estimate: { value: (r: Estimate) => fmt(r.estimate), label: 'Estimate' },
          '95% CI': { value: (r: Estimate) => `${fmt(r.lower)} – ${fmt(r.upper)}`, label: '95% CI' }
        },
        tip: {
          format: { x: false, y: false, fill: false, Group: true, Survey: true, Fielded: true, Estimate: true, '95% CI': true },
          fontSize: 12
        }
      })
    ]
  })
  els.chart.replaceChildren(p)
}

async function refresh(structural: boolean): Promise<void> {
  if (!ready) return
  const token = ++renderToken
  buildLegend()
  writeHash()

  const dv = currentDv()
  const iv = currentIv()
  els.title.textContent = dv.label
  els.subtitle.textContent = `By ${iv.label.replace(/^./, (c) => c.toLowerCase())} · ${state.from}–${state.to}`
  els.note.innerHTML =
    `Each dot is one survey: the group's estimated marginal mean on a 0–1 scale, from a weighted regression ` +
    `controlling for ${listJoin(iv.controls)}. Bars are 95% confidence intervals. ` +
    (state.trend ? 'Lines are loess trends, broken where no survey asked the question for more than ten years. ' : '') +
    `Hover a dot for details. Data exported ${meta.exported}.`

  const [data, trends] = await Promise.all([
    queryEstimates(state.dv, state.iv, state.from, state.to),
    queryTrends(state.dv, state.iv, state.from, state.to)
  ])
  if (token !== renderToken) return
  const surveys = new Set(data.map((r) => r.file_id)).size
  els.count.textContent = `${surveys} survey${surveys === 1 ? '' : 's'}`
  draw(data, trends)
  if (structural) paintDensity()
}

// Greedy word wrap to at most `max` characters a line (Plot draws "\n" as a
// line break in axis labels).
function wrapLabel(s: string, max: number): string {
  if (s.length <= max) return s
  const lines: string[] = []
  let line = ''
  for (const w of s.split(/\s+/)) {
    if (line && (line + ' ' + w).length > max) { lines.push(line); line = w }
    else line = line ? `${line} ${w}` : w
  }
  if (line) lines.push(line)
  return lines.join('\n')
}

const listJoin = (xs: string[]) =>
  xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`

// ── Boot ─────────────────────────────────────────────────────────────────────

function stateFromHash(): State {
  const [lo, hi] = meta.year_range
  const h = readHash()
  const dv = meta.dvs.some((d) => d.id === h.dv) ? h.dv! : 'imm_more_less'
  const ivId = meta.ivs.some((d) => d.id === h.iv) ? h.iv! : 'vote'
  const iv = meta.ivs.find((d) => d.id === ivId)!
  const clamp = (y: number | undefined, dflt: number) =>
    y === undefined || Number.isNaN(y) ? dflt : Math.min(hi, Math.max(lo, Math.round(y)))
  let from = clamp(h.from, lo)
  let to = clamp(h.to, hi)
  if (from > to) [from, to] = [to, from]
  return {
    dv, iv: ivId, from, to,
    hidden: h.hidden ? new Set([...h.hidden].filter((g) => iv.groups.includes(g))) : defaultHidden(iv),
    trend: h.trend ?? true
  }
}

// A pasted link or back/forward changes the hash: re-read it into the controls.
window.addEventListener('hashchange', () => {
  if (!meta) return
  state = stateFromHash()
  els.dv.value = state.dv
  els.iv.value = state.iv
  els.trend.checked = state.trend
  els.from.value = String(state.from)
  els.to.value = String(state.to)
  paintRange()
  refresh(true)
})

async function main(): Promise<void> {
  meta = await fetch(new URL('data/meta.json', document.baseURI)).then((r) => r.json())
  const [lo, hi] = meta.year_range
  state = stateFromHash()
  els.brandSub.textContent = `${lo}–${hi} · ${meta.n_surveys} surveys`

  buildSelects()
  setupRange()
  els.title.textContent = currentDv().label

  try {
    await initDb()
  } catch (e) {
    els.status.textContent = `Could not start the query engine (${(e as Error).message}). Try a recent version of Chrome, Firefox, Safari or Edge.`
    els.status.classList.add('error')
    return
  }
  ready = true
  await refresh(true)

  let rt: number | undefined
  new ResizeObserver(() => {
    window.clearTimeout(rt)
    rt = window.setTimeout(() => refresh(false), 80)
  }).observe(els.chart)
}

main()
