import * as Plot from '@observablehq/plot'
import './style.css'
import { initDb, querySources, yearToDate, queryEstimates, queryTrends, queryPct, queryPctTrends, queryGaps, queryGapTrends, queryShares, middleInfo, type Estimate, type GapRow, type ShareRow, type TrendPoint } from './db'
import { snapshotPlot } from './snapshot'
import { segmentedTrend } from './loess'
import { drawAnswers, drawBreakdown, partsPresent, partNames, PART_COLOUR, type Side as AnsSide } from './answers'

interface DvMeta {
  id: string; label: string; theme: string; breaks: number[]; levels: string[]
  sides: { high: string; mid: string; low: string }
  strong: { high: string; low: string }
}
interface IvMeta {
  id: string; label: string; groups: string[]; colours: Record<string, string>
  default: string[]; controls: string[]
  gap_default?: [string, string]   // absent for "none" (one group)
}
interface Meta {
  exported: string
  dvs: DvMeta[]
  ivs: IvMeta[]
  government: { start: string; end: string; party: string }[]
  gov_colours: Record<string, string>
  // C.D. Howe Business Cycle Council chronology; end is exclusive
  recessions: { start: string; end: string; peak: string; trough: string }[]
  year_range: [number, number]
  n_surveys: number
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T

const els = {
  dv: $<HTMLSelectElement>('dv'),
  iv: $<HTMLSelectElement>('iv'),
  title: $('title'),
  subtitle: $('subtitle'),
  takeaway: $('takeaway'),
  legend: $('legend'),
  trend: $<HTMLInputElement>('trend'),
  points: $<HTMLInputElement>('points'),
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
  brandSub: $('brand-sub'),
  mode: $('mode'),
  side: $('side'),
  view: $('view'),
  pair: $('pair'),
  ga: $<HTMLSelectElement>('ga'),
  gb: $<HTMLSelectElement>('gb'),
  swap: $<HTMLButtonElement>('swap'),
  card: $('card'),
  srcPop: $('src-pop')
}

type Mode = 'mean' | 'pct'
type View = 'groups' | 'gap' | 'stack'   // stack: Percent mode's per-group breakdown
type Side = 'high' | 'mid' | 'low' | 'net' | 'all'   // all: one panel per answer
const SIDES: Side[] = ['high', 'mid', 'low', 'net', 'all']

interface State {
  dv: string; iv: string; from: number; to: number; hidden: Set<string>; trend: boolean
  mode: Mode; side: Side
  points: boolean
  view: View; ga: string; gb: string   // gap view: group A minus group B
  excl: Set<string>                     // survey vendors left out (default: none)
}

let meta: Meta
let state: State
let ready = false
let renderToken = 0

// Which surveys of the current question offered a middle option (set in buildSides)
let midFormat: 'none' | 'all' | 'minority' | 'majority' = 'none'
let midCount = { withMid: 0, surveys: 0 }

let MARGIN_LEFT = 150
const MARGIN_RIGHT = 24
const marginLeft = (width: number) => (width < 640 ? 88 : 150)

// Touch screens have no hover: say "tap" there
const HOVER = window.matchMedia('(hover: hover)').matches
const hoverWord = HOVER ? 'Hover' : 'Tap'

// Year ticks spaced for the plot's width (Plot's own "nice" ticks crowd
// narrow screens): every 5, 10, 20 or 50 years, at least ~64 px apart.
function yearTicks(width: number): Date[] {
  const plotW = Math.max(1, width - MARGIN_LEFT - MARGIN_RIGHT)
  const span = state.to + 1 - state.from
  const step = [1, 2, 5, 10, 20, 25, 50].find((s) => (span / s) * 64 <= plotW) ?? 50
  const out: Date[] = []
  for (let y = Math.ceil(state.from / step) * step; y <= state.to; y += step) out.push(new Date(Date.UTC(y, 0, 1)))
  return out
}

// Plot puts aria-label on its mark groups (<g>), which ARIA doesn't allow
// without a role. Give the chart one accessible name instead.
function labelPlot(el: Element, label: string): void {
  const svgs = el.tagName.toLowerCase() === 'svg' ? [el] : [...el.querySelectorAll('svg')]
  for (const svg of svgs) {
    for (const g of svg.querySelectorAll('g[aria-label]')) g.removeAttribute('aria-label')
    svg.setAttribute('role', 'img')
    svg.setAttribute('aria-label', label)
  }
}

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
  if (p.get('trend') === '1') out.trend = true
  if (p.get('pts') === '0') out.points = false
  if (p.get('m') === 'pct') out.mode = 'pct'
  if (SIDES.includes(p.get('side') as Side)) out.side = p.get('side') as Side
  if (p.get('v') === 'gap' || p.get('v') === 'stack') out.view = p.get('v') as View
  if (p.get('a')) out.ga = p.get('a')!
  if (p.get('b')) out.gb = p.get('b')!
  if (p.get('ex')) out.excl = new Set(p.get('ex')!.split('|').filter(Boolean))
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
  if (state.trend) p.set('trend', '1')   // trend lines are off by default
  if (!state.points) p.set('pts', '0')
  if (state.mode === 'pct') {
    p.set('m', 'pct')
    if (state.side !== 'high') p.set('side', state.side)
  }
  if (state.view === 'stack') p.set('v', 'stack')
  if (state.view === 'gap') {
    p.set('v', 'gap')
    const [da, db] = iv.gap_default ?? ['', '']
    if (state.ga !== da || state.gb !== db) { p.set('a', state.ga); p.set('b', state.gb) }
  }
  if (state.excl.size) p.set('ex', [...state.excl].sort().join('|'))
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
    state.hidden = defaultHidden(currentIv());
    ;({ ga: state.ga, gb: state.gb } = gapPair(currentIv()))
    refresh(true)
  })
  els.trend.checked = state.trend
  els.trend.addEventListener('change', () => { state.trend = els.trend.checked; refresh(false) })
  els.points.checked = state.points
  els.points.addEventListener('change', () => { state.points = els.points.checked; refresh(false) })

  for (const b of els.mode.querySelectorAll<HTMLButtonElement>('button')) {
    b.addEventListener('click', () => {
      if (state.mode === b.dataset.v) return
      state.mode = b.dataset.v as Mode
      refresh(true)
    })
  }
  for (const b of els.view.querySelectorAll<HTMLButtonElement>('button')) {
    b.addEventListener('click', () => {
      if (state.view === b.dataset.v) return
      state.view = b.dataset.v as View
      refresh(false)
    })
  }
  // Picking the group already on the other side swaps the two
  els.ga.addEventListener('change', () => {
    if (els.ga.value === state.gb) state.gb = state.ga
    state.ga = els.ga.value
    refresh(false)
  })
  els.gb.addEventListener('change', () => {
    if (els.gb.value === state.ga) state.ga = state.gb
    state.gb = els.gb.value
    refresh(false)
  })
  els.swap.addEventListener('click', () => { [state.ga, state.gb] = [state.gb, state.ga]; refresh(false) })
}

