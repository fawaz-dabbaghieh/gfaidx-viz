// Synteny blocks for the ribbon view: the stretches of each haplotype that
// follow the reference, chained by halSynteny (halsynteny_wasm/, Krasheninnikova
// et al. 2020) from anchors taken from the graph, then grouped into
// structures, ordered, and paired between neighbouring rows.
//
// Anchors, blocks and the reference lookup are typed arrays: a 700 kb region
// with 500 haplotypes has ~400,000 anchors (13 bytes each) and ~2,000 blocks.

import type { HaploWalk, WalkIndex } from './walkIndex'

// halSynteny's minBlockSize and maxAnchorDistance, in bp.
export interface SyntenySettings {
  minBlockSize: number
  maxAnchorDistance: number
}

// halSynteny's own defaults.
export const DEFAULT_SYNTENY_SETTINGS: SyntenySettings = {
  minBlockSize: 5000,
  maxAnchorDistance: 5000,
}

// A walk, by its haplotype and its place in that haplotype's walks.
export interface WalkRef {
  haplotype: number
  walk: number
}

// Gapless matches between the walks (query) and the reference (target),
// grouped by walk: walks[w]'s are [walkOffsets[w], walkOffsets[w + 1]).
// strand 1 means the walk passes them in the opposite orientation; their
// tStart is then on the reference's reverse complement, as halSynteny's
// hal2psl.cpp makes it.
export interface Anchors {
  walks: WalkRef[]
  walkOffsets: Uint32Array
  qStarts: Uint32Array
  tStarts: Uint32Array
  sizes: Uint32Array
  strands: Uint8Array
  qSizes: Uint32Array
  tSize: number
}

// What halSynteny returns: one entry per chain (see halsynteny_wasm/README.md).
export interface ChainedBlocks {
  walk: Uint32Array
  qStart: Uint32Array
  qEnd: Uint32Array
  tStart: Uint32Array
  tEnd: Uint32Array
  strand: Uint8Array
  matched: Uint32Array
  anchors: Uint32Array
}

export type ChainAnchors = (
  anchors: Anchors,
  settings: SyntenySettings,
) => Promise<ChainedBlocks>

// The walk named pathName, or null.
export function findWalk(walkIndex: WalkIndex, pathName: string): WalkRef | null {
  for (let h = 0; h < walkIndex.haplotypes.length; h++) {
    const walk = walkIndex.haplotypes[h]!.walks.findIndex(w => w.pathName === pathName)
    if (walk >= 0) return { haplotype: h, walk }
  }
  return null
}

