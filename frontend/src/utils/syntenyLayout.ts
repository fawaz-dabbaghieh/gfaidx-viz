// Geometry of the Structure view: its rows (the reference, then one per
// structure, an expanded structure followed by its haplotypes), where each
// row's walks and blocks sit along a shared x axis, ribbons between
// neighbouring rows, and the gene track's lanes. Drawing is in syntenyDraw;
// x positions here are in bp, on the reference's coordinate axis.

import type { GeneRecord } from './geneTrackBed'
import {
  type RowBlock,
  type SyntenyBlocks,
  type SyntenyStructure,
  haplotypeRow,
  referenceRow,
  ribbons,
} from './syntenyBlocks'
import type { WalkIndex } from './walkIndex'

// Between a haplotype's walks, laid end to end along its row.
export const WALK_GAP_BP = 3000

export interface SyntenyRow {
  kind: 'reference' | 'structure' | 'haplotype'
  // The row's haplotype (a structure's representative); -1 for the reference.
  haplotype: number
  // Its structure (index into the ordered structures); -1 for the reference.
  structure: number
  // Haplotypes the row stands for.
  count: number
  blocks: RowBlock[]
  // Where each of the haplotype's walks starts and ends along the row, in bp
  // from the row's start (index = the walk's place in haplotype.walks).
  walkStarts: number[]
  walkEnds: number[]
  // Row bp plus shift = x: chosen so the row's first same-orientation block
  // lies under the reference position it matches, or, for a row mostly
  // inverted, so the row is centred on its blocks' reference positions.
  shift: number
  length: number
}

// A block's start and end along its row.
export function blockRowSpan(
  blocks: SyntenyBlocks,
  row: SyntenyRow,
  block: RowBlock,
): [number, number] {
  if (block.index < 0) return [0, row.length]
  const walkStart = row.walkStarts[blocks.walk[block.index]!]!
  return [walkStart + blocks.hapStart[block.index]!, walkStart + blocks.hapEnd[block.index]!]
}

// The x of a reference position inside a block of a row (blocks are read as
// linear between their ends; an inverted block runs backwards).
export function blockX(
  blocks: SyntenyBlocks,
  row: SyntenyRow,
  block: RowBlock,
  refPosition: number,
): number {
  const [start, end] = blockRowSpan(blocks, row, block)
  const fraction = (refPosition - block.refStart) / Math.max(1, block.refEnd - block.refStart)
  return row.shift + (block.inverted ? end - fraction * (end - start) : start + fraction * (end - start))
}

function haplotypeRowGeometry(
  blocks: SyntenyBlocks,
  walkIndex: WalkIndex,
  haplotype: number,
  kind: 'structure' | 'haplotype',
  structure: number,
  count: number,
): SyntenyRow {
  const walks = walkIndex.haplotypes[haplotype]!.walks
  const walkStarts: number[] = []
  const walkEnds: number[] = []
  let position = 0
  for (const walk of walks) {
    walkStarts.push(position)
    walkEnds.push(position + walk.seqLen)
    position += walk.seqLen + WALK_GAP_BP
  }
  const row: SyntenyRow = {
    kind,
    haplotype,
    structure,
    count,
    blocks: haplotypeRow(blocks, haplotype),
    walkStarts,
    walkEnds,
    shift: blocks.referenceStart,
    length: Math.max(0, position - WALK_GAP_BP),
  }
  row.shift = rowShift(blocks, row)
  return row
}

// A row mostly in the reference's orientation starts its first such block at
// the reference position it matches. One mostly inverted (read the other
// way, or all within an inversion) runs backwards along the reference, so no
// block can anchor it: its first block matches the reference's end, and the
// rest would trail off to the right. It is centred on its blocks instead
// (bp-weighted), under the reference, with its ribbons crossing.
function rowShift(blocks: SyntenyBlocks, row: SyntenyRow): number {
  let forwardBp = 0
  let invertedBp = 0
  for (const block of row.blocks) {
    if (block.inverted) invertedBp += block.refEnd - block.refStart
    else forwardBp += block.refEnd - block.refStart
  }
  if (invertedBp <= forwardBp) {
    const anchor = row.blocks.find(block => !block.inverted)
    return anchor ? anchor.refStart - blockRowSpan(blocks, row, anchor)[0] : row.shift
  }
  let offsetSum = 0
  for (const block of row.blocks) {
    const [start, end] = blockRowSpan(blocks, row, block)
    offsetSum += (block.refEnd - block.refStart) * ((block.refStart + block.refEnd - start - end) / 2)
  }
  return offsetSum / (forwardBp + invertedBp)
}

