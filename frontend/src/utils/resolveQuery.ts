import type { RegionPath } from '../types'
import {
  geneAssemblyForTracks,
  geneRegion,
  loadGeneIndex,
  type GeneLocation,
} from './builtInGenes'
import {
  isRegionLike,
  parseRegion,
  REGION_EXAMPLE,
  type ParsedRegion,
} from './regionText'

export const QUERY_EXAMPLE_TEXT = 'RHD or chr1:25,050,000-25,280,000'

// The start page's one search field takes a gene name or a region. A region
// is read as typed; a gene is looked up in the graph's built-in gene list
// and queried with flankText bp on each side. pickedGene is the suggestion
// picked for the text, which says which copy of a gene with several is meant;
// otherwise the first one with the name is.
export async function resolveQuery(
  text: string,
  regionPaths: RegionPath[],
  selectedIndex: number,
  graphName: string,
  flankText: string,
  pickedGene: GeneLocation | null = null,
): Promise<
  { region: ParsedRegion; gene: GeneLocation | null } | { error: string }
> {
  const value = text.trim()
  if (!value)
    return { error: `Enter a gene or a region, e.g. ${QUERY_EXAMPLE_TEXT}.` }

  if (isRegionLike(value)) {
    const region = parseRegion(value, regionPaths, selectedIndex)
    return 'error' in region ? region : { region, gene: null }
  }

  const assembly = geneAssemblyForTracks(regionPaths, selectedIndex, graphName)
  if (!assembly) {
    return {
      error:
        'Genes can only be looked up on a GRCh38, CHM13 or TAIR10 track, which ' +
        `this graph doesn't have. Enter a region instead, e.g. ${REGION_EXAMPLE}.`,
    }
  }
  const flankBp = Number(flankText)
  if (flankText.trim() === '' || !Number.isInteger(flankBp) || flankBp < 0) {
    return { error: 'The flank around a gene must be a whole number of bp.' }
  }

  // The picked gene only counts if it's still this assembly's (the graph
  // may have changed since) and still what the field says.
  const key = value.toUpperCase()
  const genes = await loadGeneIndex(assembly)
  const gene =
    pickedGene && pickedGene.key === key && genes.includes(pickedGene)
      ? pickedGene
      : genes.find(candidate => candidate.key === key)
  if (!gene) {
    return {
      error:
        `No ${assembly} gene is called "${value}". Pick one from the list, ` +
        `or enter a region, e.g. ${REGION_EXAMPLE}.`,
    }
  }
  const region = geneRegion(gene, flankBp, assembly, regionPaths, graphName)
  if ('error' in region) return region
  return {
    region: {
      trackIndex: region.trackIndex,
      sequence: regionPaths[region.trackIndex]!.sequence,
      start: region.start,
      end: region.end,
    },
    gene,
  }
}
