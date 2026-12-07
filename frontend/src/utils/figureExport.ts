// Exports a view as a figure: the view drawn by its own drawing code into an
// SVG (through svgcanvas, a 2D canvas context that records to SVG) or a PNG
// at PNG_SCALE times its size, with the hover box on screen copied in and
// legends drawn below.

import { Context as SvgContext } from 'svgcanvas'

export type FigureFormat = 'svg' | 'png'

// About 290 dpi at the view's on-screen size.
export const PNG_SCALE = 3

export type FigureLegend =
  | { kind: 'gradient'; title: string; gradient: string; start: string; end: string }
  | { kind: 'keys'; title: string; keys: { color: string; label: string }[]; more?: number }
  | { kind: 'note'; text: string }

export interface FigureTheme {
  background: string
  text: string
  muted: string
}

export interface Figure {
  width: number
  height: number
  theme: FigureTheme
  // Draws the view at its on-screen size; the view sets the transform
  // itself: setTransform(scale, 0, 0, scale, x * scale, y * scale).
  drawView: (ctx: CanvasRenderingContext2D, scale: number, x: number, y: number) => void
  // The view on the page, to place the hover box against.
  view: Element
  hoverBox: Element | null
  legends: FigureLegend[]
}

// What a view offers the app's Export button and shortcut. appLegends (e.g.
// the graph's color scheme) are drawn before the view's own.
export interface FigureHandle {
  exportFigure: (format: FigureFormat, includeHover: boolean, appLegends?: FigureLegend[]) => Promise<void>
}

// "chr1_25050000_25280000.structure" for a view of chr1_25050000_25280000.gfa.
export function figureFileName(graphName: string, view: string): string {
  const base = graphName.replace(/\.gfa(\.gz)?$/i, '').replace(/[^\w.-]+/g, '_')
  return `${base || 'graph'}.${view}`
}

const MARGIN = 12
const LEGEND_GAP = 14

// Text the figure adds (legends, the hover box) is set in fonts that SVG
// editors such as Inkscape have; the page's system-ui is not one of them.
const FIGURE_FONT = 'Helvetica, Arial, sans-serif'

export async function exportFigure(figure: Figure, format: FigureFormat, fileName: string) {
  // The hover box is laid out in the figure's font while it is copied, so
  // its text sits where that font puts it (all before the browser paints
  // again, so the page doesn't change).
  const box = figure.hoverBox instanceof HTMLElement ? figure.hoverBox : null
  const pageFont = box?.style.fontFamily ?? ''
  if (box) box.style.fontFamily = FIGURE_FONT
  let drawn: { canvas: HTMLCanvasElement | null; svg: SvgContext | null }
  try {
    drawn = drawFigure(figure, format)
  } finally {
    if (box) box.style.fontFamily = pageFont
  }
  const { canvas, svg } = drawn
  const blob =
    format === 'svg'
      ? new Blob([compactSvg(svg!.getSerializedSvg())], { type: 'image/svg+xml' })
      : await new Promise<Blob>((resolve, reject) =>
          canvas!.toBlob(b => (b ? resolve(b) : reject(new Error('PNG encoding failed'))), 'image/png'),
        )
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `${fileName}.${format}`
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
}