// Anchors of every walk but the reference against the reference: maximal
// runs of nodes a walk passes one after the other where the reference does
// too, in the same relative orientation (what halLiftover gives halSynteny
// from a HAL file). A node the reference passes more than once gives one
// anchor per pass, as halLiftover's traverseDupes does.
export function findAnchors(walkIndex: WalkIndex, reference: WalkRef): Anchors {
  const { haplotypes, nodeLen } = walkIndex
  const referenceWalk = haplotypes[reference.haplotype]!.walks[reference.walk]!
  const tSize = referenceWalk.seqLen

  // Where the reference passes each node (offset along the reference walk,
  // orientation): node n's passes are [passStart[n], passStart[n + 1]).
  const passStart = new Int32Array(nodeLen.length + 1)
  for (const node of referenceWalk.nodes) passStart[node + 1]!++
  for (let n = 0; n < nodeLen.length; n++) passStart[n + 1]! += passStart[n]!
  const passOffset = new Float64Array(referenceWalk.nodes.length)
  const passForward = new Uint8Array(referenceWalk.nodes.length)
  const fill = passStart.slice(0, nodeLen.length)
  let offset = 0
  referenceWalk.nodes.forEach((node, k) => {
    passOffset[fill[node]!] = offset
    passForward[fill[node]!++] = referenceWalk.fwd[k]!
    offset += nodeLen[node]!
  })

  // Calls emit for each of a walk's anchors, in walk order.
  const scan = (
    walk: HaploWalk,
    emit: (qStart: number, tStart: number, size: number, strand: number) => void,
  ) => {
    const { nodes, fwd } = walk
    let position = 0
    // The run being extended: start on the walk (-1: none), span on the
    // reference's forward strand, strand and length.
    let runStart = -1
    let runRefStart = 0
    let runRefEnd = 0
    let runStrand = 0
    let runSize = 0
    const close = () => {
      if (runStart < 0) return
      emit(runStart, runStrand ? tSize - runRefEnd : runRefStart, runSize, runStrand)
      runStart = -1
    }
    for (let k = 0; k < nodes.length; k++) {
      const node = nodes[k]!
      const length = nodeLen[node]!
      const first = passStart[node]!
      const passes = passStart[node + 1]! - first
      if (passes === 1) {
        const ref = passOffset[first]!
        const strand = fwd[k] === passForward[first] ? 0 : 1
        if (
          runStart >= 0 &&
          runStrand === strand &&
          runStart + runSize === position &&
          (strand === 0 ? ref === runRefEnd : ref + length === runRefStart)
        ) {
          runSize += length
          if (strand === 0) runRefEnd = ref + length
          else runRefStart = ref
        } else {
          close()
          runStart = position
          runRefStart = ref
          runRefEnd = ref + length
          runStrand = strand
          runSize = length
        }
      } else {
        close()
        for (let p = first; p < first + passes; p++) {
          const ref = passOffset[p]!
          const strand = fwd[k] === passForward[p] ? 0 : 1
          emit(position, strand ? tSize - ref - length : ref, length, strand)
        }
      }
      position += length
    }
    close()
  }

  const walks: WalkRef[] = []
  haplotypes.forEach((haplotype, h) =>
    haplotype.walks.forEach((_, w) => {
      if (h !== reference.haplotype || w !== reference.walk) walks.push({ haplotype: h, walk: w })
    }),
  )
  // Counted first, so the arrays are made at their final size.
  const walkOffsets = new Uint32Array(walks.length + 1)
  walks.forEach((ref, i) => {
    let count = 0
    scan(haplotypes[ref.haplotype]!.walks[ref.walk]!, () => count++)
    walkOffsets[i + 1] = walkOffsets[i]! + count
  })
  const total = walkOffsets[walks.length]!
  const qStarts = new Uint32Array(total)
  const tStarts = new Uint32Array(total)
  const sizes = new Uint32Array(total)
  const strands = new Uint8Array(total)
  const qSizes = new Uint32Array(walks.length)
  let a = 0
  walks.forEach((ref, i) => {
    const walk = haplotypes[ref.haplotype]!.walks[ref.walk]!
    qSizes[i] = walk.seqLen
    scan(walk, (qStart, tStart, size, strand) => {
      qStarts[a] = qStart
      tStarts[a] = tStart
      sizes[a] = size
      strands[a++] = strand
    })
  })
  return { walks, walkOffsets, qStarts, tStarts, sizes, strands, qSizes, tSize }
}

// Synteny blocks ordered by haplotype, then walk, then position along it:
// haplotype h's are [haplotypeOffsets[h], haplotypeOffsets[h + 1]). Walk
// positions are from the walk's start; reference positions are coordinates
// (the reference walk's start plus the offset along it).
export interface SyntenyBlocks {
  reference: WalkRef
  referenceStart: number
  referenceLength: number
  settings: SyntenySettings
  haplotypeOffsets: Int32Array
  walk: Int32Array
  hapStart: Float64Array
  hapEnd: Float64Array
  refStart: Float64Array
  refEnd: Float64Array
  inverted: Uint8Array
  matched: Float64Array
}

