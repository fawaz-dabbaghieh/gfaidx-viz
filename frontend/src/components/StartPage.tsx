import { useEffect, useState } from 'react'
import type { GfaidxJobProgress } from '../api/gfaidx'
import type { BedAnnotation, IndexedGraph, RegionPath } from '../types'
import { geneAssemblyForTracks, type GeneLocation } from '../utils/builtInGenes'
import type { QueryExample } from '../utils/exampleQuery'
import { DEFAULT_HAPLOTYPE_GAP } from '../utils/gfaidxCommand'
import { QUERY_EXAMPLE_TEXT } from '../utils/resolveQuery'
import { BedAnnotationPanel } from './BedAnnotationPanel'
import { GeneSearch } from './GeneSearch'
import { HelpIcon } from './HelpIcon'
import { SearchSelect } from './SearchSelect'

export type QueryMode = 'region' | 'node'

// Module-level so SearchSelect's per-item search text is computed once.
const graphLabel = (graph: IndexedGraph) => graph.name
const graphSearchText = (graph: IndexedGraph) => `${graph.name} ${graph.id}`
const trackLabel = (track: RegionPath) => track.label
const trackSearchText = (track: RegionPath) =>
  track.reference
    ? `${track.label} ${track.reference}#${track.haplotype}#${track.sequence}`
    : track.label

interface StartPageProps {
  graphs: IndexedGraph[]
  selectedGraphId: string
  onSelectedGraphIdChange: (graphId: string) => void
  supportsExtraction: boolean
  selectedGraphIsLocal: boolean
  graphListError: string | null
  isLoadingGraphs: boolean
  regionPaths: RegionPath[]
  selectedRegionPathIndex: number
  onSelectedRegionPathIndexChange: (index: number) => void
  regionPathError: string | null
  isLoadingRegionPaths: boolean
  queryMode: QueryMode
  onQueryModeChange: (mode: QueryMode) => void
  // A gene or a region, or a node ID in 'node' mode.
  queryText: string
  // gene: the gene suggestion picked, if the text came from one.
  onQueryTextChange: (text: string, gene?: GeneLocation) => void
  nodeStart: string
  onNodeStartChange: (value: string) => void
  queryError: string | null
  geneFlank: string
  onGeneFlankChange: (value: string) => void
  nodeMaxNodes: string
  onNodeMaxNodesChange: (value: string) => void
  regionMaxNodes: string
  onRegionMaxNodesChange: (value: string) => void
  regionHaplotypeGap: string
  onRegionHaplotypeGapChange: (value: string) => void
  withCoords: boolean
  onWithCoordsChange: (enabled: boolean) => void
  manualRegionReference: string
  onManualRegionReferenceChange: (value: string) => void
  allHaplotypes: boolean
  // The track is built from an rGFA's segment tags (e.g. minigraph): with
  // no haplotype paths, only BFS works.
  allHaplotypesUnavailable: boolean
  onAllHaplotypesChange: (enabled: boolean) => void
  onExplore: () => void
  isExtracting: boolean
  jobProgress: GfaidxJobProgress | null
  isProcessingGraph: boolean
  // The step a GFA being turned into a graph is at, e.g. "Parsing GFA... 40%".
  processingStep: string | null
  bedAnnotations: BedAnnotation[]
  selectedBedAnnotation: BedAnnotation | null
  onBedAnnotationsChange: (annotations: BedAnnotation[]) => void
  onSelectBedAnnotation: (annotation: BedAnnotation, flankBp: number) => void
  onOpenFile: () => void
  examples: QueryExample[]
  onRunExample: (example: QueryExample) => void
  // Set when a graph is already loaded, to go back to it.
  onBackToResults: (() => void) | null
}

function formatElapsedSeconds(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000)
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return minutes > 0 ? `${minutes}m ${seconds}s` : `${seconds}s`
}

// Keep queue terminology visible so users can distinguish waiting in the
// backend queue from gfaidx execution and result transfer.
function describeJobProgress(progress: GfaidxJobProgress): string {
  switch (progress.phase) {
    case 'SUBMITTING':
      return 'Submitting gfaidx job'
    case 'PENDING':
      return 'Waiting in backend queue'
    case 'RUNNING':
      return 'gfaidx is running'
    case 'COMPLETE':
      return 'Extraction complete'
    case 'DOWNLOADING':
      return 'Downloading extracted GFA'
    case 'PROCESSING':
      return 'Processing graph'
    case 'ERROR':
      return 'gfaidx job failed'
  }
}

