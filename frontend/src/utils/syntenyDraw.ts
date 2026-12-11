// Draws the Structure view on a 2D canvas context: a fixed header (axis, gene
// track, reference row) over the structure rows, which scroll, with ribbons
// between neighbouring rows. Only rows in view are drawn. hitTest finds what
// is under the mouse from the same geometry.

import type { Rgb } from './colorRamp'
import type { FigureLegend, FigureTheme } from './figureExport'
import { GENE_MINUS_COLOR, GENE_PLUS_COLOR } from './geneNodes'
import type { GeneRecord } from './geneTrackBed'
import type { RowBlock, SyntenyBlocks } from './syntenyBlocks'
import {
  type GeneLanes,
  type PickedStretch,
  type StructureHighlight,
  type SyntenyRow,
  blockRowSpan,
  blockX,
  ribbonShapes,
} from './syntenyLayout'

export const LABEL_WIDTH = 220
// Blocks or stretches clicked in the Structure view, each outlined there and
// highlighted on its nodes in the graph in its own color (none amber, the
// gene highlight's).
export const STRETCH_PICK_COLORS = [
  { light: '#db2777', dark: '#f472b6' },
  { light: '#0284c7', dark: '#38bdf8' },
  { light: '#16a34a', dark: '#4ade80' },
  { light: '#7c3aed', dark: '#a78bfa' },
  { light: '#dc2626', dark: '#f87171' },
]
export const stretchPickColor = (color: number, isDarkMode: boolean) =>
  STRETCH_PICK_COLORS[color % STRETCH_PICK_COLORS.length]![isDarkMode ? 'dark' : 'light']

// The highlights as a figure legend.
export function highlightLegend(highlights: StructureHighlight[], isDarkMode: boolean): FigureLegend {
  return {
    kind: 'keys',
    title: 'Highlighted',
    keys: highlights.map(highlight => ({
      color: stretchPickColor(highlight.color, isDarkMode),
      label: `${highlight.title} (${highlight.detail})`,
    })),
  }
}
const AXIS_HEIGHT = 24
const GENE_LABEL_HEIGHT = 11
const GENE_GLYPH_HEIGHT = 12
const GENE_LANE_HEIGHT = GENE_LABEL_HEIGHT + GENE_GLYPH_HEIGHT + 3
const GENE_CHEVRON_SPACING = 40
// Blocks are BAND tall, above a row's line in the reference's orientation
// and below it when inverted; ribbons fill the space between rows.
const BAND = 8
const RIBBON_SPACE = 30
export const ROW_PITCH = 2 * BAND + RIBBON_SPACE
const RIGHT_MARGIN = 12

export interface SyntenyScene {
  blocks: SyntenyBlocks
  rows: SyntenyRow[]
  labels: string[]
  geneLanes: GeneLanes | null
  // The color scale's stops, from the reference's start to its end.
  stops: Rgb[]
  isDarkMode: boolean
  minOverlap: number
  // Rows with a haplotype found by name, and the one the search is on (-1:
  // none).
  found?: { rows: ReadonlySet<number>; current: number } | null
  // The highlighted genes (and the one open in the info panel), and the
  // reference intervals of their highlighted parts.
  selectedGenes?: ReadonlySet<GeneRecord>
  picked?: [number, number][] | null
  // Clicked blocks or stretches outside blocks, each per haplotype, in the
  // order picked.
  highlights?: { color: string; stretches: ReadonlyMap<number, readonly PickedStretch[]> }[]
}

export interface SyntenyViewport {
  width: number
  height: number
  // How far the structure rows are scrolled, in px.
  scrollTop: number
  // bp at the data area's left edge, and bp per px.
  xStart: number
  bpPerPx: number
  hover: SyntenyHit | null
}

export type SyntenyHit =
  | { kind: 'block'; row: number; block: number }
  // A stretch of the row's walk `walk` in no block, from and to in bp along
  // the row; or the break between walks walk - 1 and walk.
  | { kind: 'row'; row: number; walk: number; from: number; to: number }
  | { kind: 'break'; row: number; walk: number }
  | { kind: 'label'; row: number }
  | { kind: 'gene'; gene: GeneRecord }