export async function buildSyntenyBlocks(
  walkIndex: WalkIndex,
  reference: WalkRef,
  settings: SyntenySettings,
  chain: ChainAnchors,
): Promise<SyntenyBlocks> {
  const referenceWalk = walkIndex.haplotypes[reference.haplotype]!.walks[reference.walk]!
  const anchors = findAnchors(walkIndex, reference)
  const walks = anchors.walks
  const chained = await chain(anchors, settings)

  const count = chained.walk.length
  const haplotypeOf = (i: number) => walks[chained.walk[i]!]!.haplotype
  const order = new Int32Array(count).map((_, i) => i)
  order.sort(
    (a, b) =>
      haplotypeOf(a) - haplotypeOf(b) ||
      walks[chained.walk[a]!]!.walk - walks[chained.walk[b]!]!.walk ||
      chained.qStart[a]! - chained.qStart[b]!,
  )

  const referenceStart = referenceWalk.start ?? 0
  const haplotypeOffsets = new Int32Array(walkIndex.haplotypes.length + 1)
  const walk = new Int32Array(count)
  const hapStart = new Float64Array(count)
  const hapEnd = new Float64Array(count)
  const refStart = new Float64Array(count)
  const refEnd = new Float64Array(count)
  const inverted = new Uint8Array(count)
  const matched = new Float64Array(count)
  order.forEach((i, k) => {
    haplotypeOffsets[haplotypeOf(i) + 1]!++
    walk[k] = walks[chained.walk[i]!]!.walk
    hapStart[k] = chained.qStart[i]!
    hapEnd[k] = chained.qEnd[i]!
    refStart[k] = referenceStart + chained.tStart[i]!
    refEnd[k] = referenceStart + chained.tEnd[i]!
    inverted[k] = chained.strand[i]!
    matched[k] = chained.matched[i]!
  })
  for (let h = 0; h < walkIndex.haplotypes.length; h++) {
    haplotypeOffsets[h + 1]! += haplotypeOffsets[h]!
  }

  return {
    reference,
    referenceStart,
    referenceLength: referenceWalk.seqLen,
    settings,
    haplotypeOffsets,
    walk,
    hapStart,
    hapEnd,
    refStart,
    refEnd,
    inverted,
    matched,
  }
}

// One block of a row: a synteny block (index into SyntenyBlocks, -1 for the
// reference row's single block) and its span on the reference.
export interface RowBlock {
  index: number
  refStart: number
  refEnd: number
  inverted: boolean
}

export function haplotypeRow(blocks: SyntenyBlocks, haplotype: number): RowBlock[] {
  const row: RowBlock[] = []
  for (let i = blocks.haplotypeOffsets[haplotype]!; i < blocks.haplotypeOffsets[haplotype + 1]!; i++) {
    row.push({
      index: i,
      refStart: blocks.refStart[i]!,
      refEnd: blocks.refEnd[i]!,
      inverted: blocks.inverted[i] === 1,
    })
  }
  return row
}

export function referenceRow(blocks: SyntenyBlocks): RowBlock[] {
  return [
    {
      index: -1,
      refStart: blocks.referenceStart,
      refEnd: blocks.referenceStart + blocks.referenceLength,
      inverted: false,
    },
  ]
}

// Haplotypes share a structure when, walk by walk, their blocks match in
// order, orientation and reference span, and so does the sequence of their
// own before, between and after them (an insertion, or a copy the graph
// doesn't align to the reference), all rounded to `tolerance` bp. The
// reference's own haplotype isn't grouped: it is the top row.
export interface SyntenyStructure {
  // Most sequence shared with the reference first; the first represents it.
  haplotypes: number[]
}

export function groupStructures(
  blocks: SyntenyBlocks,
  walkIndex: WalkIndex,
  sharedBp: ArrayLike<number>,
  tolerance: number,
): SyntenyStructure[] {
  const round = (bp: number) => Math.round(bp / tolerance)
  const byShape = new Map<string, number[]>()
  for (let h = 0; h + 1 < blocks.haplotypeOffsets.length; h++) {
    if (h === blocks.reference.haplotype) continue
    let shape = ''
    let i = blocks.haplotypeOffsets[h]!
    const end = blocks.haplotypeOffsets[h + 1]!
    walkIndex.haplotypes[h]!.walks.forEach((walk, w) => {
      let position = 0
      shape += '['
      for (; i < end && blocks.walk[i] === w; i++) {
        shape += `${round(blocks.hapStart[i]! - position)}:${blocks.inverted[i]}:${round(blocks.refStart[i]!)}-${round(blocks.refEnd[i]!)},`
        position = blocks.hapEnd[i]!
      }
      shape += `${round(walk.seqLen - position)}]`
    })
    const group = byShape.get(shape)
    if (group) group.push(h)
    else byShape.set(shape, [h])
  }
  const structures = [...byShape.values()].map(haplotypes => ({
    haplotypes: haplotypes.sort((a, b) => sharedBp[b]! - sharedBp[a]! || a - b),
  }))
  return structures.sort(
    (a, b) =>
      sharedBp[b.haplotypes[0]!]! - sharedBp[a.haplotypes[0]!]! ||
      a.haplotypes[0]! - b.haplotypes[0]!,
  )
}

const overlap = (a: RowBlock, b: RowBlock) =>
  Math.max(0, Math.min(a.refEnd, b.refEnd) - Math.max(a.refStart, b.refStart))