// The reference, then the structures in order, each expanded one followed by
// its other haplotypes, and a collapsed one by the `shown` haplotypes in it
// (the one a search is on, and those kept from earlier searches).
export function syntenyRows(
  blocks: SyntenyBlocks,
  walkIndex: WalkIndex,
  structures: SyntenyStructure[],
  expanded: ReadonlySet<number>,
  shown: readonly HaplotypeMatch[] = [],
): SyntenyRow[] {
  const rows: SyntenyRow[] = [
    {
      kind: 'reference',
      haplotype: -1,
      structure: -1,
      count: 1,
      blocks: referenceRow(blocks),
      walkStarts: [0],
      walkEnds: [blocks.referenceLength],
      shift: blocks.referenceStart,
      length: blocks.referenceLength,
    },
  ]
  structures.forEach((structure, s) => {
    const [first, ...rest] = structure.haplotypes
    rows.push(
      haplotypeRowGeometry(blocks, walkIndex, first!, 'structure', s, structure.haplotypes.length),
    )
    if (expanded.has(s)) {
      for (const haplotype of rest) {
        rows.push(haplotypeRowGeometry(blocks, walkIndex, haplotype, 'haplotype', s, 1))
      }
    } else {
      const listed = new Set([first])
      for (const { haplotype, structure: of } of shown) {
        if (of !== s || listed.has(haplotype)) continue
        listed.add(haplotype)
        rows.push(haplotypeRowGeometry(blocks, walkIndex, haplotype, 'haplotype', s, 1))
      }
    }
  })
  return rows
}

// A haplotype found by name: its structure (index into the ordered
// structures; -1 for the reference).
export interface HaplotypeMatch {
  haplotype: number
  structure: number
}

// Haplotypes whose name (e.g. HG00099#2) or one of whose walks' path names
// contains the query, ignoring case, in row order: the reference first, then
// each structure's haplotypes.
export function findHaplotypes(
  walkIndex: WalkIndex,
  referenceHaplotype: number,
  structures: SyntenyStructure[],
  query: string,
): HaplotypeMatch[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return []
  const matches = (h: number) => {
    const haplotype = walkIndex.haplotypes[h]!
    return (
      haplotype.key.toLowerCase().includes(needle) ||
      haplotype.walks.some(walk => walk.pathName.toLowerCase().includes(needle))
    )
  }
  const found: HaplotypeMatch[] = matches(referenceHaplotype)
    ? [{ haplotype: referenceHaplotype, structure: -1 }]
    : []
  structures.forEach((structure, s) => {
    for (const haplotype of structure.haplotypes) {
      if (matches(haplotype)) found.push({ haplotype, structure: s })
    }
  })
  return found
}

// The row a found haplotype is on: its own, or its structure's while the
// structure is collapsed (0 for the reference).
export function matchRow(rows: SyntenyRow[], match: HaplotypeMatch): number {
  if (match.structure < 0) return 0
  const own = rows.findIndex(row => row.kind !== 'reference' && row.haplotype === match.haplotype)
  return own >= 0 ? own : rows.findIndex(row => row.kind === 'structure' && row.structure === match.structure)
}

// The x range every row fits in.
export function rowsExtent(rows: SyntenyRow[]): [number, number] {
  let min = Infinity
  let max = -Infinity
  for (const row of rows) {
    min = Math.min(min, row.shift)
    max = Math.max(max, row.shift + row.length)
  }
  return [min, max]
}

// A ribbon's four corners in x: on the upper row from xa1 to xa2 and on the
// lower from xb1 to xb2, each in reference order (so they cross for a block
// inverted relative to the other).
export interface RibbonShape {
  refStart: number
  refEnd: number
  xa1: number
  xa2: number
  xb1: number
  xb2: number
  upperInverted: boolean
  lowerInverted: boolean
}