// Groups view: legend chips. Gap view: "A minus B" pickers.
function buildPair(): void {
  const canGap = currentIv().groups.length >= 2
  if (!canGap && state.view === 'gap') state.view = 'groups'
  // Breakdown (stacked answer shares per group) exists only in Percent mode
  if (state.mode !== 'pct' && state.view === 'stack') state.view = 'groups'
  // "All answers" panels have no gap version
  if (state.view === 'gap' && state.side === 'all') state.side = 'high'
  for (const b of els.view.querySelectorAll<HTMLButtonElement>('button')) {
    if (b.dataset.v === 'stack') b.hidden = state.mode !== 'pct'
    if (b.dataset.v === 'gap') b.hidden = !canGap
  }
  // with a single option left (one group, Mean mode) the switch says nothing
  els.view.hidden = [...els.view.querySelectorAll<HTMLButtonElement>('button')].filter((b) => !b.hidden).length < 2
  const gap = state.view === 'gap'
  for (const b of els.view.querySelectorAll<HTMLButtonElement>('button')) {
    b.setAttribute('aria-pressed', String(b.dataset.v === state.view))
  }
  els.legend.hidden = gap
  els.pair.hidden = !gap
  if (!gap) return
  const iv = currentIv()
  for (const sel of [els.ga, els.gb]) {
    sel.replaceChildren(...iv.groups.map((g) => new Option(g, g)))
  }
  els.ga.value = state.ga
  els.gb.value = state.gb
}

// With the survey points hidden, the trend line (with its 95% band) is all
// that's left, so the trend toggle is forced on.
function paintToggles(): void {
  els.points.checked = state.points
  els.trend.disabled = !state.points
  els.trend.checked = state.trend || !state.points
}

function paintMode(): void {
  for (const b of els.mode.querySelectorAll<HTMLButtonElement>('button')) {
    b.setAttribute('aria-pressed', String(b.dataset.v === state.mode))
  }
}

// Answer-side selector for percentage mode: "% Agree | % Neutral | % Disagree | Net"
async function buildSides(): Promise<void> {
  els.side.hidden = state.mode !== 'pct' || state.view === 'stack'
  if (state.mode !== 'pct') return
  const dv = currentDv()
  const info = await middleInfo(dv.id)
  midCount = info
  midFormat = info.withMid === 0 ? 'none' : info.withMid === info.surveys ? 'all' : info.withMid < info.surveys / 2 ? 'minority' : 'majority'
  const mid = info.withMid > 0
  if (!mid && state.side === 'mid') state.side = 'high'
  const options: [Side, string, string][] = [
    ['high', `% ${dv.sides.high}`, `Percentage answering ${dv.sides.high.toLowerCase()}`],
    ...(mid ? [['mid', `% ${dv.sides.mid}`, `Percentage choosing the middle option (${dv.sides.mid.toLowerCase()})`] as [Side, string, string]] : []),
    ['low', `% ${dv.sides.low}`, `Percentage answering ${dv.sides.low.toLowerCase()}`],
    ['net', 'Net', `${dv.sides.high} minus ${dv.sides.low.toLowerCase()}, in percentage points`],
    ...(state.view === 'gap' ? [] : [['all', 'All answers', 'Every answer side in its own panel'] as [Side, string, string]])
  ]
  els.side.replaceChildren(...options.flatMap(([v, label, title]) => {
    // dividers: single answers | Net | All answers
    const sep: HTMLElement[] = []
    if (v === 'net' || v === 'all') {
      const d = document.createElement('span')
      d.className = 'seg-sep'
      d.setAttribute('aria-hidden', 'true')
      sep.push(d)
    }
    const b = document.createElement('button')
    b.type = 'button'
    b.textContent = label
    b.title = title
    b.setAttribute('aria-pressed', String(v === state.side))
    b.addEventListener('click', () => { if (state.side !== v) { state.side = v; refresh(false) } })
    return [...sep, b]
  }))
}

