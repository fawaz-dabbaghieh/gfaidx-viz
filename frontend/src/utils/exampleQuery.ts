import type { GeneAssembly, GeneLocation } from './builtInGenes'

// The query the app opens with, ready to run: RHD (chr1:25,108,779 on CHM13)
// with 50 kb either side, on the HPRC release 2 Minigraph-Cactus CHM13
// graph. A simple first look: the haplotypes missing the gene (the RhD-
// negative deletion) stand out at once, unlike the amylase locus's copies.
export const EXAMPLE_GRAPH_ID = 'hprc-v2.1-mc-chm13.indexed.gfa.gz'
export const EXAMPLE_GENE_ASSEMBLY: GeneAssembly = 'CHM13'
export const EXAMPLE_GENE: GeneLocation = {
  symbol: 'RHD',
  key: 'RHD',
  chrom: 'chr1',
  start: 25108779,
  end: 25166740,
  strand: '+',
}
export const EXAMPLE_FLANK_BP = 50000
