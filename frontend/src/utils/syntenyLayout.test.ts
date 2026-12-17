import { beforeAll, describe, expect, it } from 'vitest'
import type { GeneRecord } from './geneTrackBed'
import { type ChainAnchors, type ChainedBlocks, type SyntenyBlocks, buildSyntenyBlocks, findWalk, groupStructures } from './syntenyBlocks'
import { type SyntenyScene, LABEL_WIDTH, hitTest } from './syntenyDraw'
import {
  blockX,
  findHaplotypes,
  matchRow,
  packGenes,
  pickedStretches,
  ribbonShapes,
  rowsExtent,
  spanCoverage,
  stretchNodes,
  stretchPickAt,
  syntenyRows,
} from './syntenyLayout'
import { graphFrom, tsv } from './testFixtures'
import { compareToReference, getWalkIndex } from './walkIndex'

interface HalSyntenyModule {
  syntenyBlocks: (...args: unknown[]) => ChainedBlocks
}
let halSynteny: HalSyntenyModule
beforeAll(async () => {
  const path = new URL('../../public/js/halsynteny.js', import.meta.url).href
  const { default: create } = await import(/* @vite-ignore */ path)
  halSynteny = await create()
})
const chain: ChainAnchors = async (a, s) =>
  halSynteny.syntenyBlocks(a.walkOffsets, a.qStarts, a.tStarts, a.sizes, a.strands, a.qSizes, a.tSize, s.minBlockSize, s.maxAnchorDistance)

// A 1,000 bp reference at 1000-2000; INV inverts its middle 300 bp, PRE has
// 200 bp of its own before the shared sequence, and SAME and SAME2 follow it.
const n = (name: string) => `S ${name} ${'A'.repeat(100)}`
const nodes = ['n1', 'n2', 'n3', 'n4', 'n5', 'n6', 'n7', 'n8', 'n9', 'n10']
const GFA = tsv([
  ...nodes.map(n),
  n('p1'),
  n('p2'),
  `W REF 0 chr1 1000 2000 >${nodes.join('>')}`,
  `W SAME 1 c 0 1000 >${nodes.join('>')}`,
  `W SAME2 1 c 0 1000 >${nodes.join('>')}`,
  'W INV 1 c 0 1000 >n1>n2>n3<n6<n5<n4>n7>n8>n9>n10',
  `W PRE 1 c 0 1200 >p1>p2>${nodes.join('>')}`,
])

const setup = async () => {
  const walkIndex = getWalkIndex(graphFrom(GFA))
  const blocks = await buildSyntenyBlocks(walkIndex, findWalk(walkIndex, 'REF#0#chr1')!, { minBlockSize: 150, maxAnchorDistance: 50 }, chain)
  const shared = compareToReference(walkIndex, 'REF#0#chr1')!.sharedBp
  const structures = groupStructures(blocks, walkIndex, shared, 50)
  const sample = (s: { haplotypes: number[] }) => walkIndex.haplotypes[s.haplotypes[0]!]!.sample
  return { walkIndex, blocks, structures, sample }
}

describe('syntenyRows', () => {
  it('starts with the reference and lists an expanded structure', async () => {
    const { walkIndex, blocks, structures, sample } = await setup()
    const sameIndex = structures.findIndex(s => s.haplotypes.length === 2)
    const collapsed = syntenyRows(blocks, walkIndex, structures, new Set())
    expect(collapsed.map(r => r.kind)).toEqual(['reference', 'structure', 'structure', 'structure'])
    const expanded = syntenyRows(blocks, walkIndex, structures, new Set([sameIndex]))
    expect(expanded).toHaveLength(5)
    expect(expanded[sameIndex + 2]!.kind).toBe('haplotype')
    expect(sample(structures[sameIndex]!)).toMatch(/SAME/)
  })

  it("puts each row's first same-orientation block under its reference position", async () => {
    const { walkIndex, blocks, structures, sample } = await setup()
    const rows = syntenyRows(blocks, walkIndex, structures, new Set())
    const pre = rows.find(r => r.kind === 'structure' && sample(structures[r.structure]!) === 'PRE')!
    const first = pre.blocks[0]!
    expect(blockX(blocks, pre, first, first.refStart)).toBe(first.refStart)
    // Its own 200 bp start sticks out before the reference's start.
    expect(rowsExtent(rows)[0]).toBe(800)
  })

  it('centres a row inverted along its length under the reference', async () => {
    const reversed = [...nodes].reverse().join('<')
    const walkIndex = getWalkIndex(
      graphFrom(tsv([...nodes.map(n), `W REF 0 chr1 1000 2000 >${nodes.join('>')}`, `W REV 1 c 0 1000 <${reversed}`])),
    )
    const blocks = await buildSyntenyBlocks(walkIndex, findWalk(walkIndex, 'REF#0#chr1')!, { minBlockSize: 150, maxAnchorDistance: 50 }, chain)
    const structures = groupStructures(blocks, walkIndex, compareToReference(walkIndex, 'REF#0#chr1')!.sharedBp, 50)
    const rows = syntenyRows(blocks, walkIndex, structures, new Set())
    expect(rows[1]!.blocks.every(block => block.inverted)).toBe(true)
    // Not from the reference's end (2000) onwards, where its first block
    // matches.
    expect(rowsExtent(rows)).toEqual([1000, 2000])
  })

  it('crosses the ribbons of an inverted block', async () => {
    const { walkIndex, blocks, structures, sample } = await setup()
    const rows = syntenyRows(blocks, walkIndex, structures, new Set())
    const inv = rows.find(r => r.kind === 'structure' && sample(structures[r.structure]!) === 'INV')!
    const shapes = ribbonShapes(blocks, rows[0]!, inv, 15)
    const inverted = shapes.find(s => s.lowerInverted)!
    expect(inverted.xa1).toBeLessThan(inverted.xa2)
    expect(inverted.xb1).toBeGreaterThan(inverted.xb2)
  })
})