// Header: axis, gene lanes, then the reference row's blocks.
function headerLayout(scene: SyntenyScene) {
  const genesTop = AXIS_HEIGHT + 4
  const laneCount = scene.geneLanes?.lanes.length ?? 0
  const referenceLine = genesTop + laneCount * GENE_LANE_HEIGHT + 6 + BAND
  return { genesTop, referenceLine, bottom: referenceLine + BAND }
}

// The structure rows' total height, for the scroll area.
export function rowsHeight(scene: SyntenyScene): number {
  return Math.max(0, scene.rows.length - 1) * ROW_PITCH + RIBBON_SPACE
}

// The header's height (fixed above the scrolling rows).
export function headerHeight(scene: SyntenyScene): number {
  return headerLayout(scene).bottom
}

// The y of row r's line on screen (r >= 1).
function rowLineY(scene: SyntenyScene, viewport: SyntenyViewport, r: number): number {
  return headerLayout(scene).bottom + RIBBON_SPACE + BAND + (r - 1) * ROW_PITCH - viewport.scrollTop
}

// The scroll position that puts row r (r >= 1) in the middle of the rows
// below the header, in a view `height` px tall.
export function rowScrollTop(scene: SyntenyScene, r: number, height: number): number {
  const bottom = headerLayout(scene).bottom
  return Math.max(0, RIBBON_SPACE + BAND + (r - 1) * ROW_PITCH - (height - bottom) / 2)
}

const toX = (viewport: SyntenyViewport, bp: number) =>
  LABEL_WIDTH + (bp - viewport.xStart) / viewport.bpPerPx

function colorAt(scene: SyntenyScene, refPosition: number, alpha = 1): string {
  const { referenceStart, referenceLength } = scene.blocks
  const t = Math.max(0, Math.min(1, (refPosition - referenceStart) / Math.max(1, referenceLength)))
  const stops = scene.stops
  const position = t * (stops.length - 1)
  const lower = Math.min(Math.floor(position), stops.length - 2)
  const s = position - lower
  const [r, g, b] = [0, 1, 2].map(i =>
    Math.round(stops[lower]![i]! + (stops[lower + 1]![i]! - stops[lower]![i]!) * s),
  )
  return `rgba(${r},${g},${b},${alpha})`
}

// A gradient from x1 to x2 for reference positions from..to (to < from runs
// backwards), with every stop of the color scale in between, so a reference
// position has the same color on every row.
function referenceGradient(
  ctx: CanvasRenderingContext2D,
  scene: SyntenyScene,
  x1: number,
  x2: number,
  from: number,
  to: number,
  alpha = 1,
): CanvasGradient | string {
  if (Math.abs(x2 - x1) < 1 || from === to) return colorAt(scene, (from + to) / 2, alpha)
  const gradient = ctx.createLinearGradient(x1, 0, x2, 0)
  gradient.addColorStop(0, colorAt(scene, from, alpha))
  gradient.addColorStop(1, colorAt(scene, to, alpha))
  const { referenceStart, referenceLength } = scene.blocks
  const lo = Math.min(from, to)
  const hi = Math.max(from, to)
  scene.stops.forEach((_, k) => {
    const ref = referenceStart + (k / (scene.stops.length - 1)) * referenceLength
    if (ref > lo && ref < hi) gradient.addColorStop((ref - from) / (to - from), colorAt(scene, ref, alpha))
  })
  return gradient
}

function theme(scene: SyntenyScene) {
  return scene.isDarkMode
    ? { background: '#1a1a1a', text: '#e0e0e0', muted: '#9a9a9a', line: '#6b7280', grid: '#333', hatch: 'rgba(0,0,0,0.6)', hover: '#ffd54f', headerRule: '#444', highlight: 'rgba(255,213,79,0.5)', highlightBand: 'rgba(255,213,79,0.12)', found: 'rgba(255,213,79,0.1)', foundCurrent: 'rgba(255,213,79,0.22)' }
    : { background: '#ffffff', text: '#222', muted: '#666', line: '#9ca3af', grid: '#e5e7eb', hatch: 'rgba(255,255,255,0.75)', hover: '#b45309', headerRule: '#ddd', highlight: 'rgba(245,158,11,0.55)', highlightBand: 'rgba(245,158,11,0.12)', found: 'rgba(245,158,11,0.1)', foundCurrent: 'rgba(245,158,11,0.25)' }
}