// Blocks of two rows paired in order along both rows, maximizing the total
// reference overlap (an LCS weighted by overlap), so repeated copies pair one
// to one rather than every copy with every copy. Overlaps under minOverlap
// don't pair.
export function pairInOrder(
  a: RowBlock[],
  b: RowBlock[],
  minOverlap: number,
): { pairs: [number, number][]; score: number } {
  const width = b.length + 1
  const best = new Float64Array((a.length + 1) * width)
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const o = overlap(a[i - 1]!, b[j - 1]!)
      best[i * width + j] = Math.max(
        best[(i - 1) * width + j]!,
        best[i * width + j - 1]!,
        o >= minOverlap ? best[(i - 1) * width + j - 1]! + o : 0,
      )
    }
  }
  const pairs: [number, number][] = []
  for (let i = a.length, j = b.length; i > 0 && j > 0; ) {
    const o = overlap(a[i - 1]!, b[j - 1]!)
    if (o >= minOverlap && best[i * width + j] === best[(i - 1) * width + j - 1]! + o) {
      pairs.push([i - 1, j - 1])
      i--
      j--
    } else if (best[i * width + j] === best[(i - 1) * width + j]) {
      i--
    } else {
      j--
    }
  }
  return { pairs: pairs.reverse(), score: best[a.length * width + b.length]! }
}

// How alike two rows are: their in-order shared reference span over the
// larger of their total spans (0 to 1).
export function rowSimilarity(a: RowBlock[], b: RowBlock[], minOverlap: number): number {
  const span = (row: RowBlock[]) => row.reduce((sum, block) => sum + block.refEnd - block.refStart, 0)
  return pairInOrder(a, b, minOverlap).score / Math.max(span(a), span(b), 1)
}

export type StructureOrder = 'similar' | 'shared'

// "shared": most sequence shared with the reference first (groupStructures'
// order). "similar": from the reference down, each next row is the remaining
// structure most like the row above, so neighbouring rows differ little.
export function orderStructures(
  structures: SyntenyStructure[],
  blocks: SyntenyBlocks,
  order: StructureOrder,
): SyntenyStructure[] {
  if (order === 'shared') return structures
  const minOverlap = blocks.settings.minBlockSize / 10
  const rows = structures.map(s => haplotypeRow(blocks, s.haplotypes[0]!))
  const remaining = structures.map((_, i) => i)
  const ordered: SyntenyStructure[] = []
  let previous = referenceRow(blocks)
  while (remaining.length > 0) {
    let pick = 0
    let pickScore = -1
    remaining.forEach((s, k) => {
      const score = rowSimilarity(previous, rows[s]!, minOverlap)
      if (score > pickScore) {
        pick = k
        pickScore = score
      }
    })
    const [s] = remaining.splice(pick, 1)
    ordered.push(structures[s!]!)
    previous = rows[s!]!
  }
  return ordered
}

// A ribbon between neighbouring rows: blocks a (upper row) and b (lower row)
// on their shared reference span.
export interface Ribbon {
  a: number
  b: number
  refStart: number
  refEnd: number
}

// The in-order pairs, plus, for a block left unpaired (an extra copy in one
// row), a ribbon to its largest overlap in the other row, so a duplication
// fans out.
export function ribbons(upper: RowBlock[], lower: RowBlock[], minOverlap: number): Ribbon[] {
  const { pairs } = pairInOrder(upper, lower, minOverlap)
  const pairedUpper = new Set(pairs.map(([a]) => a))
  const pairedLower = new Set(pairs.map(([, b]) => b))
  const bestMatch = (block: RowBlock, row: RowBlock[]) => {
    let best = -1
    let bestOverlap = minOverlap
    row.forEach((other, k) => {
      const o = overlap(block, other)
      if (o >= bestOverlap) {
        best = k
        bestOverlap = o
      }
    })
    return best
  }
  lower.forEach((block, b) => {
    if (pairedLower.has(b)) return
    const a = bestMatch(block, upper)
    if (a >= 0) pairs.push([a, b])
  })
  upper.forEach((block, a) => {
    if (pairedUpper.has(a)) return
    const b = bestMatch(block, lower)
    if (b >= 0) pairs.push([a, b])
  })
  return pairs.map(([a, b]) => ({
    a,
    b,
    refStart: Math.max(upper[a]!.refStart, lower[b]!.refStart),
    refEnd: Math.min(upper[a]!.refEnd, lower[b]!.refEnd),
  }))
}