function drawFigure(
  figure: Figure,
  format: FigureFormat,
): { canvas: HTMLCanvasElement | null; svg: SvgContext | null } {
  const viewRect = figure.view.getBoundingClientRect()
  const boxRect = figure.hoverBox?.getBoundingClientRect() ?? null
  // The figure's bounds: the view, and the hover box where it sticks out.
  let left = 0
  let top = 0
  let right = figure.width
  let bottom = figure.height
  if (boxRect) {
    left = Math.min(left, boxRect.left - viewRect.left)
    top = Math.min(top, boxRect.top - viewRect.top)
    right = Math.max(right, boxRect.right - viewRect.left)
    bottom = Math.max(bottom, boxRect.bottom - viewRect.top)
  }
  const width = Math.ceil(right - left)
  const measure = document.createElement('canvas').getContext('2d')!
  const legendsHeight = drawLegends(measure, figure, 0, 0, width - 2 * MARGIN, true)
  const height = Math.ceil(bottom - top + (legendsHeight > 0 ? LEGEND_GAP + legendsHeight + MARGIN : 0))

  const scale = format === 'png' ? PNG_SCALE : 1
  let canvas: HTMLCanvasElement | null = null
  let svg: SvgContext | null = null
  let ctx: CanvasRenderingContext2D
  if (format === 'png') {
    canvas = document.createElement('canvas')
    canvas.width = width * scale
    canvas.height = height * scale
    ctx = canvas.getContext('2d')!
  } else {
    svg = new SvgContext({ width, height })
    ctx = svg as unknown as CanvasRenderingContext2D
    useSvgColors(ctx)
  }
  ctx.setTransform(scale, 0, 0, scale, 0, 0)
  ctx.fillStyle = figure.theme.background
  ctx.fillRect(0, 0, width, height)

  // The view, clipped to its own rectangle (its drawing can run past it).
  const viewX = -left
  const viewY = -top
  ctx.save()
  ctx.beginPath()
  ctx.rect(viewX, viewY, figure.width, figure.height)
  ctx.clip()
  figure.drawView(ctx, scale, viewX, viewY)
  ctx.restore()
  ctx.setTransform(scale, 0, 0, scale, 0, 0)

  if (figure.hoverBox) {
    drawDomBox(ctx, figure.hoverBox, viewRect.left + left, viewRect.top + top)
  }
  if (legendsHeight > 0) {
    drawLegends(ctx, figure, MARGIN, bottom - top + LEGEND_GAP, width - 2 * MARGIN, false)
  }
  return { canvas, svg }
}

// Editors such as Inkscape read SVG 1.1 colors, not the #rrggbbaa and hsl()
// the drawing code uses (Inkscape drops the first and paints the second
// black). The browser's canvas turns any CSS color into #rrggbb or
// rgba(...), and svgcanvas writes rgba(...) as rgb(...) plus an opacity.
function useSvgColors(ctx: CanvasRenderingContext2D) {
  const parser = document.createElement('canvas').getContext('2d')!
  const toSvgColor = (value: unknown) => {
    if (typeof value !== 'string') return value
    parser.fillStyle = '#000000'
    parser.fillStyle = value
    return parser.fillStyle
  }
  for (const key of ['fillStyle', 'strokeStyle'] as const) {
    let current = toSvgColor(ctx[key])
    Object.defineProperty(ctx, key, {
      configurable: true,
      get: () => current,
      set: value => {
        current = toSvgColor(value)
      },
    })
  }
}

// svgcanvas writes every coordinate with full precision and some attributes
// that change nothing; a graph can have 100,000+ elements, so: coordinates
// to 0.01 px, no-op attributes and empty paths dropped. Text is untouched
// (only attribute values are rounded). The views' system-ui text is set in
// the figure's font.
export function compactSvg(svg: string): string {
  return svg
    .replace(/font-family="[^"]*system-ui[^"]*"/g, `font-family="${FIGURE_FONT}"`)
    .replace(/<path fill="none" stroke="none"\/>/g, '')
    .replace(/ paint-order="fill stroke markers"| stroke-dasharray=""| text-decoration="undefined"/g, '')
    .replace(/="([^"]*)"/g, (_, value: string) =>
      `="${value.replace(/-?\d+\.\d{3,}/g, n => String(Math.round(Number(n) * 100) / 100))}"`,
    )
}

// The colors of a gradient from rampGradient (evenly spaced).
function gradientColors(css: string): string[] {
  return css.match(/rgba?\([^)]*\)|#[0-9a-fA-F]{3,8}\b/g) ?? []
}

function fillGradient(ctx: CanvasRenderingContext2D, css: string, x: number, y: number, w: number, h: number) {
  const colors = gradientColors(css)
  if (colors.length === 0) return
  const gradient = ctx.createLinearGradient(x, 0, x + w, 0)
  colors.forEach((color, i) => gradient.addColorStop(colors.length > 1 ? i / (colors.length - 1) : 0, color))
  ctx.fillStyle = gradient
  ctx.fillRect(x, y, w, h)
}

const TITLE_FONT = `600 12px ${FIGURE_FONT}`
const LABEL_FONT = `11px ${FIGURE_FONT}`
const GRADIENT_WIDTH = 200
const LINE = 16