// The view's background and text colors, for an exported figure's legends.
export function syntenyFigureTheme(scene: SyntenyScene): FigureTheme {
  const { background, text, muted } = theme(scene)
  return { background, text, muted }
}

function drawBlock(
  ctx: CanvasRenderingContext2D,
  scene: SyntenyScene,
  viewport: SyntenyViewport,
  row: SyntenyRow,
  block: RowBlock,
  lineY: number,
) {
  const [start, end] = blockRowSpan(scene.blocks, row, block)
  const x1 = toX(viewport, row.shift + start)
  const x2 = toX(viewport, row.shift + end)
  if (x2 < LABEL_WIDTH || x1 > viewport.width) return
  const top = block.inverted ? lineY : lineY - BAND
  ctx.fillStyle = block.inverted
    ? referenceGradient(ctx, scene, x1, x2, block.refEnd, block.refStart)
    : referenceGradient(ctx, scene, x1, x2, block.refStart, block.refEnd)
  ctx.fillRect(x1, top, Math.max(1, x2 - x1), BAND)
  if (block.inverted) {
    // Hatched as well as below the line, so inversions don't rely on color.
    ctx.save()
    ctx.beginPath()
    ctx.rect(x1, top, x2 - x1, BAND)
    ctx.clip()
    ctx.strokeStyle = theme(scene).hatch
    ctx.lineWidth = 1
    ctx.beginPath()
    for (let hx = x1 - BAND; hx < x2; hx += 5) {
      ctx.moveTo(hx, top + BAND)
      ctx.lineTo(hx + BAND, top)
    }
    ctx.stroke()
    ctx.restore()
  }
}

// The row's walks as grey lines (sequence not on the reference has no block
// over it), with "//" between walks, then its blocks.
function drawRow(
  ctx: CanvasRenderingContext2D,
  scene: SyntenyScene,
  viewport: SyntenyViewport,
  row: SyntenyRow,
  lineY: number,
) {
  const colors = theme(scene)
  ctx.strokeStyle = colors.line
  ctx.lineWidth = 1.5
  ctx.beginPath()
  row.walkStarts.forEach((start, w) => {
    ctx.moveTo(toX(viewport, row.shift + start), lineY)
    ctx.lineTo(toX(viewport, row.shift + row.walkEnds[w]!), lineY)
  })
  ctx.stroke()
  ctx.fillStyle = colors.muted
  ctx.font = '11px system-ui, sans-serif'
  ctx.textAlign = 'center'
  for (let w = 1; w < row.walkStarts.length; w++) {
    const x = toX(viewport, row.shift + (row.walkEnds[w - 1]! + row.walkStarts[w]!) / 2)
    ctx.fillText('//', x, lineY + 4)
  }
  ctx.textAlign = 'left'
  for (const block of row.blocks) drawBlock(ctx, scene, viewport, row, block, lineY)
}

// Where the reference starts and ends on screen.
function referenceSpanX(scene: SyntenyScene, viewport: SyntenyViewport): [number, number] {
  const { referenceStart, referenceLength } = scene.blocks
  return [toX(viewport, referenceStart), toX(viewport, referenceStart + referenceLength)]
}

// The reference spans to highlight: the open gene's ticked parts, and a
// hovered gene's span or that of a hovered block on a haplotype row.
function highlightSpans(scene: SyntenyScene, viewport: SyntenyViewport): [number, number][] {
  const spans = [...(scene.picked ?? [])]
  const hover = viewport.hover
  if (hover?.kind === 'gene') spans.push([hover.gene.start, hover.gene.end])
  if (hover?.kind === 'block' && hover.row > 0) {
    const block = scene.rows[hover.row]!.blocks[hover.block]!
    spans.push([block.refStart, block.refEnd])
  }
  return spans
}

