import { describe, expect, it } from 'vitest'
import type { RegionPath } from '../types'
import {
  defaultTrackIndex,
  detectGeneAssembly,
  geneAssemblyForTracks,
  geneRegion,
} from './builtInGenes'

const track = (reference: string, sequence: string): RegionPath => ({
  source: 'W',
  reference,
  haplotype: '0',
  sequence,
  start: 0,
  end: 30_000_000,
  entries: 1,
  label: `${reference} ${sequence}`,
})

// The order the Arabidopsis Minigraph-Cactus graph lists its tracks in.
const arabidopsisTracks = [
  track('Abd-0', 'Abd-0_ChrC'),
  track('TAIR10', 'NC_000932.1'),
  track('TAIR10', 'NC_003070.9'),
  track('TAIR10', 'NC_003075.7'),
]
const arabidopsisGraph = 'arabidopsis_pang.full.indexed.gfa.gz'

describe('built-in genes', () => {
  it('detects TAIR10 by its accessions, whatever the sample', () => {
    expect(detectGeneAssembly('TAIR10', 'NC_003070.9', '')).toEqual({
      assembly: 'TAIR10',
      chrom: 'NC_003070.9',
    })
    expect(detectGeneAssembly('', 'Col-0#0#NC_037304.1', '')).toEqual({
      assembly: 'TAIR10',
      chrom: 'NC_037304.1',
    })
    expect(detectGeneAssembly('Abd-0', 'Abd-0_Chr1', arabidopsisGraph)).toBeNull()
    expect(detectGeneAssembly('', 'chr1', arabidopsisGraph)).toBeNull()
    expect(detectGeneAssembly('CHM13', 'chr1', '')?.assembly).toBe('CHM13')
  })

  it('selects TAIR10 chromosome 1 rather than a chloroplast first', () => {
    expect(defaultTrackIndex(arabidopsisTracks, arabidopsisGraph)).toBe(2)
    expect(defaultTrackIndex([track('HG00438', 'chr1')], 'hprc')).toBe(0)
  })

  it('looks genes up on the TAIR10 track of their chromosome', () => {
    expect(geneAssemblyForTracks(arabidopsisTracks, 0, arabidopsisGraph)).toBe(
      'TAIR10',
    )
    const gene = {
      symbol: 'RPP4',
      key: 'RPP4',
      chrom: 'NC_003075.7',
      start: 9_500_000,
      end: 9_510_000,
      strand: '+',
    }
    expect(
      geneRegion(gene, 1000, 'TAIR10', arabidopsisTracks, arabidopsisGraph),
    ).toEqual({ trackIndex: 3, start: 9_499_000, end: 9_511_000 })
  })
})