export function ribbonShapes(
  blocks: SyntenyBlocks,
  upper: SyntenyRow,
  lower: SyntenyRow,
  minOverlap: number,
): RibbonShape[] {
  return ribbons(upper.blocks, lower.blocks, minOverlap).map(ribbon => {
    const a = upper.blocks[ribbon.a]!
    const b = lower.blocks[ribbon.b]!
    return {
      refStart: ribbon.refStart,
      refEnd: ribbon.refEnd,
      xa1: blockX(blocks, upper, a, ribbon.refStart),
      xa2: blockX(blocks, upper, a, ribbon.refEnd),
      xb1: blockX(blocks, lower, b, ribbon.refStart),
      xb2: blockX(blocks, lower, b, ribbon.refEnd),
      upperInverted: a.inverted,
      lowerInverted: b.inverted,
    }
  })
}

// How many of the haplotypes have blocks following all (at least 90%), part
// or none (under 10%) of a reference span.
export interface SpanCoverage {
  full: number
  partial: number
  none: number
}

export function spanCoverage(
  blocks: SyntenyBlocks,
  haplotypes: Iterable<number>,
  start: number,
  end: number,
): SpanCoverage {
  const coverage: SpanCoverage = { full: 0, partial: 0, none: 0 }
  const length = Math.max(1, end - start)
  const pieces: [number, number][] = []
  for (const haplotype of haplotypes) {
    pieces.length = 0
    for (let i = blocks.haplotypeOffsets[haplotype]!; i < blocks.haplotypeOffsets[haplotype + 1]!; i++) {
      const lo = Math.max(start, blocks.refStart[i]!)
      const hi = Math.min(end, blocks.refEnd[i]!)
      if (hi > lo) pieces.push([lo, hi])
    }
    // Blocks can overlap on the reference (copies), so count their union.
    pieces.sort((a, b) => a[0] - b[0])
    let covered = 0
    let reach = start
    for (const [lo, hi] of pieces) {
      if (hi > reach) {
        covered += hi - Math.max(lo, reach)
        reach = hi
      }
    }
    const fraction = covered / length
    if (fraction >= 0.9) coverage.full++
    else if (fraction >= 0.1) coverage.partial++
    else coverage.none++
  }
  return coverage
}

// Genes in lanes, each gene in the first lane where it doesn't overlap the
// one before (with room for its name); genes that fit in none of maxLanes
// are counted, not placed.
export interface GeneLanes {
  lanes: GeneRecord[][]
  hidden: number
}

export function packGenes(
  genes: GeneRecord[],
  start: number,
  end: number,
  minGapBp: number,
  maxLanes: number,
): GeneLanes {
  const lanes: GeneRecord[][] = []
  const laneEnds: number[] = []
  let hidden = 0
  const shown = genes
    .filter(gene => gene.end > start && gene.start < end)
    .sort((a, b) => a.start - b.start || b.end - a.end)
  for (const gene of shown) {
    const lane = laneEnds.findIndex(laneEnd => gene.start >= laneEnd + minGapBp)
    if (lane >= 0) {
      lanes[lane]!.push(gene)
      laneEnds[lane] = gene.end
    } else if (lanes.length < maxLanes) {
      lanes.push([gene])
      laneEnds.push(gene.end)
    } else {
      hidden++
    }
  }
  return { lanes, hidden }
}

// A block, or a stretch of a walk outside blocks (the gap-th of walk `walk`,
// counting from the walk's start), clicked in a row: in each of `haplotypes`,
// all of a structure's or one listed haplotype. A structure's haplotypes have
// the same blocks in the same walks and order, so the k-th block of one is
// the k-th of all. Or a whole haplotype, kept from Find haplotype.
export type StretchPick = { haplotypes: number[] } & (
  | { kind: 'block'; block: number }
  | { kind: 'gap'; walk: number; gap: number }
  | { kind: 'whole' }
)

