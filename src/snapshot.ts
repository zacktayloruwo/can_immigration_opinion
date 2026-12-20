// One survey's answer distribution by group: diverging stacked bars centred
// on the middle option. Used by the main app's survey rug card.
import * as Plot from '@observablehq/plot'
import type { ShareRow } from './db'

export type Side = 'high' | 'mid' | 'low'
export interface Sides { high: string; mid: string; low: string }

// Neutral diverging pair (no good/bad judgement), grey middle
export const SIDE_COLOUR: Record<Side, string> = { high: '#6b8e23', mid: '#c4cdd5', low: '#8b5a2b' }

const fmtN = (x: number) => Math.round(x).toLocaleString('en-CA')
const axisText = { fontWeight: 'bold', fill: '#323f4b' } as const

function segments(rows: ShareRow[]) {
  return rows.flatMap((d) => {
    const mid = d.mid ?? 0
    return [
      { ...d, side: 'low' as Side, x1: -(mid / 2 + d.low), x2: -mid / 2, v: d.low },
      { ...d, side: 'mid' as Side, x1: -mid / 2, x2: mid / 2, v: mid },
      { ...d, side: 'high' as Side, x1: mid / 2, x2: mid / 2 + d.high, v: d.high }
    ].filter((x) => x.v > 0)
  })
}

export function snapshotPlot(rows: ShareRow[], groups: string[], sides: Sides, width: number,
  compact = false): SVGElement | HTMLElement {
  const gs = groups.filter((g) => rows.some((r) => r.group === g))
  const segs = segments(rows.filter((r) => gs.includes(r.group)))
  const L = Math.ceil(Math.max(50, ...segs.map((x) => Math.max(Math.abs(x.x1), Math.abs(x.x2)))) / 10) * 10
  const rowH = compact ? 24 : 54
  const fs = compact ? 11 : 13
  const ticks = compact ? 5 : 9
  const pct = (v: number) => `${Math.abs(v)}%`
  return Plot.plot({
    width, height: (compact ? 38 : 64) + rowH * gs.length,
    marginLeft: compact ? 118 : 150, marginRight: compact ? 10 : 24, marginTop: compact ? 20 : 34, marginBottom: compact ? 18 : 30,
    style: { fontSize: compact ? '10px' : '12px', fontFamily: 'inherit', background: 'transparent' },
    x: { domain: [-L, L], label: null },
    y: { domain: gs, label: null, padding: compact ? 0.18 : 0.28 },
    color: { domain: ['low', 'mid', 'high'], range: [SIDE_COLOUR.low, SIDE_COLOUR.mid, SIDE_COLOUR.high] },
    marks: [
      Plot.gridX({ ticks, stroke: '#e4e7eb', strokeOpacity: 1 }),
      Plot.axisX({ ticks, tickFormat: pct, fontSize: compact ? 9 : 12, tickSize: compact ? 0 : 6 }),
      Plot.axisY({ ...axisText, fontSize: compact ? 11 : 14, tickSize: 0, tickPadding: compact ? 6 : 10 }),
      Plot.barX(segs, {
        x1: 'x1', x2: 'x2', y: 'group', fill: 'side',
        ...(compact ? {} : {
          channels: { Answer: { value: (x: { side: Side }) => sides[x.side], label: 'Answer' },
            Share: { value: (x: { v: number }) => `${x.v.toFixed(0)}%`, label: 'Share' },
            N: { value: (x: ShareRow) => fmtN(x.n_w), label: 'Weighted N (group)' } },
          tip: { format: { x1: false, x2: false, y: true, fill: false }, fontSize: 12, lineWidth: 36 }
        })
      }),
      Plot.text(segs.filter((x) => x.v >= (compact ? 8 : 6)), {
        x: (x) => (x.x1 + x.x2) / 2, y: 'group', text: (x) => (compact ? x.v.toFixed(0) : `${x.v.toFixed(0)}%`),
        fill: (x) => (x.side === 'mid' ? '#1f2933' : 'white'), fontWeight: 700, fontSize: fs
      }),
      Plot.ruleX([0], { stroke: '#1f2933', strokeWidth: compact ? 1 : 1.2 }),
      Plot.text([`◀ ${sides.low}`], { frameAnchor: 'top-left', dy: compact ? -13 : -22, fill: SIDE_COLOUR.low, fontWeight: 700, fontSize: fs }),
      Plot.text([`${sides.high} ▶`], { frameAnchor: 'top-right', dy: compact ? -13 : -22, fill: SIDE_COLOUR.high, fontWeight: 700, fontSize: fs }),
      segs.some((x) => x.side === 'mid')
        ? Plot.text([sides.mid], { x: 0, frameAnchor: 'top', dy: compact ? -13 : -22, fill: '#52606d', fontWeight: 700, fontSize: fs })
        : null
    ]
  })
}