describe('stretchPickAt', () => {
  it("finds a clicked block's or stretch's nodes, in each of a structure's haplotypes", async () => {
    const { walkIndex, blocks, structures, sample } = await setup()
    const rows = syntenyRows(blocks, walkIndex, structures, new Set())
    const names = (pick: ReturnType<typeof stretchPickAt>) =>
      [...stretchNodes(walkIndex, pickedStretches(blocks, walkIndex, pick!))].map(i => walkIndex.nodeNames[i]).sort()
    const rowOf = (name: string) => rows.find(r => r.kind === 'structure' && sample(structures[r.structure]!) === name)!
    // INV's inverted block.
    const inv = rowOf('INV')
    const inverted = inv.blocks.findIndex(block => block.inverted)
    expect(names(stretchPickAt(blocks, structures, inv, { kind: 'block', block: inverted }))).toEqual(['n4', 'n5', 'n6'])
    // PRE's own 200 bp before its first block.
    const pre = rowOf('PRE')
    const gap = stretchPickAt(blocks, structures, pre, { kind: 'row', walk: 0, from: 0 })
    expect(gap).toMatchObject({ kind: 'gap', walk: 0, gap: 0 })
    expect(names(gap)).toEqual(['p1', 'p2'])
    // A structure's row stands for all its haplotypes; the reference for none.
    const same = rowOf('SAME')
    const pick = stretchPickAt(blocks, structures, same, { kind: 'block', block: 0 })!
    expect(pickedStretches(blocks, walkIndex, pick).size).toBe(2)
    expect(stretchPickAt(blocks, structures, rows[0]!, { kind: 'block', block: 0 })).toBeNull()
    // A whole haplotype: all of its walks.
    expect(names({ haplotypes: [pre.haplotype], kind: 'whole' })).toEqual(['n1', 'n10', 'n2', 'n3', 'n4', 'n5', 'n6', 'n7', 'n8', 'n9', 'p1', 'p2'])
  })
})

describe('findHaplotypes', () => {
  it('finds haplotypes by name or path in row order, on their own row or their structure\'s', async () => {
    const { walkIndex, blocks, structures } = await setup()
    const key = (h: number) => walkIndex.haplotypes[h]!.key
    const same = findHaplotypes(walkIndex, blocks.reference.haplotype, structures, ' same')
    expect(same.map(match => key(match.haplotype))).toEqual(['SAME#1', 'SAME2#1'])
    const second = same[1]!
    expect(second.structure).toBe(same[0]!.structure)
    // Collapsed: the structure's row; expanded: the haplotype's own.
    const collapsed = syntenyRows(blocks, walkIndex, structures, new Set())
    expect(matchRow(collapsed, second)).toBe(second.structure + 1)
    const expanded = syntenyRows(blocks, walkIndex, structures, new Set([second.structure]))
    expect(expanded[matchRow(expanded, second)]).toMatchObject({ kind: 'haplotype', haplotype: second.haplotype })
    // Shown by the search: its own row under the collapsed structure, and
    // nothing added for the structure's first haplotype.
    const shown = syntenyRows(blocks, walkIndex, structures, new Set(), [second])
    expect(shown).toHaveLength(collapsed.length + 1)
    expect(matchRow(shown, second)).toBe(second.structure + 2)
    expect(shown[second.structure + 2]).toMatchObject({ kind: 'haplotype', haplotype: second.haplotype })
    expect(syntenyRows(blocks, walkIndex, structures, new Set(), [same[0]!])).toHaveLength(collapsed.length)
    // Path names count too; the reference is row 0.
    const ref = findHaplotypes(walkIndex, blocks.reference.haplotype, structures, 'ref#0#CHR1')
    expect(ref).toEqual([{ haplotype: blocks.reference.haplotype, structure: -1 }])
    expect(matchRow(collapsed, ref[0]!)).toBe(0)
    expect(findHaplotypes(walkIndex, blocks.reference.haplotype, structures, '  ')).toEqual([])
  })
})