// Marks the part of each of a row's blocks that follows the reference span.
function drawHighlight(
  ctx: CanvasRenderingContext2D,
  scene: SyntenyScene,
  viewport: SyntenyViewport,
  row: SyntenyRow,
  lineY: number,
  span: [number, number],
) {
  const colors = theme(scene)
  for (const block of row.blocks) {
    const lo = Math.max(span[0], block.refStart)
    const hi = Math.min(span[1], block.refEnd)
    if (hi <= lo) continue
    const xa = toX(viewport, blockX(scene.blocks, row, block, lo))
    const xb = toX(viewport, blockX(scene.blocks, row, block, hi))
    const top = (block.inverted ? lineY : lineY - BAND) - 2
    const x = Math.min(xa, xb)
    const width = Math.max(2, Math.abs(xb - xa))
    ctx.fillStyle = colors.highlight
    ctx.fillRect(x, top, width, BAND + 4)
    ctx.strokeStyle = colors.hover
    ctx.lineWidth = 1.5
    ctx.strokeRect(x, top, width, BAND + 4)
  }
}

// A band behind row r from x1 to x2 if it has a haplotype found by name,
// stronger (and outlined, if `outline`) for the one the search is on.
// A picked (or hovered) block or stretch outside blocks, outlined: a block on
// its side of the line, a stretch around the line, a whole walk around all
// of it.
function drawStretch(
  ctx: CanvasRenderingContext2D,
  viewport: SyntenyViewport,
  row: SyntenyRow,
  lineY: number,
  stretch: PickedStretch,
  color: string,
  layer = 0,
) {
  const offset = row.shift + row.walkStarts[stretch.walk]!
  const x1 = toX(viewport, offset + stretch.from)
  const x2 = toX(viewport, offset + stretch.to)
  const top = stretch.whole
    ? lineY - BAND
    : stretch.inverted === null
      ? lineY - 4
      : stretch.inverted
        ? lineY
        : lineY - BAND
  const height = stretch.whole ? 2 * BAND : stretch.inverted === null ? 8 : BAND
  const pad = 1 + 3 * layer
  ctx.strokeStyle = color
  ctx.lineWidth = 2.5
  ctx.strokeRect(x1 - pad, top - pad, Math.max(2, x2 - x1) + 2 * pad, height + 2 * pad)
}

function drawFoundBand(
  ctx: CanvasRenderingContext2D,
  scene: SyntenyScene,
  r: number,
  lineY: number,
  x1: number,
  x2: number,
  outline = false,
) {
  const found = scene.found
  if (!found?.rows.has(r)) return
  const colors = theme(scene)
  const top = lineY - BAND - 4
  const height = 2 * BAND + 8
  if (outline) {
    if (found.current !== r) return
    ctx.strokeStyle = colors.hover
    ctx.lineWidth = 1.5
    ctx.strokeRect(x1 + 0.75, top, x2 - x1 - 1.5, height)
    return
  }
  ctx.fillStyle = found.current === r ? colors.foundCurrent : colors.found
  ctx.fillRect(x1, top, x2 - x1, height)
}

function drawRibbons(
  ctx: CanvasRenderingContext2D,
  scene: SyntenyScene,
  viewport: SyntenyViewport,
  upper: SyntenyRow,
  upperY: number,
  lower: SyntenyRow,
  lowerY: number,
) {
  // Stronger on the dark canvas, where light colors blended thin look muddy.
  const alpha = scene.isDarkMode ? 0.55 : 0.42
  const outline = scene.isDarkMode ? 0.7 : 0.8
  for (const shape of ribbonShapes(scene.blocks, upper, lower, scene.minOverlap)) {
    const ay = upperY + BAND
    const by = lowerY - BAND
    const middle = (ay + by) / 2
    const a1 = toX(viewport, shape.xa1)
    const a2 = toX(viewport, shape.xa2)
    const b1 = toX(viewport, shape.xb1)
    const b2 = toX(viewport, shape.xb2)
    if (Math.max(a1, a2, b1, b2) < LABEL_WIDTH || Math.min(a1, a2, b1, b2) > viewport.width) continue
    // Corners in reference order on both rows, so the ribbon twists where
    // one row runs the stretch backwards (the curve shape is clustermap.js's).
    ctx.beginPath()
    ctx.moveTo(a1, ay)
    ctx.bezierCurveTo(a1, middle, b1, middle, b1, by)
    ctx.lineTo(b2, by)
    ctx.bezierCurveTo(b2, middle, a2, middle, a2, ay)
    ctx.closePath()
    ctx.fillStyle = referenceGradient(ctx, scene, a1, a2, shape.refStart, shape.refEnd, alpha)
    ctx.fill()
    ctx.strokeStyle = colorAt(scene, (shape.refStart + shape.refEnd) / 2, outline)
    ctx.lineWidth = 0.6
    ctx.stroke()
  }
}