// Lays out (and unless dryRun, draws) the legends from (x, y), each a row
// with its title on the left; returns their height.
function drawLegends(
  ctx: CanvasRenderingContext2D,
  figure: Figure,
  x: number,
  y: number,
  width: number,
  dryRun: boolean,
): number {
  const { theme, legends } = figure
  ctx.textBaseline = 'middle'
  ctx.font = TITLE_FONT
  const titleWidth = Math.max(0, ...legends.map(l => (l.kind === 'note' ? 0 : ctx.measureText(l.title).width))) + 12
  let cursor = y
  for (const legend of legends) {
    if (legend.kind === 'note') {
      ctx.font = LABEL_FONT
      for (const line of wrap(ctx, legend.text, width)) {
        if (!dryRun) {
          ctx.fillStyle = theme.muted
          ctx.fillText(line, x, cursor + LINE / 2)
        }
        cursor += LINE
      }
      cursor += 4
      continue
    }
    if (!dryRun) {
      ctx.font = TITLE_FONT
      ctx.fillStyle = theme.text
      ctx.fillText(legend.title, x, cursor + LINE / 2)
    }
    const left = x + titleWidth
    if (legend.kind === 'gradient') {
      if (!dryRun) {
        fillGradient(ctx, legend.gradient, left, cursor + 3, GRADIENT_WIDTH, 10)
        ctx.font = LABEL_FONT
        ctx.fillStyle = theme.muted
        ctx.fillText(legend.start, left, cursor + LINE + 6)
        ctx.textAlign = 'right'
        ctx.fillText(legend.end, left + GRADIENT_WIDTH, cursor + LINE + 6)
        ctx.textAlign = 'left'
      }
      cursor += 2 * LINE + 6
      continue
    }
    // Keys: a dot and a label each, wrapped across the width.
    ctx.font = LABEL_FONT
    let kx = left
    const labels = legend.keys.map(key => key.label)
    if (legend.more) labels.push(`and ${legend.more.toLocaleString()} more`)
    labels.forEach((label, i) => {
      const itemWidth = 14 + ctx.measureText(label).width + 14
      if (kx > left && kx + itemWidth > x + width) {
        kx = left
        cursor += LINE
      }
      if (!dryRun) {
        const key = legend.keys[i]
        if (key) {
          // A rounded square rather than arc(): svgcanvas draws a full
          // circle as an empty path.
          ctx.fillStyle = key.color
          ctx.beginPath()
          ctx.roundRect(kx, cursor + LINE / 2 - 5, 10, 10, 5)
          ctx.fill()
        }
        ctx.fillStyle = key ? theme.text : theme.muted
        ctx.fillText(label, key ? kx + 14 : kx, cursor + LINE / 2)
      }
      kx += itemWidth
    })
    cursor += LINE + 6
  }
  return cursor - y
}

function wrap(ctx: CanvasRenderingContext2D, text: string, width: number): string[] {
  const lines: string[] = []
  let line = ''
  for (const word of text.split(/\s+/)) {
    const next = line ? `${line} ${word}` : word
    if (line && ctx.measureText(next).width > width) {
      lines.push(line)
      line = word
    } else {
      line = next
    }
  }
  if (line) lines.push(line)
  return lines
}

interface Side {
  width: number
  color: string
}

function isVisibleColor(color: string): boolean {
  return color !== '' && color !== 'transparent' && !/rgba\([^)]*,\s*0\)$/.test(color)
}

