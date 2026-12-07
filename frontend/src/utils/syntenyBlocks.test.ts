import { beforeAll, describe, expect, it } from 'vitest'
import {
  type ChainAnchors,
  type ChainedBlocks,
  buildSyntenyBlocks,
  findAnchors,
  findWalk,
  groupStructures,
  haplotypeRow,
  orderStructures,
  referenceRow,
  ribbons,
} from './syntenyBlocks'
import { graphFrom, tsv } from './testFixtures'
import { compareToReference, getWalkIndex } from './walkIndex'

// The real halSynteny module (halsynteny_wasm/), as the app's worker runs it.
interface HalSyntenyModule {
  syntenyBlocks: (...args: unknown[]) => ChainedBlocks & { error?: string }
}
let halSynteny: HalSyntenyModule
beforeAll(async () => {
  const path = new URL('../../public/js/halsynteny.js', import.meta.url).href
  const { default: create } = await import(/* @vite-ignore */ path)
  halSynteny = await create()
})
const chain: ChainAnchors = async (anchors, settings) => {
  const result = halSynteny.syntenyBlocks(
    anchors.walkOffsets,
    anchors.qStarts,
    anchors.tStarts,
    anchors.sizes,
    anchors.strands,
    anchors.qSizes,
    anchors.tSize,
    settings.minBlockSize,
    settings.maxAnchorDistance,
  )
  if (result.error) throw new Error(result.error)
  return result
}

// Ten 100 bp nodes and a 1 bp one (a, with SNP allele b) make a 1,001 bp
// reference at 1000-2001; x is a 300 bp insertion. Each haplotype carries one
// kind of change.
const n = (name: string, length = 100) => `S ${name} ${'A'.repeat(length)}`
const REF = '>n1>n2>n3>n4>a>n5>n6>n7>n8>n9>n10'
const PLANTED = tsv([
  ...['n1', 'n2', 'n3', 'n4', 'n5', 'n6', 'n7', 'n8', 'n9', 'n10'].map(name => n(name)),
  n('a', 1),
  n('b', 1),
  n('x', 300),
  `W REF 0 chr1 1000 2001 ${REF}`,
  `W SAME 1 c 0 1001 ${REF}`,
  'W SNP 1 c 0 1001 >n1>n2>n3>n4>b>n5>n6>n7>n8>n9>n10',
  'W DEL 1 c 0 700 >n1>n2>n3>n7>n8>n9>n10',
  'W INS 1 c 0 1301 >n1>n2>n3>n4>a>x>n5>n6>n7>n8>n9>n10',
  'W INV 1 c 0 1001 >n1>n2>n3<n6<n5<a<n4>n7>n8>n9>n10',
  'W DUP 1 c 0 1302 >n1>n2>n3>n4>a>n5>n6>n4>a>n5>n6>n7>n8>n9>n10',
])
const SETTINGS = { minBlockSize: 150, maxAnchorDistance: 50 }

const setup = async () => {
  const walkIndex = getWalkIndex(graphFrom(PLANTED))
  const reference = findWalk(walkIndex, 'REF#0#chr1')!
  const blocks = await buildSyntenyBlocks(walkIndex, reference, SETTINGS, chain)
  const haplotype = (sample: string) =>
    walkIndex.haplotypes.findIndex(h => h.sample === sample)
  // [hap start, hap end, ref start, ref end, strand] per block
  const of = (sample: string) =>
    haplotypeRow(blocks, haplotype(sample)).map(({ index: i }) => [
      blocks.hapStart[i],
      blocks.hapEnd[i],
      blocks.refStart[i],
      blocks.refEnd[i],
      blocks.inverted[i] ? '-' : '+',
    ])
  return { walkIndex, reference, blocks, haplotype, of }
}

describe('findAnchors', () => {
  it('makes one anchor per run of nodes that follows the reference', async () => {
    const { walkIndex, reference } = await setup()
    const anchors = findAnchors(walkIndex, reference)
    const walkOf = (sample: string) =>
      anchors.walks.findIndex(w => walkIndex.haplotypes[w.haplotype]!.sample === sample)
    const anchorsOf = (sample: string) => {
      const w = walkOf(sample)
      return Array.from(
        { length: anchors.walkOffsets[w + 1]! - anchors.walkOffsets[w]! },
        (_, k) => {
          const a = anchors.walkOffsets[w]! + k
          return [anchors.qStarts[a], anchors.tStarts[a], anchors.sizes[a], anchors.strands[a]]
        },
      )
    }
    expect(anchors.walks).toHaveLength(6) // every walk but the reference
    expect(anchorsOf('SAME')).toEqual([[0, 0, 1001, 0]])
    // The SNP allele b isn't on the reference: two runs either side of it.
    expect(anchorsOf('SNP')).toEqual([
      [0, 0, 400, 0],
      [401, 401, 600, 0],
    ])
    // Inverted: on the reference's reverse complement (1001 - 601 = 400).
    expect(anchorsOf('INV')).toEqual([
      [0, 0, 300, 0],
      [300, 400, 301, 1],
      [601, 601, 400, 0],
    ])
  })

  it('gives a node the reference passes twice one anchor per pass', () => {
    const walkIndex = getWalkIndex(
      graphFrom(
        tsv([n('n1'), n('n2'), n('n3'), 'W REF 0 chr1 0 400 >n1>n2>n1>n3', 'W H 1 c 0 200 >n1>n3']),
      ),
    )
    const anchors = findAnchors(walkIndex, findWalk(walkIndex, 'REF#0#chr1')!)
    expect(Array.from(anchors.tStarts)).toEqual([0, 200, 300])
    expect(Array.from(anchors.qStarts)).toEqual([0, 0, 100])
  })
})