function buildLegend(): void {
  const iv = currentIv()
  els.legend.innerHTML = ''
  // Breakdown view: the chips choose the panels, so label them
  if (state.mode === 'pct' && state.view === 'stack') {
    const by = document.createElement('span')
    by.className = 'legend-by'
    by.textContent = 'By:'
    els.legend.appendChild(by)
  }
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

// ── Survey rug and card ──────────────────────────────────────────────────────
// One tick per survey that asked the question, on the full time line under
// the year slider. Hover a tick to preview that survey's answers by group;
// click to keep the card open (click again, or ✕, to close).

let rugRows: ShareRow[] = []
let pinned: string | null = null

const cardGroups = () => {
  const iv = currentIv()
  return state.view === 'gap' ? [state.ga, state.gb] : iv.groups.filter((g) => !state.hidden.has(g))
}

async function paintRug(): Promise<void> {
  const [lo, hi] = meta.year_range
  rugRows = keep(await queryShares(state.dv, state.iv, lo, hi))
  const surveys = [...new Map(rugRows.map((r) => [r.file_id, r])).values()]
  if (pinned && !surveys.some((sv) => sv.file_id === pinned)) pinned = null
  els.density.replaceChildren(...surveys.map((sv) => {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = 'rug-tick'
    b.dataset.fid = sv.file_id
    b.style.left = `${((sv.year - lo) / (hi - lo + 1)) * 100}%`
    b.setAttribute('aria-label', `${sv.source}, ${fmtDate(sv.date)}: show answers by group`)
    b.setAttribute('aria-pressed', String(sv.file_id === pinned))
    b.addEventListener('mouseenter', () => showCard(sv.file_id))
    b.addEventListener('focus', () => showCard(sv.file_id))
    b.addEventListener('mouseleave', () => showCard(pinned))
    b.addEventListener('blur', () => showCard(pinned))
    b.addEventListener('click', () => {
      pinned = pinned === sv.file_id ? null : sv.file_id
      for (const t of els.density.querySelectorAll<HTMLButtonElement>('.rug-tick')) t.setAttribute('aria-pressed', String(t.dataset.fid === pinned))
      showCard(pinned ?? sv.file_id)
    })
    return b
  }))
  showCard(pinned)
}

function showCard(fid: string | null): void {
  const rows = fid ? rugRows.filter((r) => r.file_id === fid) : []
  if (!fid || rows.length === 0) { els.card.hidden = true; return }
  const sv = rows[0]
  const head = document.createElement('div')
  head.className = 'card-head'
  const title = document.createElement('span')
  title.innerHTML = `<b>${sv.source}</b> · ${fmtDate(sv.date)}${sv.has_mid ? '' : ' · <i>no middle option</i>'}`
  head.appendChild(title)
  if (fid === pinned) {
    const x = document.createElement('button')
    x.type = 'button'
    x.className = 'card-close'
    x.textContent = '✕'
    x.setAttribute('aria-label', 'Close')
    x.addEventListener('click', () => {
      pinned = null
      for (const t of els.density.querySelectorAll<HTMLButtonElement>('.rug-tick')) t.setAttribute('aria-pressed', 'false')
      els.card.hidden = true
    })
    head.appendChild(x)
  }
  const foot = document.createElement('div')
  foot.className = 'card-foot'
  foot.textContent = `Weighted % of each group giving each answer. ${fid === pinned ? '' : `${HOVER ? 'Click' : 'Tap'} the tick to keep this open.`}`
  const width = Math.min(360, window.innerWidth - 24)
  const snap = snapshotPlot(rows, cardGroups(), currentDv().sides, width - 16, true)
  labelPlot(snap, `${sv.source}, ${fmtDate(sv.date)}: answers by group`)
  els.card.replaceChildren(head, snap, foot)
  els.card.hidden = false
  // place the card above its tick, kept inside the window
  const tick = els.density.querySelector<HTMLElement>(`.rug-tick[data-fid="${CSS.escape(fid)}"]`)
  const bar = els.card.parentElement!.getBoundingClientRect()
  const tx = tick ? tick.getBoundingClientRect().left - bar.left : bar.width / 2
  els.card.style.width = `${width}px`
  els.card.style.left = `${Math.max(8, Math.min(bar.width - width - 8, tx - width / 2))}px`
}

// ── Survey vendors ───────────────────────────────────────────────────────────
// The "N surveys" button opens a list of vendors to include (default: all).
// With any left out, trends are refitted in the browser on the remaining
// surveys (src/loess.ts reproduces the export script's R loess exactly).

let sources: { source: string; surveys: number }[] = []

const keep = <T extends { source: string }>(rows: T[]): T[] =>
  state.excl.size ? rows.filter((r) => !state.excl.has(r.source)) : rows

// Survey points and trends for one series family. Unfiltered: the precomputed
// trends. Filtered: refit on the kept surveys over all years (so the trend
// doesn't depend on the year window), then cut to the window; percentage
// bands are clipped to their possible range, as in the export.
async function series<T extends Estimate>(
  fetchData: (from: number, to: number) => Promise<T[]>,
  fetchTrends: (from: number, to: number) => Promise<TrendPoint[]>,
  clip: [number, number] | null
): Promise<{ data: T[]; trends: TrendPoint[]; all: number }> {
  if (!state.excl.size) {
    const [data, trends] = await Promise.all([fetchData(state.from, state.to), fetchTrends(state.from, state.to)])
    return { data, trends, all: new Set(data.map((r) => r.file_id)).size }
  }
  const [lo, hi] = meta.year_range
  const full = await fetchData(lo, hi)
  const kept = keep(full)
  const inWin = (y: number) => y >= state.from && y < state.to + 1
  const trends: TrendPoint[] = []
  for (const g of new Set(kept.map((r) => r.group))) {
    for (const { seg, fit } of segmentedTrend(kept.filter((r) => r.group === g))) {
      for (const f of fit) {
        if (!inWin(f.x)) continue
        const c = (v: number | null) => (v == null || !clip ? v : Math.min(clip[1], Math.max(clip[0], v)))
        trends.push({ group: g, seg, date: yearToDate(f.x), estimate: f.estimate, lower: c(f.lower), upper: c(f.upper) })
      }
    }
  }
  return {
    data: kept.filter((r) => inWin(r.year)),
    trends,
    all: new Set(full.filter((r) => inWin(r.year)).map((r) => r.file_id)).size
  }
}

function setCount(shown: number, all: number): void {
  const n = state.excl.size ? `${shown} of ${all}` : String(shown)
  els.count.textContent = `${n} survey${all === 1 && !state.excl.size ? '' : 's'}`
  els.count.classList.toggle('filtered', state.excl.size > 0)
  els.count.setAttribute('aria-expanded', String(!els.srcPop.hidden))
}

// Vendors' survey counts for the current question (all years)
async function vendorCounts(): Promise<Map<string, number>> {
  const [lo, hi] = meta.year_range
  const rows = await queryShares(state.dv, state.iv, lo, hi)
  const m = new Map<string, Set<string>>()
  for (const r of rows) { if (!m.has(r.source)) m.set(r.source, new Set()); m.get(r.source)!.add(r.file_id) }
  return new Map([...m].map(([k, v]) => [k, v.size]))
}

async function paintSrcPop(): Promise<void> {
  if (els.srcPop.hidden) return
  const counts = await vendorCounts()
  const head = document.createElement('div')
  head.className = 'card-head'
  head.innerHTML = '<b>Survey vendors</b>'
  const x = document.createElement('button')
  x.type = 'button'; x.className = 'card-close'; x.textContent = '✕'; x.setAttribute('aria-label', 'Close')
  x.addEventListener('click', () => toggleSrcPop(false))
  head.appendChild(x)
  const list = document.createElement('div')
  list.className = 'src-list'
  const included = sources.filter((s) => !state.excl.has(s.source))
  for (const s of sources) {
    const n = counts.get(s.source) ?? 0
    const lab = document.createElement('label')
    lab.className = 'src-item' + (n === 0 ? ' none' : '')
    const cb = document.createElement('input')
    cb.type = 'checkbox'
    cb.checked = !state.excl.has(s.source)
    // keep at least one vendor
    cb.disabled = cb.checked && included.length === 1
    cb.addEventListener('change', () => {
      if (cb.checked) state.excl.delete(s.source); else state.excl.add(s.source)
      refresh(true)
    })
    const name = document.createElement('span')
    name.textContent = s.source
    const cnt = document.createElement('span')
    cnt.className = 'src-n'
    cnt.textContent = String(n)
    cnt.title = `${n} survey${n === 1 ? '' : 's'} asked this question`
    lab.append(cb, name, cnt)
    list.appendChild(lab)
  }
  const foot = document.createElement('div')
  foot.className = 'src-foot'
  const all = document.createElement('button')
  all.type = 'button'
  all.textContent = 'Include all'
  all.disabled = state.excl.size === 0
  all.addEventListener('click', () => { state.excl.clear(); refresh(true) })
  const hint = document.createElement('span')
  hint.textContent = 'Numbers: surveys asking this question.'
  foot.append(hint, all)
  els.srcPop.replaceChildren(head, list, foot)
  // sit just above the count button, right edges aligned (kept on screen),
  // with the bottom arrow pointing at the button's centre
  const bar = els.srcPop.parentElement!.getBoundingClientRect(), btn = els.count.getBoundingClientRect()
  els.srcPop.style.bottom = `${bar.bottom - btn.top + 10}px`
  els.srcPop.style.right = `${Math.max(8, bar.right - btn.right)}px`
  const pop = els.srcPop.getBoundingClientRect()
  els.srcPop.style.setProperty('--tip-x', `${btn.left + btn.width / 2 - pop.left}px`)
}

function toggleSrcPop(open = els.srcPop.hidden): void {
  els.srcPop.hidden = !open
  els.count.setAttribute('aria-expanded', String(open))
  if (open) { els.card.hidden = true; paintSrcPop() }
}

function setupSources(): void {
  els.count.addEventListener('click', (e) => { e.stopPropagation(); toggleSrcPop() })
  document.addEventListener('click', (e) => {
    if (!els.srcPop.hidden && !els.srcPop.contains(e.target as Node)) toggleSrcPop(false)
  })
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !els.srcPop.hidden) { toggleSrcPop(false); els.count.focus() } })
}

const filterNote = (trends = true) => state.excl.size
  ? ` <b>Vendors left out:</b> ${[...state.excl].sort().join(', ')}` +
    (trends ? '; trend lines are refitted to the remaining surveys.' : '.')
  : ''

// ── Chart ────────────────────────────────────────────────────────────────────

const fmt = (x: number) => x.toFixed(2)
const fmtN = (x: number) => Math.round(x).toLocaleString('en-CA')
// "1,180 (1,234 unweighted)"
const nLabel = (r: Estimate) => `${fmtN(r.n_w!)}  (${fmtN(r.n!)} unweighted)`
const fmtDate = (d: Date) => d.toLocaleDateString('en-CA', { year: 'numeric', month: 'short', timeZone: 'UTC' })

function xDomain(): [Date, Date] {
  return [new Date(Date.UTC(state.from, 0, 1)), new Date(Date.UTC(state.to + 1, 0, 1))]
}