describe('packGenes', () => {
  const gene = (name: string, start: number, end: number): GeneRecord => ({
    chrom: 'chr1', start, end, name, score: '0', strand: '+', lineNumber: 0,
  })
  it('stacks overlapping genes in lanes and counts the ones that fit none', () => {
    const genes = [gene('A', 0, 100), gene('B', 50, 150), gene('C', 120, 200), gene('D', 60, 90), gene('far', 5000, 5100)]
    const { lanes, hidden } = packGenes(genes, 0, 1000, 10, 2)
    expect(lanes.map(lane => lane.map(g => g.name))).toEqual([['A', 'C'], ['B']])
    // D overlaps both lanes; "far" is outside the range.
    expect(hidden).toBe(1)
  })
})

describe('spanCoverage', () => {
  it('counts haplotypes whose blocks follow all, part or none of a span', () => {
    // Haplotype 0's two blocks overlap (a copy) and together cover the span;
    // 1 skips its middle; 2 only touches its start.
    const blocks = {
      haplotypeOffsets: new Uint32Array([0, 2, 4, 5]),
      refStart: new Float64Array([1000, 1400, 1000, 1700, 1000]),
      refEnd: new Float64Array([1500, 2000, 1300, 2000, 1210]),
    } as unknown as SyntenyBlocks
    expect(spanCoverage(blocks, [0, 1, 2], 1200, 1800)).toEqual({ full: 1, partial: 1, none: 1 })
  })
})

describe('hitTest', () => {
  it('finds a block of the first structure row', async () => {
    const { walkIndex, blocks, structures } = await setup()
    const rows = syntenyRows(blocks, walkIndex, structures, new Set())
    const scene: SyntenyScene = {
      blocks, rows, labels: rows.map(() => ''), geneLanes: null,
      stops: [[0, 0, 0], [255, 255, 255]], isDarkMode: false, minOverlap: 15,
    }
    const viewport = { width: LABEL_WIDTH + 600, height: 400, scrollTop: 0, xStart: 800, bpPerPx: 2, hover: null }
    // Row 1's line is RIBBON_SPACE + BAND below the header; its block is just above it.
    let found = null
    for (let y = 0; y < 200 && !found; y++) {
      const hit = hitTest(scene, viewport, LABEL_WIDTH + 300, y)
      if (hit?.kind === 'block' && hit.row === 1) found = hit
    }
    expect(found).toEqual({ kind: 'block', row: 1, block: 0 })
  })

  it('tells a stretch in no block from the break between two walks', async () => {
    // SPLIT comes as two walks of contig c, 200 bp of it left out between.
    const walkIndex = getWalkIndex(graphFrom(tsv([
      ...nodes.map(n),
      n('p1'),
      n('p2'),
      `W REF 0 chr1 1000 2000 >${nodes.join('>')}`,
      `W PRE 1 c 0 1200 >p1>p2>${nodes.join('>')}`,
      'W SPLIT 1 c 0 400 >n1>n2>n3>n4',
      'W SPLIT 1 c 600 1000 >n7>n8>n9>n10',
    ])))
    const blocks = await buildSyntenyBlocks(walkIndex, findWalk(walkIndex, 'REF#0#chr1')!, { minBlockSize: 150, maxAnchorDistance: 50 }, chain)
    const shared = compareToReference(walkIndex, 'REF#0#chr1')!.sharedBp
    const rows = syntenyRows(blocks, walkIndex, groupStructures(blocks, walkIndex, shared, 50), new Set())
    const scene: SyntenyScene = {
      blocks, rows, labels: rows.map(() => ''), geneLanes: null,
      stops: [[0, 0, 0], [255, 255, 255]], isDarkMode: false, minOverlap: 15,
    }
    const viewport = { width: LABEL_WIDTH + 1000, height: 400, scrollTop: 0, xStart: 500, bpPerPx: 5, hover: null }
    const hits = []
    for (let y = 0; y < 300; y++) {
      for (let x = LABEL_WIDTH; x < viewport.width; x += 2) {
        const hit = hitTest(scene, viewport, x, y)
        if (hit?.kind === 'row' || hit?.kind === 'break') hits.push(hit)
      }
    }
    const key = (r: number) => walkIndex.haplotypes[rows[r]!.haplotype]!.key
    // PRE's own 200 bp, before its block.
    expect(hits.find(hit => hit.kind === 'row' && key(hit.row) === 'PRE#1')).toMatchObject({ walk: 0, from: 0, to: 200 })
    const breaks = hits.filter(hit => hit.kind === 'break')
    expect(breaks.length).toBeGreaterThan(0)
    expect(breaks.every(hit => key(hit.row) === 'SPLIT#1' && hit.walk === 1)).toBe(true)
  })
})