function niceStep(rough: number): number {
  const power = 10 ** Math.floor(Math.log10(rough))
  return [1, 2, 5, 10].map(m => m * power).find(step => step >= rough) ?? 10 * power
}

export function formatPosition(bp: number, step = 1): string {
  if (step >= 1e6 || bp >= 1e7) {
    const digits = step >= 1e6 ? 0 : step >= 1e5 ? 1 : step >= 1e4 ? 2 : 3
    return `${(bp / 1e6).toFixed(digits)} Mb`
  }
  if (step >= 1e3) return `${(bp / 1e3).toFixed(step >= 1e4 ? 0 : 1)} kb`
  return `${Math.round(bp).toLocaleString()} bp`
}

function drawAxis(ctx: CanvasRenderingContext2D, scene: SyntenyScene, viewport: SyntenyViewport) {
  const colors = theme(scene)
  const step = niceStep(viewport.bpPerPx * 110)
  const first = Math.ceil(viewport.xStart / step) * step
  const last = viewport.xStart + (viewport.width - LABEL_WIDTH) * viewport.bpPerPx
  ctx.font = '11px system-ui, sans-serif'
  ctx.textAlign = 'center'
  for (let bp = first; bp <= last; bp += step) {
    const x = toX(viewport, bp)
    const label = formatPosition(bp, step)
    const half = ctx.measureText(label).width / 2
    // Labels that would be cut by the label column or the edge are left out.
    if (x - half < LABEL_WIDTH || x + half > viewport.width) continue
    ctx.fillStyle = colors.muted
    ctx.fillText(label, x, 12)
    ctx.fillStyle = colors.grid
    ctx.fillRect(x, 16, 1, 6)
  }
  ctx.textAlign = 'left'
}