// Copies a box on the page (a hover tooltip) into the figure as it looks:
// backgrounds, borders, rounded corners, gradients, and the text where the
// browser laid it out. (originX, originY) is the page point that is the
// figure's (0, 0).
export function drawDomBox(ctx: CanvasRenderingContext2D, element: Element, originX: number, originY: number) {
  const range = document.createRange()
  const visit = (node: Node, opacity: number) => {
    if (node.nodeType === Node.TEXT_NODE) {
      drawText(ctx, range, node as Text, opacity, originX, originY)
      return
    }
    if (!(node instanceof Element)) return
    const style = getComputedStyle(node)
    if (style.display === 'none' || style.visibility === 'hidden') return
    const alpha = opacity * Number(style.opacity || 1)
    const rect = node.getBoundingClientRect()
    const x = rect.left - originX
    const y = rect.top - originY
    const radius = Math.min(parseFloat(style.borderTopLeftRadius) || 0, rect.width / 2, rect.height / 2)
    ctx.globalAlpha = alpha
    if (isVisibleColor(style.backgroundColor)) {
      ctx.fillStyle = style.backgroundColor
      ctx.beginPath()
      ctx.roundRect(x, y, rect.width, rect.height, radius)
      ctx.fill()
    }
    if (style.backgroundImage.includes('gradient')) {
      fillGradient(ctx, style.backgroundImage, x, y, rect.width, rect.height)
    }
    // Borders: one rounded outline when all four sides match, else each
    // side drawn (e.g. a separator's top border only).
    const sides = (['top', 'right', 'bottom', 'left'] as const).map(side => {
      const width = parseFloat(style.getPropertyValue(`border-${side}-width`)) || 0
      const color = style.getPropertyValue(`border-${side}-color`)
      const shown = width > 0 && style.getPropertyValue(`border-${side}-style`) !== 'none' && isVisibleColor(color)
      return { width: shown ? width : 0, color }
    })
    const [topSide, rightSide, bottomSide, leftSide] = sides as [Side, Side, Side, Side]
    if (sides.every(side => side.width === topSide.width && side.color === topSide.color)) {
      if (topSide.width > 0) {
        const border = topSide.width
        ctx.strokeStyle = topSide.color
        ctx.lineWidth = border
        ctx.beginPath()
        ctx.roundRect(x + border / 2, y + border / 2, rect.width - border, rect.height - border, radius)
        ctx.stroke()
      }
    } else {
      const strip = (side: Side, sx: number, sy: number, sw: number, sh: number) => {
        if (side.width === 0) return
        ctx.fillStyle = side.color
        ctx.fillRect(sx, sy, sw, sh)
      }
      strip(topSide, x, y, rect.width, topSide.width)
      strip(rightSide, x + rect.width - rightSide.width, y, rightSide.width, rect.height)
      strip(bottomSide, x, y + rect.height - bottomSide.width, rect.width, bottomSide.width)
      strip(leftSide, x, y, leftSide.width, rect.height)
    }
    ctx.globalAlpha = 1
    node.childNodes.forEach(child => visit(child, alpha))
  }
  visit(element, 1)
}

// A text node, line by line where the browser broke it.
function drawText(
  ctx: CanvasRenderingContext2D,
  range: Range,
  node: Text,
  opacity: number,
  originX: number,
  originY: number,
) {
  const parent = node.parentElement
  if (!parent) return
  const style = getComputedStyle(parent)
  ctx.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
  ctx.fillStyle = style.color
  ctx.globalAlpha = opacity
  ctx.textBaseline = 'middle'
  const text = node.data
  let line: string[] = []
  let lineX = 0
  let lineTop = NaN
  let lineMiddle = 0
  const flush = () => {
    if (line.length > 0) ctx.fillText(line.join(' '), lineX - originX, lineMiddle - originY)
    line = []
  }
  const place = (piece: string, rect: DOMRect) => {
    if (Number.isNaN(lineTop) || Math.abs(rect.top - lineTop) > 2) {
      flush()
      lineX = rect.left
      lineTop = rect.top
      lineMiddle = rect.top + rect.height / 2
    }
    line.push(piece)
  }
  for (const match of text.matchAll(/\S+/g)) {
    const start = match.index!
    const word = match[0]
    range.setStart(node, start)
    range.setEnd(node, start + word.length)
    const rects = range.getClientRects()
    if (rects.length === 0) continue
    if (rects.length === 1) {
      place(word, rects[0]!)
      continue
    }
    // A word the browser broke across lines (e.g. after a hyphen): its
    // pieces, each on its line.
    let pieceStart = 0
    let pieceRect: DOMRect | null = null
    for (let i = 0; i < word.length; i++) {
      range.setStart(node, start + i)
      range.setEnd(node, start + i + 1)
      const rect = range.getClientRects()[0]
      if (!rect) continue
      if (!pieceRect) {
        pieceRect = rect
      } else if (Math.abs(rect.top - pieceRect.top) > 2) {
        place(word.slice(pieceStart, i), pieceRect)
        pieceStart = i
        pieceRect = rect
      }
    }
    if (pieceRect) place(word.slice(pieceStart), pieceRect)
  }
  flush()
  ctx.globalAlpha = 1
}