// The page the app opens on: a graph, one field for a gene or a region, and
// examples to click. Everything else is folded away under Other settings.
export function StartPage({
  graphs,
  selectedGraphId,
  onSelectedGraphIdChange,
  supportsExtraction,
  selectedGraphIsLocal,
  graphListError,
  isLoadingGraphs,
  regionPaths,
  selectedRegionPathIndex,
  onSelectedRegionPathIndexChange,
  regionPathError,
  isLoadingRegionPaths,
  queryMode,
  onQueryModeChange,
  queryText,
  onQueryTextChange,
  nodeStart,
  onNodeStartChange,
  queryError,
  geneFlank,
  onGeneFlankChange,
  nodeMaxNodes,
  onNodeMaxNodesChange,
  regionMaxNodes,
  onRegionMaxNodesChange,
  regionHaplotypeGap,
  onRegionHaplotypeGapChange,
  withCoords,
  onWithCoordsChange,
  manualRegionReference,
  onManualRegionReferenceChange,
  allHaplotypes,
  allHaplotypesUnavailable,
  onAllHaplotypesChange,
  onExplore,
  isExtracting,
  jobProgress,
  isProcessingGraph,
  processingStep,
  bedAnnotations,
  selectedBedAnnotation,
  onBedAnnotationsChange,
  onSelectBedAnnotation,
  onOpenFile,
  examples,
  onRunExample,
  onBackToResults,
}: StartPageProps) {
  // The backend queue/gfaidx/download phases can each individually sit still
  // for a while - an elapsed-time readout at least confirms the request is
  // still being worked on rather than stuck.
  const isBusy = isExtracting || isProcessingGraph
  const [elapsedMs, setElapsedMs] = useState(0)
  useEffect(() => {
    if (!isBusy) {
      setElapsedMs(0)
      return
    }

    const startedAt = Date.now()
    setElapsedMs(0)
    const intervalId = window.setInterval(() => {
      setElapsedMs(Date.now() - startedAt)
    }, 250)

    return () => window.clearInterval(intervalId)
  }, [isBusy])

  const controlsDisabled =
    isBusy || isLoadingGraphs || graphs.length === 0 || !supportsExtraction
  const regionInputsDisabled = controlsDisabled || isLoadingRegionPaths
  const geneAssembly = geneAssemblyForTracks(
    regionPaths,
    selectedRegionPathIndex,
    selectedGraphId,
  )
  const neighborhoodSizeField = (
    <label className="start-setting">
      <span className="start-setting-name">Neighborhood size</span>
      <input
        className="control-input start-number"
        type="number"
        min="1"
        step="1"
        value={queryMode === 'node' ? nodeMaxNodes : regionMaxNodes}
        onChange={event =>
          (queryMode === 'node'
            ? onNodeMaxNodesChange
            : onRegionMaxNodesChange)(event.currentTarget.value)
        }
        disabled={controlsDisabled}
      />
      nodes
    </label>
  )

  return (
    <div className="start-page">
      <form
        className="start-card"
        onSubmit={event => {
          event.preventDefault()
          if (!regionInputsDisabled) onExplore()
        }}
      >
        <h2 className="start-title">Explore a pangenome region</h2>

        <div className="start-field">
          <label htmlFor="indexed-graph-select">Graph</label>
          <SearchSelect
            id="indexed-graph-select"
            items={graphs}
            selectedIndex={graphs.findIndex(
              graph => graph.id === selectedGraphId,
            )}
            getLabel={graphLabel}
            getSearchText={graphSearchText}
            onSelect={index => onSelectedGraphIdChange(graphs[index]!.id)}
            placeholder={
              isLoadingGraphs
                ? 'Loading graphs...'
                : graphs.length === 0
                  ? 'No graphs found'
                  : 'Choose a graph'
            }
            disabled={isLoadingGraphs || isBusy || graphs.length === 0}
          />
          {selectedGraphIsLocal ? (
            <div className="control-hint">
              This graph is loaded only in the browser. Queries need a graph
              from the backend.
            </div>
          ) : (
            graphListError && (
              <div className="control-error">{graphListError}</div>
            )
          )}
        </div>

        <div className="start-field">
          {queryMode === 'node' ? (
            <>
              <label htmlFor="query-input">Node ID</label>
              <input
                id="query-input"
                className="control-input"
                type="text"
                autoComplete="off"
                spellCheck={false}
                placeholder="e.g. 1042"
                value={nodeStart}
                onChange={event => onNodeStartChange(event.currentTarget.value)}
                disabled={controlsDisabled}
              />
            </>
          ) : (
            <>
              <label htmlFor="query-input">Gene or region</label>
              <GeneSearch
                id="query-input"
                assembly={geneAssembly}
                query={queryText}
                placeholder={QUERY_EXAMPLE_TEXT}
                disabled={regionInputsDisabled}
                onQueryChange={onQueryTextChange}
              />
            </>
          )}
          {queryError && <div className="control-error">{queryError}</div>}
          {regionPathError && (
            <div className="control-error">{regionPathError}</div>
          )}
        </div>

        {queryMode === 'region' && allHaplotypesUnavailable && (
          <div className="start-field">
            {neighborhoodSizeField}
            <div className="control-hint">
              Minigraph graphs have no haplotype paths, so the region is grown
              by its neighborhood, up to this many nodes.
            </div>
          </div>
        )}

        <details className="disclosure start-settings">
          <summary>Other settings</summary>
          <div className="start-settings-body">
            <div
              className="start-setting"
              role="radiogroup"
              aria-label="Search by"
            >
              <span className="start-setting-name">Search by</span>
              <label>
                <input
                  type="radio"
                  name="query-mode"
                  checked={queryMode === 'region'}
                  onChange={() => onQueryModeChange('region')}
                  disabled={controlsDisabled}
                />
                Gene or region
              </label>
              <label>
                <input
                  type="radio"
                  name="query-mode"
                  checked={queryMode === 'node'}
                  onChange={() => onQueryModeChange('node')}
                  disabled={controlsDisabled}
                />
                Node ID
                <HelpIcon
                  text={
                    'Grow a neighborhood outward from one node. Click a ' +
                    'node in the graph and choose "Use as Start Node" to ' +
                    'fill it in.'
                  }
                />
              </label>
            </div>

            {queryMode === 'node' ? (
              neighborhoodSizeField
            ) : (
              <>
                <label className="start-setting">
                  <span className="start-setting-name">
                    Flank around a gene
                  </span>
                  <input
                    className="control-input start-number"
                    type="number"
                    min="0"
                    step="1000"
                    value={geneFlank}
                    onChange={event =>
                      onGeneFlankChange(event.currentTarget.value)
                    }
                    disabled={controlsDisabled}
                  />
                  bp on each side
                </label>

                {!allHaplotypesUnavailable && (
                  <div
                    className="start-setting"
                    role="radiogroup"
                    aria-label="Haplotypes"
                  >
                    <span className="start-setting-name">Haplotypes</span>
                    <label>
                      <input
                        type="radio"
                        name="coordinate-region-mode"
                        checked={allHaplotypes}
                        onChange={() => onAllHaplotypesChange(true)}
                        disabled={controlsDisabled}
                      />
                      All that pass through
                    </label>
                    <label>
                      <input
                        type="radio"
                        name="coordinate-region-mode"
                        checked={!allHaplotypes}
                        onChange={() => onAllHaplotypesChange(false)}
                        disabled={controlsDisabled}
                      />
                      Nearby nodes only
                      <HelpIcon
                        text={
                          'A breadth-first neighborhood around the region, ' +
                          'up to a number of nodes, instead of every ' +
                          'haplotype through it.'
                        }
                      />
                    </label>
                  </div>
                )}
                {!allHaplotypesUnavailable &&
                  (allHaplotypes ? (
                    <label className="start-setting">
                      <span className="start-setting-name">
                        Split a haplotype
                      </span>
                      at gaps over
                      <input
                        className="control-input start-number"
                        type="text"
                        spellCheck={false}
                        value={regionHaplotypeGap}
                        placeholder={DEFAULT_HAPLOTYPE_GAP}
                        onChange={event =>
                          onRegionHaplotypeGapChange(event.currentTarget.value)
                        }
                        disabled={controlsDisabled}
                      />
                      <HelpIcon
                        text={
                          'In repeats, a haplotype can pass through the ' +
                          'region at distant places. It is split where more ' +
                          'than this much of its sequence lies between two ' +
                          'reference nodes of the region, and the part in ' +
                          `between is left out. Bases, or bp/kb/mb; default ${DEFAULT_HAPLOTYPE_GAP}, ` +
                          'at most 1mb.'
                        }
                      />
                    </label>
                  ) : (
                    neighborhoodSizeField
                  ))}

                {regionPaths.length > 0 ? (
                  <div className="start-setting">
                    <label
                      className="start-setting-name"
                      htmlFor="region-path-select"
                    >
                      Coordinates on
                    </label>
                    <SearchSelect
                      id="region-path-select"
                      items={regionPaths}
                      selectedIndex={selectedRegionPathIndex}
                      getLabel={trackLabel}
                      getSearchText={trackSearchText}
                      onSelect={onSelectedRegionPathIndexChange}
                      placeholder={
                        isLoadingRegionPaths
                          ? 'Loading coordinate tracks...'
                          : 'No coordinate tracks'
                      }
                      disabled={regionInputsDisabled}
                    />
                    <HelpIcon
                      text={
                        'The reference or haplotype a region is on, unless ' +
                        'the region names one itself, e.g. ' +
                        'CHM13#0#chr1:25,050,000-25,280,000.'
                      }
                    />
                  </div>
                ) : (
                  supportsExtraction &&
                  !isLoadingRegionPaths && (
                    <label className="start-setting">
                      <span className="start-setting-name">
                        Reference sample
                      </span>
                      <input
                        className="control-input"
                        type="text"
                        value={manualRegionReference}
                        onChange={event =>
                          onManualRegionReferenceChange(
                            event.currentTarget.value,
                          )
                        }
                        placeholder="optional"
                        disabled={controlsDisabled}
                      />
                      <HelpIcon
                        text={
                          'Which sample/haplotype defines the coordinates, ' +
                          "when the graph has more than one. Leave blank if there's " +
                          'no ambiguity.'
                        }
                      />
                    </label>
                  )
                )}
              </>
            )}

            <label className="start-setting">
              <input
                type="checkbox"
                checked={withCoords}
                onChange={event =>
                  onWithCoordsChange(event.currentTarget.checked)
                }
                disabled={controlsDisabled}
              />
              Add coordinates to the path names
            </label>

            {queryMode === 'region' && (
              <details
                className="disclosure"
                // Enter in the BED panel's own fields shouldn't run the query.
                onKeyDown={event => {
                  if (
                    event.key === 'Enter' &&
                    event.target instanceof HTMLInputElement
                  ) {
                    event.preventDefault()
                  }
                }}
              >
                <summary>Pick a region from a BED file</summary>
                <BedAnnotationPanel
                  annotations={bedAnnotations}
                  selectedAnnotation={selectedBedAnnotation}
                  onAnnotationsChange={onBedAnnotationsChange}
                  onSelectAnnotation={onSelectBedAnnotation}
                />
              </details>
            )}
          </div>
        </details>

        <div className="start-actions">
          <button
            type="submit"
            className="compute-button start-explore"
            disabled={regionInputsDisabled}
          >
            {isBusy ? 'Exploring...' : 'Explore'}
          </button>
          <button
            type="button"
            className="menu-button"
            onClick={onOpenFile}
            disabled={isBusy}
          >
            Open GFA file
          </button>
          <span className="start-drop-hint">or drop one on the page</span>
          {onBackToResults && !isBusy && (
            <button
              type="button"
              className="link-button"
              onClick={onBackToResults}
            >
              Back to the current graph
            </button>
          )}
        </div>

        {isBusy && (
          <div className="start-status" role="status" aria-live="polite">
            {processingStep ??
              (jobProgress ? describeJobProgress(jobProgress) : 'Processing graph')}{' '}
            ({formatElapsedSeconds(elapsedMs)})
            {jobProgress?.ticket && (
              <span className="start-status-ticket">
                Ticket: <code>{jobProgress.ticket}</code>
              </span>
            )}
          </div>
        )}

        {examples.length > 0 && (
          <div className="start-examples">
            <h3>Examples</h3>
            <ul>
              {examples.map(example => (
                <li key={example.title}>
                  <button
                    type="button"
                    className="start-example"
                    onClick={() => onRunExample(example)}
                    disabled={isBusy || isLoadingGraphs}
                  >
                    <span className="start-example-title">{example.title}</span>
                    <span className="start-example-region">
                      {example.region}
                    </span>
                    <span className="start-example-description">
                      {example.description}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </form>
    </div>
  )
}