function drawGenes(
  ctx: CanvasRenderingContext2D,
  scene: SyntenyScene,
  viewport: SyntenyViewport,
  genesTop: number,
) {
  const lanes = scene.geneLanes
  if (!lanes) return
  const colors = theme(scene)
  // Genes running past the reference's ends are cut off there.
  const [spanLeft, spanRight] = referenceSpanX(scene, viewport)
  ctx.save()
  ctx.beginPath()
  ctx.rect(spanLeft, 0, spanRight - spanLeft, viewport.height)
  ctx.clip()
  lanes.lanes.forEach((lane, l) => {
    const laneTop = genesTop + l * GENE_LANE_HEIGHT
    const glyphTop = laneTop + GENE_LABEL_HEIGHT
    const middle = glyphTop + GENE_GLYPH_HEIGHT / 2
    for (const gene of lane) {
      const left = toX(viewport, gene.start)
      const right = toX(viewport, gene.end)
      if (right < LABEL_WIDTH || left > viewport.width) continue
      const width = Math.max(1, right - left)
      const hovered =
        (viewport.hover?.kind === 'gene' && viewport.hover.gene === gene) || scene.selectedGenes?.has(gene)
      const color = hovered ? '#f0a500' : gene.strand === '-' ? GENE_MINUS_COLOR : GENE_PLUS_COLOR
      ctx.fillStyle = color
      if (gene.exons && width >= 6) {
        // Genome-browser style, as in the graph view's gene track: a thin
        // intron line with strand chevrons, exons on top (coding parts full
        // height, UTRs half).
        ctx.fillRect(left, middle - 0.5, width, 1)
        if (gene.strand) {
          const direction = gene.strand === '+' ? 1 : -1
          ctx.strokeStyle = color
          ctx.lineWidth = 1
          ctx.beginPath()
          for (let x = left + GENE_CHEVRON_SPACING / 2; x < right; x += GENE_CHEVRON_SPACING) {
            ctx.moveTo(x - 3 * direction, middle - 3)
            ctx.lineTo(x, middle)
            ctx.lineTo(x - 3 * direction, middle + 3)
          }
          ctx.stroke()
        }
        const thickStart = gene.thickStart ?? gene.start
        const thickEnd = gene.thickEnd ?? gene.end
        const exonRect = (start: number, end: number, height: number) => {
          if (end <= start) return
          const x1 = toX(viewport, start)
          ctx.rect(x1, middle - height / 2, Math.max(1, toX(viewport, end) - x1), height)
        }
        ctx.beginPath()
        for (const exon of gene.exons) {
          exonRect(exon.start, Math.min(exon.end, thickStart), GENE_GLYPH_HEIGHT / 2)
          exonRect(Math.max(exon.start, thickStart), Math.min(exon.end, thickEnd), GENE_GLYPH_HEIGHT)
          exonRect(Math.max(exon.start, thickEnd), exon.end, GENE_GLYPH_HEIGHT / 2)
        }
        ctx.fill()
      } else {
        ctx.fillRect(left, glyphTop, width, GENE_GLYPH_HEIGHT)
      }
      ctx.fillStyle = hovered ? color : colors.text
      ctx.font = '10px system-ui, sans-serif'
      const name = gene.name
      const shownLeft = Math.max(left, spanLeft)
      if (ctx.measureText(name).width <= Math.max(Math.min(right, spanRight) - shownLeft, 60)) {
        ctx.fillText(name, Math.max(shownLeft, LABEL_WIDTH + 2), laneTop + 9)
      }
    }
  })
  ctx.restore()
  if (lanes.hidden > 0) {
    ctx.fillStyle = colors.muted
    ctx.font = '10px system-ui, sans-serif'
    ctx.textAlign = 'right'
    ctx.fillText(`+${lanes.hidden} more genes (zoom in)`, viewport.width - RIGHT_MARGIN, genesTop + 9)
    ctx.textAlign = 'left'
  }
}

function drawLabel(
  ctx: CanvasRenderingContext2D,
  scene: SyntenyScene,
  text: string,
  y: number,
  bold: boolean,
  hovered: boolean,
) {
  const colors = theme(scene)
  ctx.font = `${bold ? '600 ' : ''}11px system-ui, sans-serif`
  ctx.fillStyle = hovered ? colors.hover : colors.text
  let label = text
  while (label.length > 1 && ctx.measureText(label).width > LABEL_WIDTH - 16) {
    label = label.slice(0, -2) + '…'
  }
  ctx.fillText(label, 8, y + 4)
}

