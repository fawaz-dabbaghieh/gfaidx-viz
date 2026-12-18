import type { GeneAssembly, GeneLocation } from './builtInGenes'
import { DEFAULT_SYNTENY_SETTINGS, type SyntenySettings } from './syntenyBlocks'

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

// The examples listed on the start page, on EXAMPLE_GRAPH_ID in CHM13
// coordinates unless they say otherwise. The regions are the ones checked in
// validation/regions.tsv, except RHD's, which is EXAMPLE_GENE's: the
// validation region has more nodes than are laid out without asking
// (AUTO_LAYOUT_MAX_NODES). GSTM1 is on the GRCh38 graph, since CHM13 doesn't
// have the gene. RPM1 is on the Arabidopsis graph, in TAIR10 coordinates.
export interface QueryExample {
  title: string
  region: string
  description: string
  graphId: string
  // The Structure view's settings for the example, if not the defaults.
  structureSettings?: SyntenySettings
}

const GRCH38_EXAMPLE_GRAPH_ID = 'hprc-v2.1-mc-grch38.indexed.gfa.gz'
const ARABIDOPSIS_EXAMPLE_GRAPH_ID = 'arabidopsis_pang.full.indexed.gfa.gz'

export const QUERY_EXAMPLES: QueryExample[] = [
  {
    title: 'RHD deletion',
    region: 'chr1:25,058,779-25,216,740',
    description: 'A 70 kb deletion removes RHD: the RhD-negative blood group.',
    graphId: EXAMPLE_GRAPH_ID,
  },
  {
    title: 'An inversion on chr7',
    region: 'chr7:54,330,000-54,540,000',
    description: 'A 101 kb stretch lies the other way round in some haplotypes.',
    graphId: EXAMPLE_GRAPH_ID,
  },
  {
    title: 'C4A and C4B',
    region: 'chr6:31,800,000-31,930,000',
    description:
      'The C4 genes vary in copy number, with or without a HERV-K insertion.',
    graphId: EXAMPLE_GRAPH_ID,
  },
  {
    title: 'GSTM1',
    region: 'chr1:109,640,000-109,745,000',
    description:
      'On GRCh38, but deleted from many haplotypes (GSTM1-null), as from CHM13.',
    graphId: GRCH38_EXAMPLE_GRAPH_ID,
  },
  // AT3G07040 (NC_003074.8:2,225,854-2,229,555) with 10 kb either side; more
  // brings in other gaps upstream. The gene is 3.7 kb, so with a Max. gap
  // over 3 kb the Structure view bridges its absence and every haplotype
  // looks the same.
  {
    title: 'RPM1 (Arabidopsis)',
    region: 'NC_003074.8:2,215,854-2,239,555',
    description:
      'The RPM1 resistance gene is missing from 16 assemblies. Shown with a 3 kb Max. gap.',
    graphId: ARABIDOPSIS_EXAMPLE_GRAPH_ID,
    structureSettings: { ...DEFAULT_SYNTENY_SETTINGS, maxAnchorDistance: 3000 },
  },
]