function drawStripe(width: number): void {
  els.stripe.hidden = false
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
      // name each party on its longest stretch in view, where it fits
      // a backing in the party's colour hides the dividers between governments
      Plot.rectY(stripeLabels(spans, x0, x1, width), {
        x1: 'x1', x2: 'x2', y1: 0, y2: 1, insetTop: 0.5, insetBottom: 0.5,
        fill: (d: { party: string }) => meta.gov_colours[d.party], pointerEvents: 'none'
      }),
      Plot.text(stripeLabels(spans, x0, x1, width), {
        x: 'mid', y: 0.5, text: 'party', fill: 'white', fontSize: 10.5, fontWeight: 600, pointerEvents: 'none'
      }),
      Plot.text([width < 640 ? 'In power' : 'Party in power'], { frameAnchor: 'left', dx: -10, textAnchor: 'end', fontSize: width < 640 ? 11 : 12, fill: '#52606d' })
    ]
  })
  // Recessions: white = expansion, 40% grey = recession (month after the
  // peak through the trough month)
  const ym = (s: string) => new Date(`${s}-01T00:00:00Z`).toLocaleDateString('en-CA', { year: 'numeric', month: 'long', timeZone: 'UTC' })
  const recs = (meta.recessions ?? [])
    .map((r) => ({ start: new Date(`${r.start}T00:00:00Z`), end: new Date(`${r.end}T00:00:00Z`), peak: r.peak, trough: r.trough }))
    .filter((r) => r.end > x0 && r.start < x1)
    .map((r) => ({ ...r, start: r.start < x0 ? x0 : r.start, end: r.end > x1 ? x1 : r.end }))
  const r = Plot.plot({
    width, height: 14,
    marginLeft: MARGIN_LEFT, marginRight: MARGIN_RIGHT, marginTop: 0, marginBottom: 4,
    x: { domain: [x0, x1], axis: null },
    y: { axis: null, domain: [0, 1] },
    marks: [
      Plot.rectY([{ a: x0, b: x1 }], { x1: 'a', x2: 'b', y1: 0, y2: 1, fill: '#ffffff', stroke: '#e4e7eb', inset: 0.5 }),
      Plot.rectY(recs, {
        x1: 'start', x2: 'end', y1: 0, y2: 1, fill: '#999999', inset: 0.5,
        title: (d) => `Recession: ${ym(d.peak)} peak to ${ym(d.trough)} trough (C.D. Howe Institute Business Cycle Council)`
      }),
      Plot.text(['Recessions'], { frameAnchor: 'left', dx: -10, textAnchor: 'end', fontSize: width < 640 ? 11 : 12, fill: '#52606d' })
    ]
  })
  labelPlot(p, 'Party in power'); labelPlot(r, 'Recessions')
  els.stripe.replaceChildren(p, r)
}

function stripeLabels(spans: { start: Date; end: Date; party: string }[], x0: Date, x1: Date, width: number) {
  const pxPerMs = Math.max(1, width - MARGIN_LEFT - MARGIN_RIGHT) / (x1.getTime() - x0.getTime())
  // back-to-back governments of the same party count as one stretch
  const runs: { start: Date; end: Date; party: string }[] = []
  for (const s of [...spans].sort((a, b) => a.start.getTime() - b.start.getTime())) {
    const last = runs[runs.length - 1]
    if (last && last.party === s.party && s.start.getTime() - last.end.getTime() < 864e5 * 2) last.end = s.end
    else runs.push({ ...s })
  }
  const best = new Map<string, { start: Date; end: Date; party: string }>()
  for (const s of runs) {
    const b = best.get(s.party)
    if (!b || s.end.getTime() - s.start.getTime() > b.end.getTime() - b.start.getTime()) best.set(s.party, s)
  }
  return [...best.values()]
    .filter((s) => (s.end.getTime() - s.start.getTime()) * pxPerMs > s.party.length * 6.5 + 10)
    .map((s) => {
      const mid = (s.start.getTime() + s.end.getTime()) / 2
      const half = (s.party.length * 6.5) / 2 / pxPerMs + 5 / pxPerMs   // text half-width plus padding
      return { party: s.party, mid: new Date(mid), x1: new Date(mid - half), x2: new Date(mid + half) }
    })
}

// The latest survey in view, in one line
function latestLine(rows: { file_id: string; date: Date; source: string }[]): { fid: string; head: string } | null {
  if (!rows.length) return null
  const last = rows.reduce((a, b) => (b.date > a.date ? b : a))
  return { fid: last.file_id, head: `Latest survey (${last.source}, ${fmtDate(last.date)}):` }
}