describe('buildSyntenyBlocks (halSynteny)', () => {
  it('finds the planted changes', async () => {
    const { of } = await setup()
    expect(of('SAME')).toEqual([[0, 1001, 1000, 2001, '+']])
    // A 1 bp difference is under maxAnchorDistance, so it is bridged.
    expect(of('SNP')).toEqual([[0, 1001, 1000, 2001, '+']])
    expect(of('DEL')).toEqual([
      [0, 300, 1000, 1300, '+'],
      [300, 700, 1601, 2001, '+'],
    ])
    expect(of('INS')).toEqual([
      [0, 401, 1000, 1401, '+'],
      [701, 1301, 1401, 2001, '+'],
    ])
    expect(of('INV')).toEqual([
      [0, 300, 1000, 1300, '+'],
      [300, 601, 1300, 1601, '-'],
      [601, 1001, 1601, 2001, '+'],
    ])
    // The copy of n4-n6 (1300-1601) appears twice.
    expect(of('DUP')).toEqual([
      [0, 601, 1000, 1601, '+'],
      [601, 1302, 1300, 2001, '+'],
    ])
  })

  it('drops chains shorter than minBlockSize', async () => {
    const { walkIndex, reference, haplotype } = await setup()
    const strict = await buildSyntenyBlocks(
      walkIndex,
      reference,
      { minBlockSize: 350, maxAnchorDistance: 50 },
      chain,
    )
    // DEL's 300 bp first block and INV's 300 bp blocks are now too short.
    expect(haplotypeRow(strict, haplotype('DEL'))).toHaveLength(1)
    expect(haplotypeRow(strict, haplotype('INV')).map(b => b.refStart)).toEqual([1601])
  })
})

describe('structures and ribbons', () => {
  const structureSamples = (
    walkIndex: ReturnType<typeof getWalkIndex>,
    structures: { haplotypes: number[] }[],
  ) => structures.map(s => s.haplotypes.map(h => walkIndex.haplotypes[h]!.sample))

  it('groups haplotypes with the same blocks', async () => {
    const { walkIndex, blocks } = await setup()
    const shared = compareToReference(walkIndex, 'REF#0#chr1')!.sharedBp
    const structures = groupStructures(blocks, walkIndex, shared, SETTINGS.maxAnchorDistance)
    const samples = structureSamples(walkIndex, structures)
    expect(samples).toHaveLength(5)
    expect(samples).toContainEqual(['SAME', 'SNP'])
    // The reference is the top row, not a structure.
    expect(samples.flat()).not.toContain('REF')
  })

  it('puts the structure most like the reference first', async () => {
    const { walkIndex, blocks } = await setup()
    const shared = compareToReference(walkIndex, 'REF#0#chr1')!.sharedBp
    const structures = groupStructures(blocks, walkIndex, shared, SETTINGS.maxAnchorDistance)
    const similar = orderStructures(structures, blocks, 'similar')
    expect(structureSamples(walkIndex, similar)[0]).toEqual(['SAME', 'SNP'])
    expect(orderStructures(structures, blocks, 'shared')).toBe(structures)
  })

  it('fans a duplicated stretch out to both copies', async () => {
    const { blocks, haplotype } = await setup()
    const reference = referenceRow(blocks)
    const dup = haplotypeRow(blocks, haplotype('DUP'))
    expect(ribbons(reference, dup, 15)).toEqual(
      expect.arrayContaining([
        { a: 0, b: 0, refStart: 1000, refEnd: 1601 },
        { a: 0, b: 1, refStart: 1300, refEnd: 2001 },
      ]),
    )
    expect(ribbons(reference, dup, 15)).toHaveLength(2)
  })

  it('links every block of an inversion to the row above', async () => {
    const { blocks, haplotype } = await setup()
    const same = haplotypeRow(blocks, haplotype('SAME'))
    const inv = haplotypeRow(blocks, haplotype('INV'))
    const spans = (rs: { refStart: number; refEnd: number }[]) =>
      rs.map(r => [r.refStart, r.refEnd]).sort((x, y) => x[0]! - y[0]!)
    expect(spans(ribbons(same, inv, 15))).toEqual([
      [1000, 1300],
      [1300, 1601],
      [1601, 2001],
    ])
  })
})