export function drawSynteny(
  ctx: CanvasRenderingContext2D,
  scene: SyntenyScene,
  viewport: SyntenyViewport,
) {
  const colors = theme(scene)
  const { genesTop, referenceLine, bottom } = headerLayout(scene)
  ctx.fillStyle = colors.background
  ctx.fillRect(0, 0, viewport.width, viewport.height)

  // The structure rows, clipped below the header; only those in view.
  ctx.save()
  ctx.beginPath()
  ctx.rect(0, bottom, viewport.width, viewport.height - bottom)
  ctx.clip()
  const first = Math.max(1, Math.floor((viewport.scrollTop - RIBBON_SPACE) / ROW_PITCH))
  const last = Math.min(
    scene.rows.length - 1,
    Math.ceil((viewport.scrollTop + viewport.height - bottom) / ROW_PITCH) + 1,
  )
  ctx.save()
  ctx.beginPath()
  ctx.rect(LABEL_WIDTH, bottom, viewport.width - LABEL_WIDTH, viewport.height - bottom)
  ctx.clip()
  for (let r = first; r <= last; r++) {
    drawFoundBand(ctx, scene, r, rowLineY(scene, viewport, r), LABEL_WIDTH, viewport.width)
  }
  for (let r = first; r <= last; r++) {
    const upperY = r === 1 ? referenceLine : rowLineY(scene, viewport, r - 1)
    drawRibbons(ctx, scene, viewport, scene.rows[r - 1]!, upperY, scene.rows[r]!, rowLineY(scene, viewport, r))
  }
  for (let r = first; r <= last; r++) {
    drawRow(ctx, scene, viewport, scene.rows[r]!, rowLineY(scene, viewport, r))
  }
  const spans = highlightSpans(scene, viewport)
  for (const span of spans) {
    for (let r = first; r <= last; r++) {
      drawHighlight(ctx, scene, viewport, scene.rows[r]!, rowLineY(scene, viewport, r), span)
    }
  }
  for (let r = first; r <= last; r++) {
    const row = scene.rows[r]!
    // A later pick over an earlier one on this row is outlined around it.
    const drawn: [number, number][] = []
    for (const { color, stretches } of scene.highlights ?? []) {
      for (const stretch of stretches.get(row.haplotype) ?? []) {
        const span: [number, number] = [stretch.walk * 1e12 + stretch.from, stretch.walk * 1e12 + stretch.to]
        const layer = drawn.filter(([from, to]) => from < span[1] && to > span[0]).length
        drawStretch(ctx, viewport, row, rowLineY(scene, viewport, r), stretch, color, layer)
        drawn.push(span)
      }
    }
  }
  ctx.restore()
  ctx.fillStyle = colors.background
  ctx.fillRect(0, bottom, LABEL_WIDTH, viewport.height - bottom)
  for (let r = first; r <= last; r++) {
    const lineY = rowLineY(scene, viewport, r)
    drawFoundBand(ctx, scene, r, lineY, 0, LABEL_WIDTH)
    const hovered = viewport.hover !== null && 'row' in viewport.hover && viewport.hover.row === r
    const current = scene.found?.current === r
    drawLabel(ctx, scene, scene.labels[r]!, lineY, scene.rows[r]!.kind === 'structure' || current, hovered || current)
    drawFoundBand(ctx, scene, r, lineY, 0, viewport.width, true)
  }
  ctx.restore()

  // The header, over anything scrolled under it.
  ctx.fillStyle = colors.background
  ctx.fillRect(0, 0, viewport.width, bottom)
  drawFoundBand(ctx, scene, 0, referenceLine, 0, viewport.width)
  ctx.save()
  ctx.beginPath()
  ctx.rect(LABEL_WIDTH, 0, viewport.width - LABEL_WIDTH, bottom)
  ctx.clip()
  drawAxis(ctx, scene, viewport)
  // A light band over the gene track, so the genes a span overlaps stand
  // out.
  const [spanLeft, spanRight] = referenceSpanX(scene, viewport)
  ctx.fillStyle = colors.highlightBand
  for (const span of spans) {
    const x1 = Math.max(spanLeft, toX(viewport, span[0]))
    const x2 = Math.min(spanRight, toX(viewport, span[1]))
    ctx.fillRect(x1, AXIS_HEIGHT, Math.max(2, x2 - x1), referenceLine - BAND - AXIS_HEIGHT)
  }
  drawGenes(ctx, scene, viewport, genesTop)
  drawRow(ctx, scene, viewport, scene.rows[0]!, referenceLine)
  for (const span of spans) drawHighlight(ctx, scene, viewport, scene.rows[0]!, referenceLine, span)
  ctx.restore()
  if (scene.geneLanes && scene.geneLanes.lanes.length > 0) {
    drawLabel(ctx, scene, 'Genes', genesTop + GENE_LABEL_HEIGHT + GENE_GLYPH_HEIGHT / 2 - 4, false, false)
  }
  drawLabel(ctx, scene, scene.labels[0]!, referenceLine, true, scene.found?.current === 0)
  drawFoundBand(ctx, scene, 0, referenceLine, 0, viewport.width, true)
  ctx.fillStyle = colors.headerRule
  ctx.fillRect(0, bottom + 2, viewport.width, 1)

  // The hovered block or stretch outside blocks, outlined.
  const hover = viewport.hover
  if (hover?.kind === 'row' && hover.row > 0) {
    const y = rowLineY(scene, viewport, hover.row)
    if (y > bottom) {
      const row = scene.rows[hover.row]!
      const offset = row.walkStarts[hover.walk]!
      const stretch = { walk: hover.walk, from: hover.from - offset, to: hover.to - offset, inverted: null }
      drawStretch(ctx, viewport, row, y, stretch, colors.hover)
    }
  }
  if (hover?.kind === 'block') {
    const row = scene.rows[hover.row]!
    const block = row.blocks[hover.block]!
    const y = hover.row === 0 ? referenceLine : rowLineY(scene, viewport, hover.row)
    if (hover.row === 0 || y > bottom) {
      const [start, end] = blockRowSpan(scene.blocks, row, block)
      const x1 = toX(viewport, row.shift + start)
      ctx.strokeStyle = colors.hover
      ctx.lineWidth = 2
      ctx.strokeRect(x1, block.inverted ? y : y - BAND, toX(viewport, row.shift + end) - x1, BAND)
    }
  }
}