function draw(data: Estimate[], trends: TrendPoint[]): void {
  const dv = currentDv()
  const iv = currentIv()
  const shown = iv.groups.filter((g) => !state.hidden.has(g))
  const d = data.filter((r) => shown.includes(r.group))
  const t = trends.filter((r) => shown.includes(r.group))

  els.takeaway.hidden = false
  const width = Math.max(280, els.chart.clientWidth)
  MARGIN_LEFT = marginLeft(width)
  const height = Math.max(300, els.chart.clientHeight)

  drawStripe(width)

  if (d.length === 0) {
    els.takeaway.textContent = ''
    els.chart.innerHTML = `<div class="status">No surveys asked this question between ${state.from} and ${state.to}. Widen the year range below.</div>`
    return
  }

  {
    const pctM = state.mode === 'pct', isNet = pctM && state.side === 'net'
    const val = (x: number) => !pctM ? x.toFixed(2) : isNet ? `${x > 0 ? '+' : x < 0 ? '−' : ''}${Math.abs(x).toFixed(0)} pts` : `${x.toFixed(0)}%`
    const L = latestLine(d)
    if (L) {
      const rows = d.filter((r) => r.file_id === L.fid).sort((a, b) => b.estimate - a.estimate)
      const what = !pctM ? ' (0–1 scale)' : isNet ? ' (net)' : ` (% ${dv.sides[state.side as 'high' | 'mid' | 'low'].toLowerCase()})`
      els.takeaway.innerHTML = `<b>${L.head}</b> ` + rows.map((r) => `${shown.length > 1 ? `${r.group} ` : ''}${val(r.estimate)}`).join(' · ') + what
    } else els.takeaway.textContent = ''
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

  const pctMode = state.mode === 'pct'
  const net = pctMode && state.side === 'net'
  // y axis: answer labels on the 0-1 scale (means), 0-100% or -100 to +100 points
  const yTicks = !pctMode ? dv.breaks : net ? [-100, -50, 0, 50, 100] : [0, 25, 50, 75, 100]
  const points = state.points
  const showTrend = state.trend || !points
  const bandRows = t.filter((r) => r.lower != null && r.upper != null)
  const spanLo = points ? d.map((r) => r.lower) : bandRows.map((r) => r.lower as number)
  const spanHi = points ? d.map((r) => r.upper) : bandRows.map((r) => r.upper as number)
  const lo = !pctMode ? Math.min(0, ...spanLo) : net ? -100 : 0
  const hi = !pctMode ? Math.max(1, ...spanHi) : 100

  // Axis labels: bold and larger. Answer labels on the y axis wrap onto
  // extra lines when they're wider than the left margin.
  const narrow = width < 640
  const axisFont = narrow ? 11 : 15
  const yPad = narrow ? 6 : 8
  const maxChars = Math.max(6, Math.floor((MARGIN_LEFT - yPad - 6) / (axisFont * 0.6)))
  const tickFormat = (v: number) => {
    if (net) return v === 0 ? 'Even' : wrapLabel(`${v > 0 ? '+' : '−'}${Math.abs(v)} ${v > 0 ? dv.sides.high : dv.sides.low}`.toLowerCase().replace(/^./, (c) => c.toUpperCase()), maxChars)
    if (pctMode) return `${v}%`
    const i = dv.breaks.findIndex((b) => Math.abs(b - v) < 1e-6)
    return i >= 0 ? wrapLabel(dv.levels[i], maxChars) : ''
  }
  // In percentage mode, a middle option ("neutral", "same") draws answers
  // away from both sides, so shares from surveys with and without one aren't
  // directly comparable. Whichever format is less common for this question
  // gets open dots, so the exceptions stand out.
  const openDot = (r: Estimate) => pctMode && state.side !== 'mid' && (midFormat === 'minority' ? !!r.has_mid : midFormat === 'majority' ? !r.has_mid : false)
  const sideName = net ? 'Net' : pctMode ? dv.sides[state.side as 'high' | 'mid' | 'low'] : ''
  const pctFmt = (x: number) => `${net && x > 0 ? '+' : ''}${x.toFixed(0)}${net ? ' pts' : '%'}`
  // Full breakdown, one tooltip line per answer (prefixed so a side's name
  // can't collide with the main channel's label)
  const shareCh = (label: string, f: (r: Estimate) => number | null | undefined) =>
    ({ value: (r: Estimate) => { const v = f(r); return v == null ? '—' : `${v.toFixed(0)}%` }, label: `  ${label}` })
  const tipChannels: Record<string, Plot.ChannelValueSpec> = pctMode
    ? {
        Group: 'group', Survey: 'source',
        Fielded: { value: (r: Estimate) => fmtDate(r.date), label: 'Fielded' },
        [sideName]: { value: (r: Estimate) => `${pctFmt(r.estimate)}  (95% CI ${pctFmt(r.lower)} to ${pctFmt(r.upper)})`, label: sideName },
        ...(net || state.side !== 'high' ? { _h: shareCh(dv.sides.high, (r) => r.share_high) } : {}),
        ...(state.side !== 'mid' && midFormat !== 'none' ? { _m: shareCh(dv.sides.mid, (r) => r.share_mid) } : {}),
        ...(net || state.side !== 'low' ? { _l: shareCh(dv.sides.low, (r) => r.share_low) } : {}),
        _n: { value: nLabel, label: 'Weighted N' }
      }
    : {
        Group: 'group', Survey: 'source',
        Fielded: { value: (r: Estimate) => fmtDate(r.date), label: 'Fielded' },
        Estimate: { value: (r: Estimate) => fmt(r.estimate), label: 'Estimate' },
        '95% CI': { value: (r: Estimate) => `${fmt(r.lower)} – ${fmt(r.upper)}`, label: '95% CI' },
        _n: { value: nLabel, label: currentIv().id === 'none' ? 'Weighted N' : 'Weighted N (model)' }
      }
  const tipFormat: Record<string, boolean> = { x: false, y: false, fill: false, stroke: false, strokeWidth: false, r: false }
  for (const k of Object.keys(tipChannels)) tipFormat[k] = true
  const axisText = { fontSize: axisFont, fontWeight: 'bold', fill: '#323f4b' } as const

  const p = Plot.plot({
    width, height,
    marginLeft: MARGIN_LEFT, marginRight: MARGIN_RIGHT, marginTop: 14, marginBottom: narrow ? 30 : 36,
    style: { fontSize: narrow ? '11px' : '13px', fontFamily: 'inherit', color: '#323f4b' },
    x: { type: 'utc', domain: xDomain(), label: null },
    y: { domain: [lo, hi], label: null },
    color: { domain: iv.groups, range: iv.groups.map((g) => iv.colours[g]) },
    marks: [
      Plot.gridX(yearTicks(width)),
      Plot.gridY(yTicks),
      net ? Plot.ruleY([0], { stroke: '#7b8794', strokeWidth: 1.5 }) : null,
      Plot.axisX(yearTicks(width), { label: null, ...axisText }),
      Plot.axisY(yTicks, { tickFormat, label: null, tickSize: 0, tickPadding: yPad, lineHeight: 1.1, ...axisText }),
      // Trend-only view: loess line with its 95% confidence ribbon
      !points
        ? Plot.areaY(bandRows, {
            x: 'date', y1: 'lower', y2: 'upper', fill: 'group', fillOpacity: 0.16,
            z: (r: TrendPoint) => `${r.group}|${r.seg}`, curve: 'natural'
          })
        : null,
      points ? Plot.ruleX(pos, { x: 'xd', y1: 'lower', y2: 'upper', stroke: 'group', strokeOpacity: 0.28, strokeWidth: 2 }) : null,
      showTrend
        ? Plot.line(t, { x: 'date', y: 'estimate', stroke: 'group', z: (r) => `${r.group}|${r.seg}`, strokeWidth: points ? 2.6 : 3, curve: 'natural' })
        : null,
      !points
        ? Plot.tip(t, Plot.pointer({
            x: 'date', y: 'estimate', stroke: 'group', fontSize: 12,
            channels: {
              Group: 'group',
              Year: { value: (r: TrendPoint) => r.date.getUTCFullYear(), label: 'Year' },
              Trend: { value: (r: TrendPoint) => (pctMode ? pctFmt(r.estimate) : fmt(r.estimate)), label: 'Trend' },
              '95% band': {
                value: (r: TrendPoint) => r.lower == null || r.upper == null ? 'not estimable (too few surveys)'
                  : pctMode ? `${pctFmt(r.lower)} to ${pctFmt(r.upper)}` : `${fmt(r.lower)} – ${fmt(r.upper)}`,
                label: '95% band'
              }
            },
            format: { x: false, y: false, stroke: false, Group: true, Year: true, Trend: true, '95% band': true }
          }))
        : null,
      !points ? null : Plot.dot(pos, {
        x: 'xd', y: 'estimate', r: width < 640 ? 4.5 : 5.5,
        fill: (r: Estimate) => (openDot(r) ? 'white' : iv.colours[r.group]),
        stroke: (r: Estimate) => (openDot(r) ? iv.colours[r.group] : 'white'),
        strokeWidth: (r: Estimate) => (openDot(r) ? 2 : 1),
        channels: tipChannels,
        tip: { format: tipFormat, fontSize: 12, lineWidth: 36 }
      })
    ]
  })
  labelPlot(p, `${dv.label}: ${els.subtitle.textContent}. Survey estimates over time.`)
  els.chart.replaceChildren(p)
}

// ── Gap view ─────────────────────────────────────────────────────────────────

const GAP_COLOUR = '#6741d9'
// Statistically significant at the 5% level: the 95% CI excludes zero
const sig = (r: GapRow) => r.lower > 0 || r.upper < 0

function drawGap(data: GapRow[], trends: TrendPoint[]): void {
  const dv = currentDv()
  const A = state.ga
  const B = state.gb
  els.takeaway.hidden = false
  const width = Math.max(280, els.chart.clientWidth)
  MARGIN_LEFT = marginLeft(width)
  const height = Math.max(300, els.chart.clientHeight)
  drawStripe(width)

  if (data.length === 0) {
    els.takeaway.textContent = ''
    els.chart.innerHTML = `<div class="status">No survey between ${state.from} and ${state.to} has estimates for both ${A} and ${B} on this question. Widen the year range or pick other groups.</div>`
    return
  }

  const pctMode = state.mode === 'pct'
  const net = pctMode && state.side === 'net'
  const points = state.points
  const showTrend = state.trend || !points
  const bandRows = trends.filter((r) => r.lower != null && r.upper != null)

  {
    const L = latestLine(data)
    const r = data.find((x) => x.file_id === L?.fid)
    const g = (x: number) => pctMode ? `${x > 0 ? '+' : x < 0 ? '−' : ''}${Math.abs(x).toFixed(0)} pts` : `${x > 0 ? '+' : x < 0 ? '−' : ''}${Math.abs(x).toFixed(2)}`
    els.takeaway.innerHTML = L && r
      ? `<b>${L.head}</b> ${A} minus ${B} = ${g(r.estimate)} (95% CI ${g(r.lower)} to ${g(r.upper)}), ${sig(r) ? 'statistically significant' : 'not statistically significant'}`
      : ''
  }

  // Symmetric y axis around zero, so "A higher" and "B higher" get equal room
  const vals = [
    ...(points ? data.flatMap((r) => [r.lower, r.upper]) : bandRows.flatMap((r) => [r.lower as number, r.upper as number])),
    ...(showTrend ? trends.map((r) => r.estimate) : [])
  ]
  const step = pctMode ? 10 : 0.05
  const m = Math.max(pctMode ? 10 : 0.1, Math.ceil(Math.max(...vals.map(Math.abs)) / step - 1e-9) * step)

  const sign = (x: number) => (x > 0 ? '+' : x < 0 ? '−' : '')
  const gapFmt = (x: number) => pctMode ? `${sign(x)}${Math.abs(x).toFixed(0)} pts` : `${sign(x)}${Math.abs(x).toFixed(2)}`
  const valFmt = (x: number) => !pctMode ? fmt(x) : net ? `${x > 0 ? '+' : ''}${x.toFixed(0)}` : `${x.toFixed(0)}%`
  const narrow = width < 640
  const axisFont = narrow ? 11 : 15
  const axisText = { fontSize: axisFont, fontWeight: 'bold', fill: '#323f4b' } as const
  const yTicks = narrow ? 5 : 7
  const tickFormat = (v: number) => (Math.abs(v) < 1e-9 ? 'No gap' : gapFmt(v))
  const what = !pctMode ? 'Average' : net ? 'Net' : `% ${dv.sides[state.side as 'high' | 'mid' | 'low'].toLowerCase()}`
  const halo = { stroke: 'white', strokeWidth: 4, paintOrder: 'stroke' } as const
  // Say what "higher" means for this question and view
  const higher = !pctMode || net
    ? `more on the “${dv.sides.high.toLowerCase()}” side`
    : `more likely to say “${dv.sides[state.side as 'high' | 'mid' | 'low'].toLowerCase()}”`

  const p = Plot.plot({
    width, height,
    marginLeft: MARGIN_LEFT, marginRight: MARGIN_RIGHT, marginTop: 14, marginBottom: narrow ? 30 : 36,
    style: { fontSize: narrow ? '11px' : '13px', fontFamily: 'inherit', color: '#323f4b' },
    x: { type: 'utc', domain: xDomain(), label: null },
    y: { domain: [-m, m], label: null },
    marks: [
      Plot.gridX(yearTicks(width)),
      Plot.gridY({ ticks: yTicks }),
      Plot.ruleY([0], { stroke: '#52606d', strokeWidth: 1.5 }),
      Plot.axisX(yearTicks(width), { label: null, ...axisText }),
      Plot.axisY({ ticks: yTicks, tickFormat, label: null, tickSize: 0, tickPadding: narrow ? 6 : 8, ...axisText }),
      Plot.text([`▲ ${A} ${higher}`], { frameAnchor: 'top-left', dx: 8, dy: 6, fill: GAP_COLOUR, fontWeight: 600, fontSize: narrow ? 11 : 13, ...halo }),
      Plot.text([`▼ ${B} ${higher}`], { frameAnchor: 'bottom-left', dx: 8, dy: -6, fill: GAP_COLOUR, fontWeight: 600, fontSize: narrow ? 11 : 13, ...halo }),
      !points
        ? Plot.areaY(bandRows, { x: 'date', y1: 'lower', y2: 'upper', fill: GAP_COLOUR, fillOpacity: 0.16, z: 'seg', curve: 'natural' })
        : null,
      points ? Plot.ruleX(data, { x: 'date', y1: 'lower', y2: 'upper', stroke: GAP_COLOUR, strokeOpacity: 0.28, strokeWidth: 2 }) : null,
      showTrend
        ? Plot.line(trends, { x: 'date', y: 'estimate', z: 'seg', stroke: GAP_COLOUR, strokeWidth: points ? 2.6 : 3, curve: 'natural' })
        : null,
      !points
        ? Plot.tip(trends, Plot.pointer({
            x: 'date', y: 'estimate', fontSize: 12,
            channels: {
              Year: { value: (r: TrendPoint) => r.date.getUTCFullYear(), label: 'Year' },
              Gap: { value: (r: TrendPoint) => gapFmt(r.estimate), label: `Gap (${A} − ${B})` },
              '95% band': {
                value: (r: TrendPoint) => r.lower == null || r.upper == null ? 'not estimable (too few surveys)' : `${gapFmt(r.lower)} to ${gapFmt(r.upper)}`,
                label: '95% band'
              }
            },
            format: { x: false, y: false, Year: true, Gap: true, '95% band': true }
          }))
        : null,
      !points ? null : Plot.dot(data, {
        x: 'date', y: 'estimate', r: narrow ? 4.5 : 5.5,
        // Hollow: the 95% CI includes zero (gap not statistically significant)
        fill: (r: GapRow) => (sig(r) ? GAP_COLOUR : 'white'),
        stroke: (r: GapRow) => (sig(r) ? 'white' : GAP_COLOUR),
        strokeWidth: (r: GapRow) => (sig(r) ? 1 : 2),
        channels: {
          Survey: 'source',
          Fielded: { value: (r: GapRow) => fmtDate(r.date), label: 'Fielded' },
          _a: { value: (r: GapRow) => valFmt(r.a), label: `${A} (${what.toLowerCase()})` },
          _b: { value: (r: GapRow) => valFmt(r.b), label: `${B} (${what.toLowerCase()})` },
          Gap: { value: (r: GapRow) => `${gapFmt(r.estimate)}  (95% CI ${gapFmt(r.lower)} to ${gapFmt(r.upper)})`, label: 'Gap' },
          _s: { value: (r: GapRow) => (sig(r) ? 'Yes (p < .05)' : 'No (95% CI includes zero)'), label: 'Significant' },
          _na: { value: (r: GapRow) => fmtN(r.n_a), label: `Weighted N, ${A}` },
          _nb: { value: (r: GapRow) => fmtN(r.n_b), label: `Weighted N, ${B}` }
        },
        tip: { format: { x: false, y: false, fill: false, stroke: false, strokeWidth: false, Survey: true, Fielded: true, _a: true, _b: true, Gap: true, _s: true, _na: true, _nb: true }, fontSize: 12, lineWidth: 36 }
      })
    ]
  })
  labelPlot(p, `${dv.label}: ${els.subtitle.textContent}. Gap between the two groups over time.`)
  els.chart.replaceChildren(p)
}

function gapNote(): string {
  const dv = currentDv()
  const iv = currentIv()
  const A = state.ga
  const B = state.gb
  const pts = state.points
  const unit = pts ? 'Each dot is one survey: ' : 'The trend is fitted to one gap per survey: '
  const measure = state.mode === 'mean'
    ? `${A}’s estimated marginal mean minus ${B}’s, on the 0–1 scale (from a weighted regression controlling for ${listJoin(iv.controls)})`
    : state.side === 'net'
      ? `${A}’s net score (% ${dv.sides.high.toLowerCase()} minus % ${dv.sides.low.toLowerCase()}) minus ${B}’s, in percentage points`
      : `the percentage of ${A} answering “${dv.sides[state.side as 'high' | 'mid' | 'low'].toLowerCase()}” minus the percentage of ${B}, in percentage points`
  const ciBasis = state.mode === 'mean'
    ? 'from the regression’s pairwise contrast, which accounts for the covariance between the two adjusted means'
    : 'the two groups being separate sets of respondents'
  const ci = pts ? `Bars are 95% confidence intervals for the gap (${ciBasis}); <b>hollow dots</b> mark gaps that are not statistically significant (the interval includes zero). ` : ''
  const trend = !pts
    ? 'The line is a loess trend, broken where no survey asked the question for more than ten years; the shaded band is its 95% confidence interval. '
    : state.trend ? 'The line is a loess trend, broken where no survey asked the question for more than ten years. ' : ''
  return unit + measure + `. Above the zero line, ${A} is higher; below it, ${B} is. ` + ci + trend +
    (pts ? `${hoverWord} a dot for both groups’ values. ` : `${hoverWord} the line for its value and band. `) + `Data exported ${meta.exported}.`
}

// A layer filling the chart area that scrolls when its plot is taller
function scrollBox(...kids: HTMLElement[]): HTMLElement {
  const box = document.createElement('div')
  box.className = 'chart-scroll'
  box.append(...kids)
  els.chart.replaceChildren(box)
  return box
}

async function drawDistribution(token: number): Promise<void> {
  const dv = currentDv()
  const iv = currentIv()
  const groups = iv.groups.filter((g) => !state.hidden.has(g))
  const width = Math.max(280, els.chart.clientWidth)
  const height = Math.max(300, els.chart.clientHeight)
  els.takeaway.textContent = ''
  els.takeaway.hidden = true      // no single latest value in the panel views
  els.stripe.replaceChildren()   // the party-in-power stripe doesn't line up with panels
  els.stripe.hidden = true
  const empty = `<div class="status">No surveys asked this question between ${state.from} and ${state.to}. Widen the year range below.</div>`

  if (state.view === 'stack') {
    const allRows = await queryShares(state.dv, state.iv, state.from, state.to)
    if (token !== renderToken) return
    const rows = keep(allRows)
    setCount(new Set(rows.map((r) => r.file_id)).size, new Set(allRows.map((r) => r.file_id)).size)
    if (!rows.length) { els.chart.innerHTML = empty; return }
    const names = partNames(dv.sides, dv.strong)
    const parts = partsPresent(rows)
    // "(not graded)" only matters when other surveys do grade that side
    if (!parts.includes('hs')) names.hu = dv.sides.high
    if (!parts.includes('ls')) names.lu = dv.sides.low
    const graded = parts.includes('hs') || parts.includes('ls')
    const key = document.createElement('div')
    key.className = 'legend part-key'
    key.innerHTML = parts.map((p) =>
      `<span class="chip" style="--c:${PART_COLOUR[p]}"><span class="swatch"></span>${names[p]}</span>`).join('')
    // Drawn in a scrolling layer over the chart area, sized from the area
    // (never from its own content, so redraws can't feed back into the size)
    const box = scrollBox(key)
    const avail = els.chart.clientHeight - key.offsetHeight - 8
    const bd = drawBreakdown({ rows, groups, names: dv.sides, strong: dv.strong, partLabels: names,
      from: state.from, to: state.to, width: box.clientWidth, height: Math.max(240, avail) })
    labelPlot(bd, `${dv.label}: answer breakdown per survey, one panel per group`)
    box.appendChild(bd)
    els.note.innerHTML = `One panel per group; each column is one survey, its answers stacked from ${dv.sides.low.toLowerCase()} (bottom) ` +
      `through the middle option (grey, where offered) to ${dv.sides.high.toLowerCase()} (top). ` +
      (graded ? `Dark shades are the scale's end points (“${dv.strong.high.toLowerCase()}”), light shades the inner points; a mid tone ` +
        `marks surveys that offered only a plain ${dv.sides.high.toLowerCase()}/${dv.sides.low.toLowerCase()} on that side. ` : '') +
      `Weighted percentages, not adjusted for other ` +
      `characteristics; “don’t know” and refusals excluded. ${hoverWord} a column for its full breakdown.` + filterNote(false) + ` Data exported ${meta.exported}.`
    return
  }

  // All answers: middle panel only when at least a quarter of surveys offered one
  const showMid = midCount.withMid > 0 && midCount.withMid / Math.max(1, midCount.surveys) >= 0.25
  const sides: AnsSide[] = showMid ? ['high', 'mid', 'low'] : ['high', 'low']
  const per = await Promise.all(sides.map((sd) => series(
    (f, t) => queryPct(state.dv, state.iv, sd, f, t), (f, t) => queryPctTrends(state.dv, state.iv, sd, f, t), [0, 100])
    .then((r) => ({ est: r.data.map((x) => ({ ...x, side: sd })), trends: r.trends.map((x) => ({ ...x, side: sd })), all: r.all }))))
  if (token !== renderToken) return
  const est = per.flatMap((p) => p.est)
  const trends = per.flatMap((p) => p.trends)
  setCount(new Set(est.map((r) => r.file_id)).size, Math.max(...per.map((p) => p.all)))
  if (!est.length) { els.chart.innerHTML = empty; return }
  const box = scrollBox()
  const ans = drawAnswers({ sides, names: dv.sides, groups, colours: iv.colours, allGroups: iv.groups,
    est, trends, from: state.from, to: state.to, points: state.points, trend: state.trend, width: box.clientWidth, height })
  labelPlot(ans, `${dv.label}: share giving each answer, one panel per answer`)
  box.appendChild(ans)
  const midNote = !showMid && midCount.withMid > 0
    ? ` The “${dv.sides.mid.toLowerCase()}” panel is left out: only ${midCount.withMid} of ${midCount.surveys} surveys offered a middle option.`
    : showMid ? ' The middle panel has only the surveys that offered a middle option.' : ''
  els.note.innerHTML = (state.points
    ? 'One panel per answer, “strongly” and “somewhat” combined. Each dot is one survey: the weighted percentage of the group giving that answer, with its 95% confidence interval. '
    : 'One panel per answer, “strongly” and “somewhat” combined. Lines are loess trends of the weighted percentages, with 95% confidence bands (none where too few surveys). ') +
    'Not adjusted for other characteristics; “don’t know” and refusals excluded.' + midNote + filterNote() + ` Data exported ${meta.exported}.`
}

async function refresh(structural: boolean): Promise<void> {
  if (!ready) return
  paintSrcPop()
  const token = ++renderToken
  buildLegend()
  buildPair()
  writeHash()

  const dv = currentDv()
  const iv = currentIv()
  paintMode()
  paintToggles()
  await buildSides()
  if (token !== renderToken) return
  const none = iv.id === 'none'
  paintTitle()
  const trendNote = !state.points
    ? 'Lines are loess trends through the survey estimates, broken where no survey asked the question for more than ten years; shaded bands are their 95% confidence intervals (none where too few surveys to estimate one). '
    : state.trend ? 'Lines are loess trends, broken where no survey asked the question for more than ten years. ' : ''
  const pts = state.points
  const unit = pts ? 'Each dot is one survey: ' : 'The trends are fitted to one estimate per survey: '
  const midNote = pts && state.side !== 'mid' && (midFormat === 'minority' || midFormat === 'majority')
    ? (midFormat === 'minority'
      ? `<b>Open dots</b> mark surveys that also offered a middle option (“${dv.sides.mid.toLowerCase()}”), which lowers both sides’ shares. `
      : `<b>Open dots</b> mark surveys that offered no middle option (“${dv.sides.mid.toLowerCase()}”), which raises both sides’ shares. `)
    : !pts && state.side !== 'mid' && (midFormat === 'minority' || midFormat === 'majority')
      ? `Surveys with and without a middle option (“${dv.sides.mid.toLowerCase()}”) are mixed in the trends; show the survey points to see which is which. `
      : ''
  const hover = pts ? `${hoverWord} a dot for details. ` : `${hoverWord} a line for its value and band. `
  els.note.innerHTML = state.mode === 'mean'
    ? unit + (none
      ? 'the weighted mean of all respondents on a 0–1 scale (not adjusted; “don’t know” and refusals excluded). '
      : `the group's estimated marginal mean on a 0–1 scale, from a weighted regression ` +
        `controlling for ${listJoin(iv.controls)}. `) + (pts ? 'Bars are 95% confidence intervals. ' : '') + trendNote +
      hover + `Data exported ${meta.exported}.`
    : unit + (none ? 'the weighted percentage of all respondents giving that answer (' : `the weighted percentage of the group giving that answer (not adjusted for other ` +
      `characteristics; `) + `“don’t know” and refusals excluded). Agree/disagree scales are collapsed to their two sides. ` +
      midNote + (pts ? 'Bars are 95% confidence intervals. ' : '') + trendNote +
      (pts ? `${hoverWord} a dot for the full breakdown. ` : hover) + `Data exported ${meta.exported}.`

  // Breakdown view and "All answers" draw the full answer distribution
  const toggles = document.querySelector<HTMLElement>('.toggles')!
  toggles.hidden = state.view === 'stack'
  if (state.mode === 'pct' && (state.view === 'stack' || state.side === 'all')) {
    await drawDistribution(token)
    if (token !== renderToken) return
    if (structural) paintRug(); else showCard(pinned)
    return
  }

  if (state.view === 'gap') {
    els.note.innerHTML = gapNote()
    const side = state.mode === 'mean' ? '' : state.side
    const { data, trends, all } = await series(
      (f, t) => queryGaps(state.mode, side, state.dv, state.iv, state.ga, state.gb, f, t),
      (f, t) => queryGapTrends(state.mode, side, state.dv, state.iv, state.ga, state.gb, f, t), null)
    if (token !== renderToken) return
    els.note.innerHTML += filterNote()
    setCount(data.length, all)
    drawGap(data, trends)
    if (structural) paintRug(); else showCard(pinned)
    return
  }

  const side = state.side as 'high' | 'mid' | 'low' | 'net'
  const { data, trends, all } = state.mode === 'mean'
    ? await series((f, t) => queryEstimates(state.dv, state.iv, f, t), (f, t) => queryTrends(state.dv, state.iv, f, t), null)
    : await series((f, t) => queryPct(state.dv, state.iv, side, f, t), (f, t) => queryPctTrends(state.dv, state.iv, side, f, t),
        side === 'net' ? [-100, 100] : [0, 100])
  if (token !== renderToken) return
  els.note.innerHTML += filterNote()
  setCount(new Set(data.map((r) => r.file_id)).size, all)
  draw(data, trends)
  if (structural) paintRug(); else showCard(pinned)
}

function paintTitle(): void {
  const dv = currentDv()
  const iv = currentIv()
  const by = `${iv.id === 'none' ? 'All respondents' : `By ${iv.label.replace(/^./, (c) => c.toLowerCase())}`} · ${state.from}–${state.to}`
  const what = state.mode === 'mean' ? 'Average position'
    : state.view === 'stack' ? 'Answer breakdown per survey'
    : state.side === 'net' ? `Net: % ${dv.sides.high.toLowerCase()} minus % ${dv.sides.low.toLowerCase()}`
    : state.side === 'all' ? 'Share giving each answer'
    : `% ${dv.sides[state.side].toLowerCase()}`
  els.title.textContent = dv.label
  els.subtitle.textContent = state.view === 'gap'
    ? `${what} · ${state.ga} minus ${state.gb} · ${state.from}–${state.to}`
    : `${what} · ${by}`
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
  // defaults on opening: Mean, desired immigration level, all respondents,
  // survey points on, trend lines off
  const ivId = meta.ivs.some((d) => d.id === h.iv) ? h.iv! : 'none'
  const iv = meta.ivs.find((d) => d.id === ivId)!
  const clamp = (y: number | undefined, dflt: number) =>
    y === undefined || Number.isNaN(y) ? dflt : Math.min(hi, Math.max(lo, Math.round(y)))
  let from = clamp(h.from, lo)
  let to = clamp(h.to, hi)
  if (from > to) [from, to] = [to, from]
  return {
    dv, iv: ivId, from, to,
    hidden: h.hidden ? new Set([...h.hidden].filter((g) => iv.groups.includes(g))) : defaultHidden(iv),
    trend: h.trend ?? false,
    points: h.points ?? true,
    mode: h.mode ?? 'mean',
    side: h.side ?? 'high',
    view: h.view ?? 'groups',
    // checked against the vendor list once the database is up
    excl: new Set([...(h.excl ?? [])].filter((s) => !sources.length || sources.some((x) => x.source === s))),
    ...gapPair(iv, h.ga, h.gb)
  }
}

// A valid A/B pair from the link, else the grouping's default
function gapPair(iv: IvMeta, a?: string, b?: string): { ga: string; gb: string } {
  if (a && b && a !== b && iv.groups.includes(a) && iv.groups.includes(b)) return { ga: a, gb: b }
  if (iv.gap_default) return { ga: iv.gap_default[0], gb: iv.gap_default[1] }
  return { ga: iv.groups[0] ?? '', gb: iv.groups[1] ?? '' }
}

// A pasted link or back/forward changes the hash: re-read it into the controls.
window.addEventListener('hashchange', () => {
  if (!meta) return
  state = stateFromHash()
  els.dv.value = state.dv
  els.iv.value = state.iv
  els.trend.checked = state.trend
  els.points.checked = state.points
  els.from.value = String(state.from)
  els.to.value = String(state.to)
  paintRange()
  refresh(true)
})

function setupAbout(): void {
  const dlg = $<HTMLDialogElement>('about')
  $('about-open').addEventListener('click', () => dlg.showModal())
  $('about-close').addEventListener('click', () => dlg.close())
  // click on the backdrop closes it
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close() })
}

async function main(): Promise<void> {
  meta = await fetch(new URL('data/meta.json', document.baseURI)).then((r) => r.json())
  const [lo, hi] = meta.year_range
  state = stateFromHash()
  setupSources()
  els.brandSub.textContent = `${lo}–${hi} · ${meta.n_surveys} surveys`

  buildSelects()
  setupRange()
  setupAbout()
  // Paint the controls and headings in their final state before the query
  // engine is up, so nothing shifts when the chart arrives
  buildLegend()
  buildPair()
  paintMode()
  paintToggles()
  paintTitle()

  try {
    await initDb()
  } catch (e) {
    els.status.textContent = `Could not start the query engine (${(e as Error).message}). Try a recent version of Chrome, Firefox, Safari or Edge.`
    els.status.classList.add('error')
    return
  }
  sources = await querySources()
  state.excl = new Set([...state.excl].filter((s) => sources.some((x) => x.source === s)))
  ready = true
  await refresh(true)

  let rt: number | undefined
  new ResizeObserver(() => {
    window.clearTimeout(rt)
    rt = window.setTimeout(() => refresh(false), 80)
  }).observe(els.chart)
}

main()