// A pick highlighted in the graph, as kept by App: its nodes (segment
// indices), its color (an index into STRETCH_PICK_COLORS) and, for the info
// panel's list and figure legends, what it is and whose.
export interface StructureHighlight {
  id: string
  pick: StretchPick
  color: number
  // Each haplotype's stretches, and their nodes (segment indices), followed
  // in the graph (see followPath).
  stretches: ReadonlyMap<number, PickedStretch[]>
  nodes: ReadonlySet<number>
  title: string
  detail: string
  // For the graph's node hover, e.g. "NA19700#2's structure (×243)".
  follower: string
}

// A haplotype's picked stretch: bp from and to along its walk; whether it is
// an inverted block, or null outside blocks or for a whole walk (`whole`).
export interface PickedStretch {
  walk: number
  from: number
  to: number
  inverted: boolean | null
  whole?: boolean
}

// The pick for a click on a block or a stretch outside blocks of a row; null
// on the reference.
export function stretchPickAt(
  blocks: SyntenyBlocks,
  structures: SyntenyStructure[],
  row: SyntenyRow,
  hit: { kind: 'block'; block: number } | { kind: 'row'; walk: number; from: number },
): StretchPick | null {
  if (row.kind === 'reference') return null
  const haplotypes = row.kind === 'structure' ? structures[row.structure]!.haplotypes : [row.haplotype]
  if (hit.kind === 'block') return { haplotypes, kind: 'block', block: hit.block }
  // Blocks of the walk that end before the stretch starts.
  const from = hit.from - row.walkStarts[hit.walk]!
  let gap = 0
  for (const block of row.blocks) {
    if (blocks.walk[block.index] === hit.walk && blocks.hapEnd[block.index]! <= from + 0.5) gap++
  }
  return { haplotypes, kind: 'gap', walk: hit.walk, gap }
}

export function pickedStretches(
  blocks: SyntenyBlocks,
  walkIndex: WalkIndex,
  pick: StretchPick,
): Map<number, PickedStretch[]> {
  const stretches = new Map<number, PickedStretch[]>()
  for (const h of pick.haplotypes) {
    const first = blocks.haplotypeOffsets[h]!
    const end = blocks.haplotypeOffsets[h + 1]!
    if (pick.kind === 'whole') {
      const walks = walkIndex.haplotypes[h]?.walks ?? []
      stretches.set(
        h,
        walks.map((walk, w) => ({ walk: w, from: 0, to: walk.seqLen, inverted: null, whole: true })),
      )
      continue
    }
    if (pick.kind === 'block') {
      const i = first + pick.block
      if (i >= end) continue
      stretches.set(h, [
        {
          walk: blocks.walk[i]!,
          from: blocks.hapStart[i]!,
          to: blocks.hapEnd[i]!,
          inverted: blocks.inverted[i] === 1,
        },
      ])
      continue
    }
    const walk = walkIndex.haplotypes[h]!.walks[pick.walk]
    if (!walk) continue
    const inWalk: number[] = []
    for (let i = first; i < end; i++) if (blocks.walk[i] === pick.walk) inWalk.push(i)
    if (pick.gap > inWalk.length) continue
    stretches.set(h, [
      {
        walk: pick.walk,
        from: pick.gap === 0 ? 0 : blocks.hapEnd[inWalk[pick.gap - 1]!]!,
        to: pick.gap === inWalk.length ? walk.seqLen : blocks.hapStart[inWalk[pick.gap]!]!,
        inverted: null,
      },
    ])
  }
  return stretches
}

// The nodes (segment indices) the stretches pass.
export function stretchNodes(
  walkIndex: WalkIndex,
  stretches: ReadonlyMap<number, readonly PickedStretch[]>,
): Set<number> {
  const nodes = new Set<number>()
  stretches.forEach((list, h) => {
    for (const stretch of list) {
      const walk = walkIndex.haplotypes[h]!.walks[stretch.walk]!
      let position = 0
      for (let k = 0; k < walk.nodes.length && position < stretch.to; k++) {
        const node = walk.nodes[k]!
        const next = position + walkIndex.nodeLen[node]!
        if (next > stretch.from) nodes.add(node)
        position = next
      }
    }
  })
  return nodes
}