// Outside a row's blocks: the stretch of a walk between the blocks either
// side (or the walk's ends), or the break between two walks.
function walkHit(
  row: SyntenyRow,
  r: number,
  position: number,
  spans: [number, number][],
): SyntenyHit | null {
  const walk = row.walkStarts.findIndex(
    (start, w) => position >= start && position <= row.walkEnds[w]!,
  )
  if (walk < 0) {
    const next = row.walkStarts.findIndex(start => start > position)
    return next > 0 ? { kind: 'break', row: r, walk: next } : null
  }
  let from = row.walkStarts[walk]!
  let to = row.walkEnds[walk]!
  for (const [start, end] of spans) {
    if (end <= position) from = Math.max(from, end)
    if (start >= position) to = Math.min(to, start)
  }
  return { kind: 'row', row: r, walk, from, to }
}

export function hitTest(
  scene: SyntenyScene,
  viewport: SyntenyViewport,
  x: number,
  y: number,
): SyntenyHit | null {
  const { genesTop, referenceLine, bottom } = headerLayout(scene)
  const bp = viewport.xStart + (x - LABEL_WIDTH) * viewport.bpPerPx
  const blockAt = (r: number, lineY: number): SyntenyHit | null => {
    if (Math.abs(y - lineY) > BAND + 2) return null
    const row = scene.rows[r]!
    const position = bp - row.shift
    const spans = row.blocks.map(block => blockRowSpan(scene.blocks, row, block))
    const inSpan = (i: number) => position >= spans[i]![0] && position <= spans[i]![1]
    // The block on the pointer's side of the line, else one on the other
    // side (just above an inverted block is still that block).
    let index = row.blocks.findIndex(
      (block, i) => inSpan(i) && (block.inverted ? y >= lineY - 1 : y <= lineY + 1),
    )
    if (index < 0) index = spans.findIndex((_, i) => inSpan(i))
    if (index >= 0) return { kind: 'block', row: r, block: index }
    return walkHit(row, r, position, spans)
  }
  if (y < bottom) {
    if (x < LABEL_WIDTH) return null
    const { referenceStart, referenceLength } = scene.blocks
    const onReference = bp >= referenceStart && bp <= referenceStart + referenceLength
    if (scene.geneLanes && y >= genesTop && onReference) {
      const lane = scene.geneLanes.lanes[Math.floor((y - genesTop) / GENE_LANE_HEIGHT)]
      const tolerance = 3 * viewport.bpPerPx
      const gene = lane?.find(g => bp >= g.start - tolerance && bp <= g.end + tolerance)
      if (gene) return { kind: 'gene', gene }
    }
    return blockAt(0, referenceLine)
  }
  const r = Math.round((y - (bottom + RIBBON_SPACE + BAND - viewport.scrollTop)) / ROW_PITCH) + 1
  if (r < 1 || r >= scene.rows.length) return null
  if (x < LABEL_WIDTH) return { kind: 'label', row: r }
  return blockAt(r, rowLineY(scene, viewport, r))
}
