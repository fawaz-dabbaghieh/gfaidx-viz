import { useState, useEffect, useRef, useCallback, useMemo } from 'react'
import { GraphCanvas } from './components/GraphCanvas'
import { SyntenyView } from './components/SyntenyView'
import type { StructureHighlight } from './utils/syntenyLayout'
import type { SyntenySettings } from './utils/syntenyBlocks'
import { LengthDistribution } from './components/LengthDistribution'
import { DisplayControls } from './components/DisplayControls'
import { AdvancedControls } from './components/AdvancedControls'
import {
  SELECTION_INFO_PANEL_DEFAULT_WIDTH,
  SELECTION_INFO_PANEL_GAP,
  SELECTION_INFO_PANEL_MIN_WIDTH,
} from './components/SelectionInfoPanel'
import { PathsLegend } from './components/PathsLegend'
import type { PickedTraversal } from './components/BubbleTraversals'
import { BubblesPanel } from './components/BubblesPanel'
import { HaplotypesPanel } from './components/HaplotypesPanel'
import { StatsPanel } from './components/StatsPanel'
import { LayoutBar } from './components/LayoutBar'
import { StartPage, type QueryMode } from './components/StartPage'
import { DownloadGraphsDialog } from './components/DownloadGraphsDialog'
import { HeaderLinks } from './components/HeaderLinks'
import { HelpIcon } from './components/HelpIcon'
import { LoadErrorBanner } from './components/LoadErrorBanner'
import { ThemeToggle } from './components/ThemeToggle'
import {
  NodeStyleCsvPanel,
  type StylingFiles,
  stylingFileKind,
} from './components/NodeStyleCsvPanel'
import { BandageLayoutWorker } from './utils/BandageLayoutWorker'
import {
  findBubbles,
  releaseBubbleWorker,
  type BubbleSet,
} from './utils/bubbleGun'
import { releaseHalSyntenyWorker } from './utils/halSynteny'
import {
  type GeneHighlight,
  type GeneZoomRequest,
  cutOffSummary,
  geneGradient,
  geneInGraph,
  getGeneNodeMap,
} from './utils/geneNodes'
import { type FigureFormat, type FigureHandle, type FigureLegend } from './utils/figureExport'
import { HAPLOTYPE_SHARING_GRADIENT } from './utils/haplotypeSharingColor'
import {
  type ColorScaleName,
  DEFAULT_COLOR_SCALE,
  isColorScaleName,
} from './utils/colorScales'
import { RGFA_REFERENCE_COLOR, getRGFAMaxRank, rgfaRankGradient } from './utils/rgfaRank'
import {
  getWalkIndex,
  hasHaplotypesToCompare,
  noHaplotypesMessage,
} from './utils/walkIndex'
import { type FollowTarget, followPaths } from './utils/followPath'
import { parseGFAInSteps } from './utils/gfaParser'
import { convertGFAToGraph } from './utils/gfaConverter'
import {
  getPathsWithRepeatedSegments,
  pathHasRepeatedSegments,
  stripNodeOrientation,
} from './utils/displayGraph'
import { parseNodeStyleCsv, applyNodeStyleCsv } from './utils/nodeStyleCsv'
import { parseGeneTrackBed, type GeneRecord } from './utils/geneTrackBed'
import {
  BUILT_IN_GENE_SOURCES,
  builtInGeneSetForPath,
  defaultTrackIndex,
  loadBuiltInGenes,
  type GeneLocation,
} from './utils/builtInGenes'
import {
  EXAMPLE_FLANK_BP,
  EXAMPLE_GRAPH_ID,
  QUERY_EXAMPLES,
  type QueryExample,
} from './utils/exampleQuery'
import type { ParsedRegion } from './utils/regionText'
import { resolveQuery } from './utils/resolveQuery'
import {
  DEFAULT_HAPLOTYPE_GAP,
  gfaidxRegionCommand,
  gfaidxSubgraphCommand,
  haplotypeGapBases,
  haplotypeGapError,
  normalizeHaplotypeGap,
  serverSizeLimitMessage,
} from './utils/gfaidxCommand'
import { clampZoom } from './utils/zoom'
import {
  GfaidxResultTooLargeError,
  readBackendError,
  runGfaidxJob,
} from './api/gfaidx'
import type { GfaidxJobProgress } from './api/gfaidx'
import type {
  LayoutOptions,
  LayoutResult,
  ColorScheme,
  Graph,
  IndexedGraph,
  RegionPath,
  BedAnnotation,
} from './types'
import './App.css'

interface AppProps {
  // null briefly while AppLoader is respawning the worker after a Stop
  // Layout request - see onStopLayout.
  worker: BandageLayoutWorker | null
  // Terminates the current layout worker (cancelling anything in progress)
  // and replaces it with a fresh one, ready for the next computeLayout call.
  onStopLayout: () => Promise<void>
}

function getConfiguredBackendUrl(): string {
  return import.meta.env.VITE_BACKEND_URL || 'https://search.foldseek.com'
}

// Hidden for now: the deployed site should just point at the shared backend
// above without exposing a user-facing override control. The underlying
// localStorage override (see getDefaultBackendUrl) still works from devtools
// if a different backend is ever needed for testing; flip this back on to
// restore the visible control.
const SHOW_BACKEND_URL_CONTROL = false

function getDefaultBackendUrl(): string {
  // Host-mode development uses the Vite API proxy. Prefer that configured URL
  // over a stale LAN address saved by an earlier browser session.
  if (import.meta.env.VITE_PREFER_BACKEND_URL === 'true') {
    return getConfiguredBackendUrl()
  }

  return localStorage.getItem('backendUrl') || getConfiguredBackendUrl()
}

function normalizeBackendUrl(url: string): string {
  return url.trim().replace(/\/+$/, '')
}

function formatElapsedSeconds(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000)
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return minutes > 0 ? `${minutes}m ${seconds}s` : `${seconds}s`
}

// Resolves once the browser has painted, so a status set just before a long
// synchronous step is on screen while that step blocks the page. Hidden tabs
// get no animation frames, so a timer stands in for one.
function afterNextPaint(): Promise<void> {
  return new Promise(resolve => {
    const fallback = window.setTimeout(resolve, 100)
    requestAnimationFrame(() => {
      window.clearTimeout(fallback)
      window.setTimeout(resolve, 0)
    })
  })
}

// A step of turning a GFA into a graph, for the status shown meanwhile, and
// how far it is (0 to 1) when it can tell.
interface LoadStep {
  label: string
  fraction: number | null
}

function describeLoadStep(step: LoadStep | null): string | null {
  if (!step) return null
  return step.fraction === null
    ? `${step.label}...`
    : `${step.label}... ${Math.floor(step.fraction * 100)}%`
}

// A file's text, telling onProgress how much is read (0 to 1).
function readText(blob: Blob, onProgress: (fraction: number) => void): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onprogress = event => {
      if (event.lengthComputable) onProgress(event.loaded / event.total)
    }
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(new Error('Failed to read file'))
    reader.readAsText(blob)
  })
}

const LOCAL_GRAPH_ID_PREFIX = '__local_graph__:'

// Past this many nodes, force-directed layout (and especially linear layout
// with a reference path - see runReferencePathRelax) can take long enough,
// and use enough memory, that the browser tab can feel stuck. This doesn't
// block layout, just makes sure the user knows what they're getting into
// before waiting on it - they can always download the graph and lay it out
// with a desktop tool instead.
const LARGE_GRAPH_NODE_WARNING_THRESHOLD = 50000

// Graphs up to this many nodes are laid out as soon as they're loaded; larger
// ones wait for the user to press Compute Layout. 12,000 takes in the AMY1C
// example (10,638 nodes with the default haplotype gap).
const AUTO_LAYOUT_MAX_NODES = 12000
const NO_PATH_NAMES = new Set<string>()

// The canvas fills the graph section's width (minus the info panel) and the
// screen's height, less the page's header, the graph section's own header
// and padding, the toolbar above the graph and the layout bar under it. In
// Both, the graph and the Structure view split the width.
const MIN_CANVAS_WIDTH = 400
const MIN_BOTH_VIEW_WIDTH = 280
const MIN_CANVAS_HEIGHT = 480
const GRAPH_SECTION_CHROME_HEIGHT = 290

const CONTROL_TABS = [
  { id: 'display', label: 'Display' },
  { id: 'paths', label: 'Paths' },
  { id: 'bubbles', label: 'Bubbles' },
  { id: 'haplotypes', label: 'Haplotypes' },
  { id: 'advanced', label: 'Advanced' },
  { id: 'styling', label: 'Styling' },
] as const
type ControlTab = (typeof CONTROL_TABS)[number]['id']

// Matches the Go backend's gfaidxMaxNodes cap (gfaidx 2.1.0+): gfaidx
// reserves memory proportional to max_nodes up front, so the server rejects
// anything above this. Mirrored here so an over-large request fails fast
// client-side instead of waiting on a round trip to learn the same limit.
const GFAIDX_MAX_NODES = 1_000_000

// The layout engine parses node IDs as C++ ints for Linear Layout's node-ID
// order (see hasNumericNodeIds).
const INT32_MAX = 2_147_483_647
// A fixed empty list for a hidden gene track, so the memoized canvas isn't
// handed a new array (and re-rendered) on every App render.
const NO_GENES: GeneRecord[] = []
const WHOLE_GENE: ReadonlySet<string> = new Set(['gene'])

// Where the current graph came from: "key: value" lines for the download
// headers, a short title for the results page, and the haplotype gap (in
// bases) of an all-haplotypes query.
interface GraphOrigin {
  lines: string[]
  title?: string
  // The indexed graph a query ran on.
  graphId?: string
  haplotypeGapBp?: number | null
  // The Structure view's settings, for an example that needs its own.
  structureSettings?: SyntenySettings
}

function App({ worker, onStopLayout }: AppProps) {
  // The start page with the query, or the results page with the graph.
  const [page, setPage] = useState<'start' | 'results'>('start')
  const [layoutOptions, setLayoutOptions] = useState<LayoutOptions>({
    quality: 2,
    linearLayout: false,
    referencePathName: '',
    referencePathRelaxRounds: 4,
    componentSeparation: 15.0,
    aspectRatio: 1.5,
    nodeLengthPerMegabase: 2000.0,
    minimumNodeLength: 3.0,
    nodeSegmentLength: 5.0,
    edgeLength: 2.0,
  })
  // Set when a coordinate-region query's own path/walk couldn't be used as
  // the linear layout backbone (it repeats a segment), so the user knows why
  // Linear doesn't follow the region they asked for.
  const [linearLayoutFallbackWarning, setLinearLayoutFallbackWarning] =
    useState<string | null>(null)
  const [layoutResult, setLayoutResult] = useState<LayoutResult | null>(null)
  const [layoutError, setLayoutError] = useState<string | null>(null)
  // Snapshot of the options that actually produced layoutResult, distinct
  // from the live layoutOptions state: the coordinate ruler needs to know
  // what's really drawn, not what's pending in the controls until Redraw.
  const [appliedLayoutOptions, setAppliedLayoutOptions] =
    useState<LayoutOptions | null>(null)
  const [layoutDuration, setLayoutDuration] = useState<number | null>(null)
  const [isComputing, setIsComputing] = useState(false)
  // A single computeLayout() call has no way to report intermediate
  // progress (the WASM/FMMM computation is one opaque blocking call), so
  // this is the best available substitute: a live elapsed-time readout that
  // at least confirms the app is still working rather than stuck, especially
  // since a poorly-covering linear layout reference path can take a minute
  // or more (see runReferencePathRelax).
  const [layoutElapsedMs, setLayoutElapsedMs] = useState(0)
  const [fileMenuOpen, setFileMenuOpen] = useState(false)
  const [statsDialogOpen, setStatsDialogOpen] = useState(false)
  const [downloadGraphsOpen, setDownloadGraphsOpen] = useState(false)
  const [urlDialogOpen, setUrlDialogOpen] = useState(false)
  const [urlInput, setUrlInput] = useState('')
  const [loadingFile, setLoadingFile] = useState(false)
  // While a downloaded or opened GFA is being turned into a graph, which
  // blocks the page for a few seconds on a large one.
  const [processingGraph, setProcessingGraph] = useState(false)
  const [processingElapsedMs, setProcessingElapsedMs] = useState(0)
  const [loadStep, setLoadStep] = useState<LoadStep | null>(null)
  // Bumped by every load, so an older one still waiting to start gives way.
  const graphLoadIdRef = useRef(0)
  // Whether the layout worker has laid anything out since it started; a new
  // graph then gets a fresh worker (see loadGFA).
  const layoutWorkerUsedRef = useRef(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  // An extraction too large for the server or for display: its download link
  // (if it finished) and the gfaidx command to run it locally are shown only
  // while loadError is still that extraction's message.
  const [oversizedResult, setOversizedResult] = useState<{
    message: string
    downloadUrl: string | null
    command: string
  } | null>(null)
  const isOversizedResultShown =
    oversizedResult !== null && oversizedResult.message === loadError
  const oversizedResultUrl = isOversizedResultShown
    ? oversizedResult.downloadUrl
    : null
  const oversizedResultCommand = isOversizedResultShown
    ? oversizedResult.command
    : null
  const [currentGraph, setCurrentGraph] = useState<Graph | null>(null)
  // Bubbles are kept with the graph they were found in, so a newly loaded
  // graph never shows the previous one's.
  const [bubbleResult, setBubbleResult] = useState<{
    graph: Graph
    bubbles: BubbleSet
  } | null>(null)
  const currentBubbles =
    bubbleResult && bubbleResult.graph === currentGraph
      ? bubbleResult.bubbles
      : null
  // Index into currentBubbles.bubbles, highlighted in the graph from the
  // node info panel or the Bubbles tab; the tab also zooms to it.
  const [highlightedBubble, setHighlightedBubble] = useState<number | null>(
    null,
  )
  const [focusBubbleRequestId, setFocusBubbleRequestId] = useState(0)
  // A traversal through the highlighted bubble, picked in the Bubbles tab to
  // show its route.
  const [pickedTraversal, setPickedTraversal] =
    useState<PickedTraversal | null>(null)
  // The reference walk picked in the Haplotypes tab, if any.
  const [haplotypeReference, setHaplotypeReference] = useState<string | null>(
    null,
  )
  // The GFA file currentGraph was parsed from, kept only so "Download GFA"
  // can hand back exactly what was loaded rather than re-serializing the
  // parsed model (which could lose tags/fields it doesn't interpret). Only
  // used for browser-uploaded/URL-loaded graphs, which have no backend job to
  // re-fetch from; extraction results use currentGraphTicket instead. A file
  // (or downloaded Blob), not its text: the browser keeps that on disk or
  // outside the page's memory, where the text would be hundreds of MB for a
  // large graph.
  const [currentGraphGfaFile, setCurrentGraphGfaFile] = useState<Blob | null>(
    null,
  )
  // Ticket of the gfaidx job that produced currentGraph, when it came from a
  // backend extraction. The result stays fetchable from the backend by this
  // ticket, so "Download GFA" re-fetches it instead of holding a second copy
  // of (potentially large) GFA text in memory for the whole session.
  // Where currentGraph came from ("graph: …", "region: …", "method: …"),
  // written at the top of every table download.
  const [graphOrigin, setGraphOrigin] = useState<GraphOrigin>({ lines: [] })
  const [currentGraphTicket, setCurrentGraphTicket] = useState<string | null>(
    null,
  )
  const [downloadingGfa, setDownloadingGfa] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [isDarkMode, setIsDarkMode] = useState(() => {
    const saved = localStorage.getItem('darkMode')
    return saved !== null ? JSON.parse(saved) : true
  })
  const [colorScheme, setColorScheme] = useState<ColorScheme>('uniform')
  // The graph itself, its haplotypes' structure against the reference, or
  // both side by side.
  const [mainView, setMainView] = useState<'graph' | 'both' | 'structure'>('both')
  // The view last picked, which each new graph opens in, except one without
  // haplotypes to compare (an rGFA, no paths), which opens in Graph alone.
  const pickedViewRef = useRef<'graph' | 'both' | 'structure'>('both')
  // Both views stay mounted (one hidden) once the Structure view has been
  // shown for the current graph, so switching keeps each view's zoom, scroll
  // and settings. A new graph unmounts it until it is shown.
  const [structureOpened, setStructureOpened] = useState(false)
  // A path followed in the graph view (Paths tab), to see its direction.
  const [followedPathName, setFollowedPathName] = useState<string | null>(null)
  // One color scale for position along a gene or the reference (Genes color
  // scheme, Structure view), remembered like dark mode.
  const [colorScale, setColorScale] = useState<ColorScaleName>(() => {
    const saved = localStorage.getItem('colorScale')
    return isColorScaleName(saved) ? saved : DEFAULT_COLOR_SCALE
  })
  const [zoom, setZoom] = useState<number>(1)
  const [zoomRequestId, setZoomRequestId] = useState(0)
  const [displayZoom, setDisplayZoom] = useState<number>(1)
  const [nodeLocatorInput, setNodeLocatorInput] = useState('')
  const [nodeLocatorError, setNodeLocatorError] = useState<string | null>(null)
  const [focusNodeId, setFocusNodeId] = useState<string | null>(null)
  const [focusNodeRequestId, setFocusNodeRequestId] = useState(0)
  const [contigThickness, setContigThickness] = useState<number>(6)
  const [connectorThickness, setConnectorThickness] = useState<number>(3)
  const [drawLabels, setDrawLabels] = useState<boolean>(false)
  const [labelLengthThreshold, setLabelLengthThreshold] = useState<number>(0)
  const [drawPaths, setDrawPaths] = useState<boolean>(false)
  // Keep path visibility in the React layer so toggling paths never requires
  // recomputing the layout itself.
  const [selectedPathNames, setSelectedPathNames] = useState<string[]>([])
  // Feature C: paths toggled in the Paths legend to show a copy-number
  // track for, under the linear-layout ruler. Independent of
  // selectedPathNames (which drives path-colored edge overlays) since a
  // user may want the CN chart for a path without also drawing its edges.
  const [copyNumberPathNames, setCopyNumberPathNames] = useState<string[]>([])
  const [filterToSelectedPaths, setFilterToSelectedPaths] = useState(false)
  const [nodeColorOverrides, setNodeColorOverrides] = useState<
    Record<string, string>
  >({})
  // Kept separate from nodeColorOverrides/above (rather than merged into one
  // map with provenance tracking) so a CSV load/clear can never disturb
  // path-sourced colors: the two maps are only combined at render time in
  // GraphCanvas, with the CSV taking precedence on any node both cover.
  const [csvColorOverrides, setCsvColorOverrides] = useState<
    Record<string, string>
  >({})
  const [csvLabelOverrides, setCsvLabelOverrides] = useState<
    Record<string, string>
  >({})
  const [csvNodeMetadata, setCsvNodeMetadata] = useState<
    Record<string, Record<string, string>>
  >({})
  // Summary info for the styling panel (headers/separator/match counts/
  // category legend) - kept distinct from the override maps above so the
  // panel can render its own UI without re-deriving this from the raw CSV.
  const [nodeStyleCsvInfo, setNodeStyleCsvInfo] = useState<{
    headers: string[]
    separator: '\t' | ','
    matchedNodes: number
    unmatchedRows: number[]
    categoryColours: Record<string, string>
  } | null>(null)
  // Feature B (gene track): raw parsed BED records, unfiltered - the match
  // against the active reference path's sequenceName happens in GraphCanvas,
  // since that's where referencePathCoordinates (and therefore which
  // reference is even active) already lives.
  const [geneTrackAnnotations, setGeneTrackAnnotations] = useState<
    GeneRecord[]
  >([])
  const [geneTrackFileName, setGeneTrackFileName] = useState<string | null>(
    null,
  )
  const [showGeneTrack, setShowGeneTrack] = useState(true)
  // The shipped genes for the drawn reference's chromosome (see
  // builtInGeneSet below); unused while a user BED is loaded.
  const [builtInGenes, setBuiltInGenes] = useState<GeneRecord[]>([])
  const [indexedGraphs, setIndexedGraphs] = useState<IndexedGraph[]>([])
  const [selectedIndexedGraph, setSelectedIndexedGraph] = useState('')
  const [localGraphOption, setLocalGraphOption] =
    useState<IndexedGraph | null>(null)
  const [isLoadingIndexedGraphs, setIsLoadingIndexedGraphs] = useState(false)
  const [indexedGraphError, setIndexedGraphError] = useState<string | null>(null)
  const [regionPaths, setRegionPaths] = useState<RegionPath[]>([])
  // The graph regionPaths were loaded for, so an example waits for its own
  // graph's tracks.
  const [regionPathsGraphId, setRegionPathsGraphId] = useState('')
  const [selectedRegionPathIndex, setSelectedRegionPathIndex] = useState(0)
  const [isLoadingRegionPaths, setIsLoadingRegionPaths] = useState(false)
  const [regionPathError, setRegionPathError] = useState<string | null>(null)
  const [queryMode, setQueryMode] = useState<QueryMode>('region')
  // The start page's search text: a gene or a region.
  const [queryText, setQueryText] = useState('')
  // The gene suggestion picked for queryText, if it came from one.
  const [queryGene, setQueryGene] = useState<GeneLocation | null>(null)
  const [queryError, setQueryError] = useState<string | null>(null)
  const [geneFlank, setGeneFlank] = useState(String(EXAMPLE_FLANK_BP))
  // An example waiting for its graph's coordinate tracks before it runs.
  const [pendingExample, setPendingExample] = useState<QueryExample | null>(null)
  const [subgraphStartNode, setSubgraphStartNode] = useState('')
  const [subgraphMaxNodes, setSubgraphMaxNodes] = useState('200')
  const [regionMaxNodes, setRegionMaxNodes] = useState('200')
  const [regionHaplotypeGap, setRegionHaplotypeGap] = useState(DEFAULT_HAPLOTYPE_GAP)
  const [extractionWithCoords, setExtractionWithCoords] = useState(true)
  const [extractAllHaplotypes, setExtractAllHaplotypes] = useState(true)
  // The reference sample for a graph without coordinate tracks.
  const [manualRegionReference, setManualRegionReference] = useState('')
  const [gfaidxJobProgress, setGfaidxJobProgress] =
    useState<GfaidxJobProgress | null>(null)
  const gfaidxJobAbortController = useRef<AbortController | null>(null)
  const [controlTab, setControlTab] = useState<ControlTab>('display')
  // The More options section under the graph, which holds the tabs.
  const [moreOptionsOpen, setMoreOptionsOpen] = useState(false)
  const [bedAnnotations, setBedAnnotations] = useState<BedAnnotation[]>([])
  const [selectedBedAnnotation, setSelectedBedAnnotation] =
    useState<BedAnnotation | null>(null)
  const [backendUrl, setBackendUrl] = useState(getDefaultBackendUrl)
  const [backendUrlInput, setBackendUrlInput] = useState(getDefaultBackendUrl)
  const isExtractingSubgraph = gfaidxJobProgress !== null

  const graphSelectionOptions = useMemo(() => {
    if (!localGraphOption) return indexedGraphs

    return [
      localGraphOption,
      ...indexedGraphs.filter(graph => graph.id !== localGraphOption.id),
    ]
  }, [indexedGraphs, localGraphOption])

  const selectedGraphSupportsExtraction = useMemo(
    () => indexedGraphs.some(graph => graph.id === selectedIndexedGraph),
    [indexedGraphs, selectedIndexedGraph],
  )

  const selectedGraphIsLocal =
    localGraphOption?.id === selectedIndexedGraph

  // Drop any stale selections from a previous graph load and preserve the
  // current graph's path ordering for the selector.
  const visiblePathNames = useMemo(() => {
    if (!currentGraph?.paths) return []

    const availablePathNames = new Set(currentGraph.paths.map(path => path.name))
    return selectedPathNames.filter(pathName => availablePathNames.has(pathName))
  }, [currentGraph?.paths, selectedPathNames])

  const visiblePathNameSet = useMemo(
    () => new Set(visiblePathNames),
    [visiblePathNames],
  )

  const handleControlZoomChange = useCallback((nextZoom: number) => {
    const clampedZoom = clampZoom(nextZoom)
    setZoom(clampedZoom)
    setZoomRequestId(currentId => currentId + 1)
    setDisplayZoom(clampedZoom)
  }, [])

  const handleCanvasZoomChange = useCallback((nextZoom: number) => {
    setDisplayZoom(clampZoom(nextZoom))
  }, [])

  // Bubble detection takes milliseconds in its own worker, so it runs on
  // every graph as soon as it is loaded.
  useEffect(() => {
    setHighlightedBubble(null)
    setPickedTraversal(null)
    setHaplotypeReference(null)
    if (!currentGraph) return
    let current = true
    findBubbles(currentGraph)
      .then(bubbles => {
        if (current) setBubbleResult({ graph: currentGraph, bubbles })
      })
      .catch(error => {
        if (current) {
          setLoadError(
            `Bubble detection failed: ${error instanceof Error ? error.message : String(error)}`,
          )
        }
      })
    return () => {
      current = false
    }
  }, [currentGraph])

  // Highlights a bubble and zooms to it; null clears the highlight.
  const handleHighlightBubble = useCallback((bubbleIndex: number | null) => {
    setHighlightedBubble(bubbleIndex)
    setPickedTraversal(null)
    if (bubbleIndex !== null) setFocusBubbleRequestId(id => id + 1)
  }, [])

  const handleShowBubble = useCallback(
    (bubbleIndex: number) =>
      handleHighlightBubble(
        highlightedBubble === bubbleIndex ? null : bubbleIndex,
      ),
    [handleHighlightBubble, highlightedBubble],
  )

  const handleLocateNode = useCallback(() => {
    const query = nodeLocatorInput.trim()
    if (!query) {
      setNodeLocatorError('Enter a node ID')
      return
    }

    if (!currentGraph || !layoutResult) {
      setNodeLocatorError('Load and lay out a graph first')
      return
    }

    const normalizedQuery = stripNodeOrientation(query)
    const matchingNode =
      currentGraph.nodes.find(
        node => node.id === query || node.name === query,
      ) ??
      currentGraph.nodes.find(
        node => stripNodeOrientation(node.id) === normalizedQuery,
      )

    if (!matchingNode) {
      setNodeLocatorError(`Node "${query}" is not in the current graph`)
      return
    }

    setNodeLocatorError(null)
    setFocusNodeId(matchingNode.id)
    setFocusNodeRequestId(currentId => currentId + 1)
  }, [currentGraph, layoutResult, nodeLocatorInput])

  const handleApplyBackendUrl = useCallback(() => {
    const nextBackendUrl = normalizeBackendUrl(backendUrlInput)
    if (!nextBackendUrl) return

    localStorage.setItem('backendUrl', nextBackendUrl)
    setBackendUrl(nextBackendUrl)
  }, [backendUrlInput])

  const handleResetBackendUrl = useCallback(() => {
    const defaultBackendUrl = normalizeBackendUrl(getConfiguredBackendUrl())

    localStorage.removeItem('backendUrl')
    setBackendUrl(defaultBackendUrl)
    setBackendUrlInput(defaultBackendUrl)
  }, [])

  useEffect(() => {
    let cancelled = false

    const loadIndexedGraphs = async () => {
      try {
        setIsLoadingIndexedGraphs(true)
        setIndexedGraphError(null)

        const response = await fetch(`${backendUrl}/api/gfaidx/graphs`)
        if (!response.ok) {
          const errorText = await readBackendError(response)
          throw new Error(errorText || `Backend returned HTTP ${response.status}`)
        }

        const graphs = (await response.json()) as IndexedGraph[]
        if (cancelled) return

        setIndexedGraphs(graphs)
        setSelectedIndexedGraph(currentGraphId => {
          if (currentGraphId.startsWith(LOCAL_GRAPH_ID_PREFIX)) {
            return currentGraphId
          }

          if (graphs.some(graph => graph.id === currentGraphId)) {
            return currentGraphId
          }

          // The example query's graph, so the app opens ready to run it.
          if (graphs.some(graph => graph.id === EXAMPLE_GRAPH_ID)) {
            return EXAMPLE_GRAPH_ID
          }

          return graphs[0]?.id ?? ''
        })
      } catch (error) {
        if (cancelled) return

        const message =
          error instanceof Error ? error.message : 'Failed to load graph list'
        setIndexedGraphError(message)
        setIndexedGraphs([])
        setSelectedIndexedGraph(currentGraphId =>
          currentGraphId.startsWith(LOCAL_GRAPH_ID_PREFIX)
            ? currentGraphId
            : '',
        )
      } finally {
        if (!cancelled) {
          setIsLoadingIndexedGraphs(false)
        }
      }
    }

    loadIndexedGraphs()

    return () => {
      cancelled = true
    }
  }, [backendUrl])

  useEffect(() => {
    let cancelled = false

    const loadRegionPaths = async () => {
      if (!selectedIndexedGraph || !selectedGraphSupportsExtraction) {
        setIsLoadingRegionPaths(false)
        setRegionPathError(null)
        setRegionPaths([])
        setRegionPathsGraphId('')
        setSelectedRegionPathIndex(0)
        setManualRegionReference('')
        return
      }

      try {
        setIsLoadingRegionPaths(true)
        setRegionPathError(null)
        setRegionPaths([])
        setRegionPathsGraphId('')
        setSelectedRegionPathIndex(0)
        setManualRegionReference('')

        const response = await fetch(
          `${backendUrl}/api/gfaidx/graphs/${encodeURIComponent(
            selectedIndexedGraph,
          )}/region-paths`,
        )
        if (!response.ok) {
          const errorText = await readBackendError(response)
          throw new Error(errorText || `Backend returned HTTP ${response.status}`)
        }

        const paths = (await response.json()) as RegionPath[]
        if (cancelled) return

        setRegionPaths(paths)
        setRegionPathsGraphId(selectedIndexedGraph)
        setSelectedRegionPathIndex(defaultTrackIndex(paths, selectedIndexedGraph))
      } catch (error) {
        if (cancelled) return

        const message =
          error instanceof Error
            ? error.message
            : 'Failed to load coordinate tracks'
        setRegionPathError(message)
        setRegionPaths([])
        setSelectedRegionPathIndex(0)
      } finally {
        if (!cancelled) {
          setIsLoadingRegionPaths(false)
        }
      }
    }

    loadRegionPaths()

    return () => {
      cancelled = true
    }
  }, [backendUrl, selectedGraphSupportsExtraction, selectedIndexedGraph])

  const handleBedAnnotationsChange = useCallback(
    (annotations: BedAnnotation[]) => {
      setBedAnnotations(annotations)
      setSelectedBedAnnotation(null)
    },
    [],
  )

  const handleSelectBedAnnotation = useCallback(
    (annotation: BedAnnotation, flankBp: number) => {
      if (
        !annotation.chromosome ||
        annotation.start === null ||
        annotation.end === null ||
        annotation.end <= annotation.start
      ) {
        setLoadError(
          'Choose valid chromosome, start, and end columns before using this annotation.',
        )
        return
      }

      const normalizeName = (name: string) =>
        name.trim().toLowerCase().replace(/^chr/, '')
      const annotationChromosome = normalizeName(annotation.chromosome)
      const matchingRegionPathIndex = regionPaths.findIndex(regionPath => {
        const sequence = normalizeName(regionPath.sequence)
        const label = normalizeName(regionPath.label)

        return (
          sequence === annotationChromosome ||
          label === annotationChromosome ||
          label.includes(annotation.chromosome.trim().toLowerCase())
        )
      })
      const matchingRegionPath =
        matchingRegionPathIndex >= 0
          ? regionPaths[matchingRegionPathIndex]
          : undefined
      const flankedStart = Math.max(
        matchingRegionPath?.start ?? 0,
        annotation.start - flankBp,
      )
      // As above: a null path end means there's nothing to clamp against.
      const flankedEnd =
        matchingRegionPath && matchingRegionPath.end !== null
          ? Math.min(matchingRegionPath.end, annotation.end + flankBp)
          : annotation.end + flankBp

      // The region goes into the search field, on the matching track.
      setSelectedBedAnnotation(annotation)
      if (matchingRegionPath) setSelectedRegionPathIndex(matchingRegionPathIndex)
      setQueryText(
        `${matchingRegionPath?.sequence ?? annotation.chromosome}:${flankedStart}-${flankedEnd}`,
      )
      setQueryError(null)
      setLoadError(null)
    },
    [regionPaths],
  )

  // Handle loading GFA from text
  const loadGFA = useCallback(
    async (
      // An opened or downloaded file, or the text of a backend extraction.
      gfa: string | Blob,
      filename: string,
      source: 'browser' | 'backend-extraction' = 'browser',
      ticket?: string,
      // A gfaidx "With Coordinates" result, whose P-line names carry
      // coordinate ranges. Uploaded files are only trusted with PanSN names
      // whose range matches the path's length; other extractions never.
      withCoords: boolean = false,
      // Only set for a coordinate-region extraction: identifies the
      // path/walk the user actually queried, so it can become the linear
      // layout backbone automatically instead of forcing another manual
      // step to re-select what was just asked for.
      regionQuery?: { reference: string; sequence: string },
      // Where the graph came from, as "key: value" lines for the download
      // headers (an uploaded file by default), and the haplotype gap of an
      // all-haplotypes query.
      origin: GraphOrigin = { lines: [`file: ${filename}`] },
    ) => {
      const loadId = ++graphLoadIdRef.current
      setLoadingFile(true)
      setLoadError(null)
      setLinearLayoutFallbackWarning(null)
      setProcessingGraph(true)
      // The previous graph, and everything made from it, is dropped before
      // the new one is built, so the two are never held at once.
      setCurrentGraph(null)
      setStructureOpened(false)
      setFollowedPathName(null)
      setCurrentGraphGfaFile(null)
      setLayoutResult(null)
      setBubbleResult(null)
      // Both workers keep their WebAssembly memory at the size the largest
      // graph so far needed; fresh ones start small (and start fast).
      releaseBubbleWorker()
      releaseHalSyntenyWorker()
      if (layoutWorkerUsedRef.current) {
        layoutWorkerUsedRef.current = false
        requestIdRef.current++
        setIsComputing(false)
        void onStopLayout()
      }
      // Lets the status be drawn before parsing blocks the page.
      await afterNextPaint()
      // A newer load ends this one at its next step.
      const isCurrent = () => loadId === graphLoadIdRef.current
      if (!isCurrent()) return

      try {
        let text: string
        if (typeof gfa === 'string') {
          text = gfa
        } else {
          setLoadStep({ label: 'Reading file', fraction: 0 })
          text = await readText(gfa, fraction => {
            if (isCurrent()) setLoadStep({ label: 'Reading file', fraction })
          })
          if (!isCurrent()) return
        }
        setLoadStep({ label: 'Parsing GFA', fraction: 0 })
        const gfaGraph = await parseGFAInSteps(text, async fraction => {
          if (!isCurrent()) throw new Error('A newer graph is loading')
          setLoadStep({ label: 'Parsing GFA', fraction })
          await afterNextPaint()
        })
        setLoadStep({ label: 'Building graph', fraction: null })
        await afterNextPaint()
        if (!isCurrent()) return
        const graph = convertGFAToGraph(
          gfaGraph,
          filename,
          withCoords ? 'any' : source === 'browser' ? 'panSN' : 'none',
        )
        // Built here, so its wait is shown too; the views then find it
        // ready (it is kept per graph).
        if (graph.paths) {
          setLoadStep({ label: 'Indexing haplotype walks', fraction: null })
          await afterNextPaint()
          if (!isCurrent()) return
          getWalkIndex(graph)
        }

        if (source === 'browser') {
          const localGraphId = `${LOCAL_GRAPH_ID_PREFIX}${filename}`
          setLocalGraphOption({
            id: localGraphId,
            name: `${filename} (local, not indexed)`,
            description:
              'Loaded in the browser without backend-accessible index files',
          })
          setSelectedIndexedGraph(localGraphId)
        } else {
          setLocalGraphOption(null)
        }

        setCurrentGraph(graph)
        setMainView(hasHaplotypesToCompare(graph) ? pickedViewRef.current : 'graph')
        setPage('results')
        // Extraction results are re-downloadable by ticket, so there's no
        // need to also keep the file around; uploaded/URL files have no
        // backend copy to fall back on, so those are kept.
        setCurrentGraphGfaFile(
          ticket ? null : typeof gfa === 'string' ? new Blob([gfa]) : gfa,
        )
        setCurrentGraphTicket(ticket ?? null)
        setGraphOrigin(origin)
        setColorScheme('uniform')
        setDrawLabels(false)

        // rGFA region paths come back as one full PanSN sequence name with no
        // reference (e.g. "GRCh38#0#chr1"), which is exactly the name of the
        // path synthesized from the segments' SN/SO tags. PGGB P-lines add
        // the extracted range to that name ("CHM13#0#chr1:103691893-...").
        const queriedPath = regionQuery
          ? graph.paths?.find(
              path =>
                path.name === regionQuery.sequence ||
                (path.recordType === 'P' &&
                  path.walk !== undefined &&
                  path.name ===
                    `${regionQuery.sequence}:${path.walk.sequenceStart}-${path.walk.sequenceEnd}`) ||
                (path.walk?.sequenceName === regionQuery.sequence &&
                  (!regionQuery.reference ||
                    path.walk?.sampleName === regionQuery.reference)),
            )
          : undefined
        const queriedPathRepeats =
          queriedPath !== undefined && pathHasRepeatedSegments(queriedPath.nodeIds)

        if (queriedPath && queriedPathRepeats) {
          setLinearLayoutFallbackWarning(
            `Couldn't use "${queriedPath.name}" as the reference for Linear ` +
              'because it repeats a segment (it contains a loop).',
          )
        }

        // A new graph is drawn force-directed first. Linear layout and path
        // display both key off path names from the previous graph, which
        // almost never exist in a newly loaded one - except right after a
        // coordinate-region query, where the queried path is a natural
        // reference for Linear as long as it isn't a loop.
        setLayoutOptions(current => ({
          ...current,
          linearLayout: false,
          referencePathName:
            queriedPath && !queriedPathRepeats ? queriedPath.name : '',
        }))
        setDrawPaths(false)
        setFileMenuOpen(false)
        // Both are keyed by node identity (CSV) or reference sequence name
        // (gene track) from the *previous* graph - carrying them over could
        // silently mis-apply to a same-shaped but different new graph rather
        // than just doing nothing, which is worse than clearing them.
        setCsvColorOverrides({})
        setCsvLabelOverrides({})
        setCsvNodeMetadata({})
        setNodeStyleCsvInfo(null)
        setGeneTrackAnnotations([])
        setGeneTrackFileName(null)
      } catch (error) {
        if (!isCurrent()) return
        console.error('Failed to parse GFA:', error)
        setLoadError(
          error instanceof Error ? error.message : 'Failed to parse GFA file',
        )
      } finally {
        if (isCurrent()) {
          setLoadingFile(false)
          setProcessingGraph(false)
          setLoadStep(null)
        }
      }
    },
    [onStopLayout],
  )

  // Large downloads (e.g. a FASTA of every haplotype) come as chunks, so they
  // are never joined into one string.
  const saveGfaTextAsFile = useCallback(
    (content: string | Blob | string[], filename: string) => {
      const blob = new Blob(Array.isArray(content) ? content : [content], {
        type: 'text/plain;charset=utf-8',
      })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = filename
      document.body.appendChild(link)
      link.click()
      document.body.removeChild(link)
      URL.revokeObjectURL(url)
    },
    [],
  )

  // Extraction results are re-fetched from the backend by ticket rather than
  // re-serialized from a client-held copy - the backend's result endpoint
  // serves the file inline (not as an attachment) and lives on a different
  // origin than the GitHub Pages frontend, so the browser's `download`
  // attribute can't apply to a direct link to it; fetching the bytes
  // ourselves and handing them to a blob: link sidesteps both problems.
  const handleDownloadGfa = useCallback(async () => {
    if (!currentGraph) return

    const filename = currentGraph.name.endsWith('.gfa')
      ? currentGraph.name
      : `${currentGraph.name}.gfa`

    if (currentGraphTicket) {
      try {
        setDownloadingGfa(true)
        // ?download=true: the backend (gfaidx 2.1.0+) now refuses results
        // over its display limit (200MB default) on a plain fetch, so the
        // frontend doesn't load something too large to render - but this
        // button's whole purpose is handing the user the raw file regardless
        // of size, which is exactly what that flag is for.
        const resultUrl = `${backendUrl}/api/result/gfaidx/${encodeURIComponent(
          currentGraphTicket,
        )}?download=true`
        const response = await fetch(resultUrl)
        if (!response.ok) {
          throw new Error(await readBackendError(response))
        }
        saveGfaTextAsFile(await response.text(), filename)
      } catch (error) {
        setLoadError(
          error instanceof Error
            ? error.message
            : 'Failed to download GFA from the backend',
        )
      } finally {
        setDownloadingGfa(false)
      }
      return
    }

    if (currentGraphGfaFile !== null) {
      saveGfaTextAsFile(currentGraphGfaFile, filename)
    }
  }, [
    backendUrl,
    currentGraph,
    currentGraphGfaFile,
    currentGraphTicket,
    saveGfaTextAsFile,
  ])

  // Stop polling when this visualizer is unmounted. Clearing the ref first
  // also prevents the in-flight request from updating an unmounted component.
  useEffect(() => {
    return () => {
      const controller = gfaidxJobAbortController.current
      gfaidxJobAbortController.current = null
      controller?.abort()
    }
  }, [])

  // All gfaidx queries use the Go backend's existing queue contract: submit a
  // job, poll its ticket, then retrieve the completed GFA result.
  const runBackendExtraction = useCallback(
    async (submissionPath: string, payload: unknown) => {
      gfaidxJobAbortController.current?.abort()
      const controller = new AbortController()
      gfaidxJobAbortController.current = controller

      try {
        const result = await runGfaidxJob({
          backendUrl,
          submissionPath,
          payload,
          signal: controller.signal,
          onProgress: setGfaidxJobProgress,
        })
        // Turning the download into a graph comes next; the caller clears
        // this once it has (finishGraphProcessing).
        if (gfaidxJobAbortController.current === controller) {
          setGfaidxJobProgress({ phase: 'PROCESSING', ticket: result.ticket })
        }
        return result
      } catch (error) {
        if (gfaidxJobAbortController.current === controller) {
          setGfaidxJobProgress(null)
        }
        throw error
      } finally {
        if (gfaidxJobAbortController.current === controller) {
          gfaidxJobAbortController.current = null
        }
      }
    },
    [backendUrl],
  )

  // Ends a query's PROCESSING phase, unless another query has started since.
  const finishGraphProcessing = useCallback(() => {
    setGfaidxJobProgress(progress =>
      progress?.phase === 'PROCESSING' ? null : progress,
    )
  }, [])

  // Handle loading from URL
  const handleLoadFromURL = useCallback(async () => {
    if (!urlInput.trim()) return

    try {
      setLoadingFile(true)
      setLoadError(null)

      const response = await fetch(urlInput)
      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`)
      }

      const filename = urlInput.split('/').pop() || 'URL Graph'
      await loadGFA(await response.blob(), filename, 'browser', undefined, false, undefined, {
        lines: [`url: ${urlInput}`],
      })
      setUrlDialogOpen(false)
      setUrlInput('')
    } catch (error) {
      console.error('Failed to load from URL:', error)
      setLoadError(
        error instanceof Error ? error.message : 'Failed to load from URL',
      )
    } finally {
      setLoadingFile(false)
    }
  }, [urlInput, loadGFA])

  // Ask the backend to run gfaidx against a whitelisted indexed graph, then feed
  // the returned GFA text through the same parser used for uploaded files.
  const handleExtractSubgraph = useCallback(async () => {
    const startNode = subgraphStartNode.trim()
    const maxNodes = Number(subgraphMaxNodes)

    if (!selectedIndexedGraph || !selectedGraphSupportsExtraction) {
      setLoadError('Choose an indexed graph before extracting a subgraph')
      return
    }

    if (!startNode) {
      setLoadError('Enter a start node ID before extracting a subgraph')
      return
    }

    if (
      !Number.isInteger(maxNodes) ||
      maxNodes < 1 ||
      maxNodes > GFAIDX_MAX_NODES
    ) {
      setLoadError(
        `Neighborhood size must be between 1 and ${GFAIDX_MAX_NODES.toLocaleString()}`,
      )
      return
    }

    try {
      setLoadError(null)

      const { gfaText, ticket } = await runBackendExtraction(
        '/api/ticket/gfaidx/subgraph',
        {
          graph_id: selectedIndexedGraph,
          start_node: startNode,
          max_nodes: maxNodes,
          with_coords: extractionWithCoords,
        },
      )
      const coordinateSuffix = extractionWithCoords ? '_with_coords' : ''
      await loadGFA(
        gfaText,
        `${selectedIndexedGraph}_${startNode}_${maxNodes}_nodes${coordinateSuffix}.gfa`,
        'backend-extraction',
        ticket,
        extractionWithCoords,
        undefined,
        {
          title: `Node ${startNode}, ${maxNodes.toLocaleString()} nodes around it`,
          graphId: selectedIndexedGraph,
          lines: [
            `graph: ${selectedIndexedGraph}`,
            `start node: ${startNode}`,
            `method: BFS, max nodes ${maxNodes}`,
            `with coordinates: ${extractionWithCoords ? 'yes' : 'no'}`,
          ],
        },
      )
      finishGraphProcessing()
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return

      const errorMessage =
        error instanceof Error ? error.message : 'Failed to extract subgraph'
      const sizeLimitMessage = serverSizeLimitMessage(errorMessage)
      const message = sizeLimitMessage ?? errorMessage
      if (error instanceof GfaidxResultTooLargeError || sizeLimitMessage) {
        setOversizedResult({
          message,
          downloadUrl:
            error instanceof GfaidxResultTooLargeError ? error.downloadUrl : null,
          command: gfaidxSubgraphCommand({
            graphId: selectedIndexedGraph,
            startNode,
            maxNodes,
            withCoords: extractionWithCoords,
          }),
        })
      }
      setLoadError(message)
    }
  }, [
    extractionWithCoords,
    finishGraphProcessing,
    loadGFA,
    runBackendExtraction,
    selectedGraphSupportsExtraction,
    selectedIndexedGraph,
    subgraphMaxNodes,
    subgraphStartNode,
  ])

  // A track gfaidx builds from an rGFA's segment tags (SN/SO; source "S",
  // e.g. minigraph) has no haplotype paths behind it, so "All Haplotypes"
  // would return only the reference segments: such tracks are always
  // queried with BFS, while the choice is kept for the other graphs.
  const regionTrackIsRGFA =
    regionPaths[selectedRegionPathIndex]?.source === 'S'
  const regionAllHaplotypes = extractAllHaplotypes && !regionTrackIsRGFA

  // Runs a region query; label names what was searched for (a gene), if
  // anything beyond the region itself.
  const handleExtractRegion = useCallback(
    async (
      region: ParsedRegion,
      label: string | null,
      structureSettings?: SyntenySettings,
    ) => {
      const selectedRegionPath =
        region.trackIndex === null ? undefined : regionPaths[region.trackIndex]
      const reference = selectedRegionPath?.reference ?? manualRegionReference.trim()
      const { sequence, start, end } = region
      const maxNodes = Number(regionMaxNodes)
      const haplotypeGap = normalizeHaplotypeGap(regionHaplotypeGap)
      // See regionTrackIsRGFA.
      const allHaplotypes = extractAllHaplotypes && selectedRegionPath?.source !== 'S'

      if (!selectedIndexedGraph || !selectedGraphSupportsExtraction) {
        setLoadError('Choose an indexed graph before extracting a region')
        return
      }

      if (
        !allHaplotypes &&
        (!Number.isInteger(maxNodes) ||
          maxNodes < 1 ||
          maxNodes > GFAIDX_MAX_NODES)
      ) {
        setLoadError(
          `Neighborhood size must be between 1 and ${GFAIDX_MAX_NODES.toLocaleString()}`,
        )
        return
      }

      const gapError = allHaplotypes ? haplotypeGapError(haplotypeGap) : null
      if (gapError) {
        setLoadError(gapError)
        return
      }

      try {
        setLoadError(null)

        const { gfaText, ticket } = await runBackendExtraction(
          '/api/ticket/gfaidx/region',
          {
            graph_id: selectedIndexedGraph,
            reference,
            sequence,
            start,
            end,
            max_nodes: allHaplotypes ? undefined : maxNodes,
            with_coords: extractionWithCoords,
            all_haplotypes: allHaplotypes,
            haplotype_gap: allHaplotypes ? haplotypeGap : undefined,
          },
        )
        const referencePrefix = reference
          ? `${reference}_`
          : ''
        const modeSuffix = allHaplotypes ? '_all_haplotypes' : ''
        const coordinateSuffix = extractionWithCoords ? '_with_coords' : ''
        await loadGFA(
          gfaText,
          `${selectedIndexedGraph}_${referencePrefix}${sequence}_${start}_${end}${modeSuffix}${coordinateSuffix}.gfa`,
          'backend-extraction',
          ticket,
          extractionWithCoords,
          { reference, sequence },
          {
            lines: [
              `graph: ${selectedIndexedGraph}`,
              `region: ${reference ? `${reference} ` : ''}${sequence}:${start}-${end}`,
              allHaplotypes
                ? `method: all haplotypes, haplotype gap ${haplotypeGap}`
                : `method: BFS, max nodes ${maxNodes}`,
              `with coordinates: ${extractionWithCoords ? 'yes' : 'no'}`,
            ],
            title: `${label ? `${label} · ` : ''}${sequence}:${start.toLocaleString()}-${end.toLocaleString()}`,
            graphId: selectedIndexedGraph,
            haplotypeGapBp: allHaplotypes
              ? haplotypeGapBases(haplotypeGap)
              : null,
            structureSettings,
          },
        )
        finishGraphProcessing()
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return

        const errorMessage =
          error instanceof Error ? error.message : 'Failed to extract region'
        const sizeLimitMessage = serverSizeLimitMessage(errorMessage)
        const message = sizeLimitMessage ?? errorMessage
        if (error instanceof GfaidxResultTooLargeError || sizeLimitMessage) {
          setOversizedResult({
            message,
            downloadUrl:
              error instanceof GfaidxResultTooLargeError ? error.downloadUrl : null,
            command: gfaidxRegionCommand({
              graphId: selectedIndexedGraph,
              reference,
              sequence,
              start,
              end,
              allHaplotypes,
              haplotypeGap,
              maxNodes,
              withCoords: extractionWithCoords,
            }),
          })
        }
        setLoadError(message)
      }
    },
    [
      extractAllHaplotypes,
      extractionWithCoords,
      finishGraphProcessing,
      loadGFA,
      manualRegionReference,
      regionHaplotypeGap,
      regionMaxNodes,
      regionPaths,
      runBackendExtraction,
      selectedGraphSupportsExtraction,
      selectedIndexedGraph,
    ],
  )

  // The start page's Explore: a node neighborhood, or the gene or region in
  // the search field (an example's, when one is being run).
  const handleExplore = useCallback(async (example?: QueryExample) => {
    setQueryError(null)
    if (queryMode === 'node') {
      await handleExtractSubgraph()
      return
    }
    let resolved
    try {
      resolved = await resolveQuery(
        queryText,
        regionPaths,
        selectedRegionPathIndex,
        selectedIndexedGraph,
        geneFlank,
        queryGene,
      )
    } catch (error) {
      resolved = { error: error instanceof Error ? error.message : String(error) }
    }
    if ('error' in resolved) {
      setQueryError(resolved.error)
      return
    }
    if (resolved.region.trackIndex !== null) {
      setSelectedRegionPathIndex(resolved.region.trackIndex)
    }
    await handleExtractRegion(
      resolved.region,
      resolved.gene?.symbol ?? null,
      example?.structureSettings,
    )
  }, [
    geneFlank,
    handleExtractRegion,
    handleExtractSubgraph,
    queryGene,
    queryMode,
    queryText,
    regionPaths,
    selectedIndexedGraph,
    selectedRegionPathIndex,
  ])

  // An example switches to its graph, then runs once that graph's
  // coordinate tracks are in.
  const handleRunExample = useCallback((example: QueryExample) => {
    setQueryMode('region')
    setQueryText(example.region)
    setQueryError(null)
    setSelectedIndexedGraph(example.graphId)
    setPendingExample(example)
  }, [])
  const handleExploreRef = useRef(handleExplore)
  handleExploreRef.current = handleExplore
  useEffect(() => {
    if (
      !pendingExample ||
      isLoadingRegionPaths ||
      regionPathsGraphId !== pendingExample.graphId ||
      selectedIndexedGraph !== pendingExample.graphId
    ) {
      return
    }
    setPendingExample(null)
    void handleExploreRef.current(pendingExample)
  }, [isLoadingRegionPaths, pendingExample, regionPathsGraphId, selectedIndexedGraph])

  // "Use as Start Node" in the node info panel: back to the start page,
  // ready to explore that node's neighborhood.
  const handleUseAsStartNode = useCallback((nodeName: string) => {
    setSubgraphStartNode(nodeName)
    setQueryMode('node')
    setQueryError(null)
    setPage('start')
  }, [])

  // A GFA from the user's computer: picked with File > Open Local File, or
  // dropped on the page.
  const loadGfaFile = useCallback(
    (file: File) => void loadGFA(file, file.name),
    [loadGFA],
  )

  const handleLoadFromFile = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0]
      if (file) loadGfaFile(file)
      // Reset file input
      if (fileInputRef.current) {
        fileInputRef.current.value = ''
      }
    },
    [loadGfaFile],
  )

  // A file dragged over the page, to show where it can be dropped. Dropped
  // anywhere, a GFA opens as if picked with File > Open Local File, and with
  // a graph open, a BED or CSV file is added to it as if loaded in the
  // Styling tab.
  const [draggingFile, setDraggingFile] = useState(false)
  const graphOpen = page === 'results' && currentGraph !== null
  const graphOpenRef = useRef(graphOpen)
  useEffect(() => {
    graphOpenRef.current = graphOpen
  }, [graphOpen])
  const stylingFilesRef = useRef<StylingFiles>(null)
  useEffect(() => {
    // dragenter and dragleave fire for every element crossed, so count them.
    let depth = 0
    const hasFiles = (event: DragEvent) =>
      event.dataTransfer?.types.includes('Files') ?? false
    const handleDragEnter = (event: DragEvent) => {
      if (!hasFiles(event)) return
      event.preventDefault()
      depth++
      setDraggingFile(true)
    }
    const handleDragOver = (event: DragEvent) => {
      if (!hasFiles(event)) return
      event.preventDefault()
      event.dataTransfer!.dropEffect = 'copy'
    }
    const handleDragLeave = (event: DragEvent) => {
      if (!hasFiles(event)) return
      depth = Math.max(0, depth - 1)
      if (depth === 0) setDraggingFile(false)
    }
    const handleDrop = (event: DragEvent) => {
      if (!hasFiles(event)) return
      depth = 0
      setDraggingFile(false)
      // Dropped on a drop box of its own (the Styling tab's), which took it.
      if (event.defaultPrevented) return
      event.preventDefault()
      const file = event.dataTransfer?.files[0]
      if (!file) return
      if (/\.gfa[12]?$/i.test(file.name)) {
        loadGfaFile(file)
      } else if (stylingFileKind(file.name) && graphOpenRef.current) {
        // The Styling tab shows what it matched, or what went wrong.
        setMoreOptionsOpen(true)
        setControlTab('styling')
        stylingFilesRef.current?.load(file)
      } else if (stylingFileKind(file.name)) {
        setLoadError(`Open a graph first, then drop ${file.name} on it to add it.`)
      } else {
        setLoadError(
          graphOpenRef.current
            ? `${file.name} isn't a GFA, BED or CSV file. Drop a .gfa, .gfa1 or .gfa2 file to open it, or a .bed, .csv or .tsv file to add it to this graph.`
            : `${file.name} isn't a GFA file. Drop a .gfa, .gfa1 or .gfa2 file to open it.`,
        )
      }
    }
    window.addEventListener('dragenter', handleDragEnter)
    window.addEventListener('dragover', handleDragOver)
    window.addEventListener('dragleave', handleDragLeave)
    window.addEventListener('drop', handleDrop)
    return () => {
      window.removeEventListener('dragenter', handleDragEnter)
      window.removeEventListener('dragover', handleDragOver)
      window.removeEventListener('dragleave', handleDragLeave)
      window.removeEventListener('drop', handleDrop)
    }
  }, [loadGfaFile])

  useEffect(() => {
    setNodeLocatorInput('')
    setNodeLocatorError(null)
    setFocusNodeId(null)
    setFilterToSelectedPaths(false)
    setLayoutOptions(currentOptions => {
      if (!currentOptions.referencePathName) return currentOptions

      const referencePath = currentGraph?.paths?.find(
        path => path.name === currentOptions.referencePathName,
      )
      const hasRepeatedSegment =
        referencePath &&
        getPathsWithRepeatedSegments(currentGraph!).has(referencePath.name)

      return referencePath && !hasRepeatedSegment
        ? currentOptions
        : { ...currentOptions, referencePathName: '' }
    })

    // A new graph starts with no paths ticked, even when it has paths of the
    // same names as the last one (e.g. CHM13 in two queries of one graph):
    // carrying a selection over would highlight paths nobody chose here.
    setSelectedPathNames([])
    setCopyNumberPathNames([])
    setNodeColorOverrides({})
  }, [currentGraph])

  useEffect(() => {
    // Avoid an unexpectedly blank canvas if the final selected path is
    // deselected or the Paths panel is closed.
    if (!drawPaths || visiblePathNames.length === 0) {
      setFilterToSelectedPaths(false)
    }
  }, [drawPaths, visiblePathNames.length])

  const handleColorPathNodes = useCallback(
    (pathName: string, color: string): number => {
      const path = currentGraph?.paths?.find(candidate => candidate.name === pathName)
      if (!path || !currentGraph) return 0

      const normalizedColor = color.startsWith('#') ? color : `#${color}`
      const graphNodeIds = new Set(currentGraph.nodes.map(node => node.id))
      const graphNodeIdsByDisplayKey = new Map<string, string[]>()

      for (const node of currentGraph.nodes) {
        const displayKey = stripNodeOrientation(node.id)
        const existingIds = graphNodeIdsByDisplayKey.get(displayKey) ?? []
        existingIds.push(node.id)
        graphNodeIdsByDisplayKey.set(displayKey, existingIds)
      }

      const matchedNodeIds = new Set<string>()
      const matchedDisplayKeys = new Set<string>()

      path.nodeIds.forEach(pathNodeId => {
        const displayKey = stripNodeOrientation(pathNodeId)
        const candidateNodeIds = [
          pathNodeId,
          displayKey,
          ...(graphNodeIdsByDisplayKey.get(displayKey) ?? []),
        ]

        candidateNodeIds.forEach(candidateNodeId => {
          if (graphNodeIds.has(candidateNodeId)) {
            matchedNodeIds.add(candidateNodeId)
            matchedDisplayKeys.add(stripNodeOrientation(candidateNodeId))
          }
        })
      })

      if (matchedNodeIds.size === 0) {
        return 0
      }

      setNodeColorOverrides(currentOverrides => {
        const nextOverrides = { ...currentOverrides }

        matchedNodeIds.forEach(nodeId => {
          nextOverrides[nodeId] = normalizedColor
        })

        return nextOverrides
      })

      return matchedDisplayKeys.size
    },
    [currentGraph],
  )

  const handleClearPathNodeColors = useCallback(() => {
    setNodeColorOverrides({})
  }, [])

  // Stable (like the other Paths legend callbacks) so the memoized legend
  // skips App re-renders that don't touch paths.
  const handleTogglePath = useCallback((pathName: string) => {
    setSelectedPathNames(currentSelected =>
      currentSelected.includes(pathName)
        ? currentSelected.filter(name => name !== pathName)
        : [...currentSelected, pathName],
    )
  }, [])

  const handleSelectAllPaths = useCallback(() => {
    setSelectedPathNames(currentGraph?.paths?.map(path => path.name) ?? [])
  }, [currentGraph])

  const handleDeselectAllPaths = useCallback(() => {
    setSelectedPathNames([])
  }, [])

  // Feature C: toggles whether a path's copy-number track is shown under the
  // linear-layout ruler.
  const handleToggleCopyNumberPath = useCallback((pathName: string) => {
    setCopyNumberPathNames(current =>
      current.includes(pathName)
        ? current.filter(name => name !== pathName)
        : [...current, pathName],
    )
  }, [])

  // Feature A: parses a BandageNG-compatible node styling CSV/TSV and
  // applies it on top of the currently loaded graph. Throws (left for the
  // panel to catch and display) rather than swallowing errors, since a
  // silently-failed load is exactly the "coloured nothing" failure mode the
  // spec calls out.
  const handleLoadNodeStyleCsv = useCallback(
    (text: string) => {
      if (!currentGraph) {
        throw new Error('Load a graph before loading a node styling file.')
      }

      const csv = parseNodeStyleCsv(text)
      const result = applyNodeStyleCsv(csv, currentGraph.nodes)

      setCsvColorOverrides(result.colorOverrides)
      setCsvLabelOverrides(result.labelOverrides)
      setCsvNodeMetadata(result.metadata)
      setNodeStyleCsvInfo({
        headers: csv.headers,
        separator: csv.separator,
        matchedNodes: result.matchedNodes,
        unmatchedRows: result.unmatchedRows,
        categoryColours: csv.categoryColours,
      })
    },
    [currentGraph],
  )

  const handleClearNodeStyleCsv = useCallback(() => {
    setCsvColorOverrides({})
    setCsvLabelOverrides({})
    setCsvNodeMetadata({})
    setNodeStyleCsvInfo(null)
  }, [])

  // Feature B: parses a BED file for the gene track. Chrom-vs-reference
  // matching happens later in GraphCanvas (see geneTrackAnnotations' own
  // comment above), so this just needs valid BED syntax.
  const handleLoadGeneTrackBed = useCallback((text: string, fileName: string) => {
    const genes = parseGeneTrackBed(text)
    setGeneTrackAnnotations(genes)
    setGeneTrackFileName(fileName)
  }, [])

  const handleClearGeneTrack = useCallback(() => {
    setGeneTrackAnnotations([])
    setGeneTrackFileName(null)
  }, [])

  // The path genes are placed on, in any layout: the drawn Reference Path;
  // else, for a gene BED, the reference picked for the Structure view and
  // Haplotypes tab, so its genes show without a layout (a graph too large to
  // draw, or one without a CHM13 or GRCh38 path); else the first CHM13,
  // GRCh38 or TAIR10 path, else the graph's only path (e.g. an rGFA's
  // reference rebuilt from its tags).
  const geneReferencePath = useMemo(() => {
    if (appliedLayoutOptions?.referencePathName) {
      return appliedLayoutOptions.referencePathName
    }
    if (geneTrackFileName && haplotypeReference) return haplotypeReference
    const paths = currentGraph?.paths ?? []
    const path =
      paths.find(candidate => /chm13/i.test(candidate.name)) ??
      paths.find(candidate => /grch38/i.test(candidate.name)) ??
      paths.find(candidate => /tair10/i.test(candidate.name)) ??
      (paths.length === 1 ? paths[0] : undefined)
    return path?.name ?? ''
  }, [appliedLayoutOptions, currentGraph, geneTrackFileName, haplotypeReference])

  // Built-in genes for that path, when it's a GRCh38, CHM13 or TAIR10
  // chromosome with real coordinates. Only one chromosome file is fetched.
  const builtInGeneSet = useMemo(() => {
    if (geneTrackFileName || !currentGraph || !geneReferencePath) {
      return null
    }
    return builtInGeneSetForPath(currentGraph, geneReferencePath)
  }, [currentGraph, geneReferencePath, geneTrackFileName])
  const builtInGeneAssembly = builtInGeneSet?.assembly ?? null
  const builtInGeneChrom = builtInGeneSet?.chrom ?? null

  useEffect(() => {
    if (!builtInGeneAssembly || !builtInGeneChrom) {
      setBuiltInGenes([])
      return
    }

    let cancelled = false
    loadBuiltInGenes(builtInGeneAssembly, builtInGeneChrom)
      .then(genes => {
        if (!cancelled) setBuiltInGenes(genes)
      })
      .catch(error => {
        console.warn('Failed to load built-in genes:', error)
        if (!cancelled) setBuiltInGenes([])
      })
    return () => {
      cancelled = true
    }
  }, [builtInGeneAssembly, builtInGeneChrom])

  const activeGeneTrack = geneTrackFileName ? geneTrackAnnotations : builtInGenes
  const geneTrackSource = geneTrackFileName
    ? geneTrackFileName
    : builtInGeneAssembly
      ? `${BUILT_IN_GENE_SOURCES[builtInGeneAssembly]}, ${builtInGeneAssembly}`
      : null

  // The gene open in the info panel, and the genes highlighted, each with
  // which of it: one selection for the Graph and Structure views, so either
  // shows what was picked in the other. Clicking a gene in a view highlights
  // it alone and opens it; ⌘/Ctrl/Shift+click adds or removes it. The gene
  // list's ticks add or remove genes, and opening one from the list keeps the
  // others. Picks zoom the graph, to the opened gene's parts or, for a tick,
  // to all the genes (the Structure view stays put, so all its structures
  // stay in sight). A new graph or gene set drops them.
  const [selectedGene, setSelectedGene] = useState<GeneRecord | null>(null)
  const [geneHighlights, setGeneHighlights] = useState<GeneHighlight[]>([])
  const [geneZoomRequest, setGeneZoomRequest] = useState<GeneZoomRequest>({
    id: 0,
    gene: null,
  })
  const zoomToGenes = useCallback(
    (gene: GeneRecord | null) =>
      setGeneZoomRequest(current => ({ id: current.id + 1, gene })),
    [],
  )
  const handleSelectGene = useCallback(
    (gene: GeneRecord | null, alone = false) => {
      setSelectedGene(gene)
      if (!gene) return
      setGeneHighlights(current =>
        alone
          ? [{ gene, parts: WHOLE_GENE }]
          : current.some(highlight => highlight.gene === gene)
            ? current
            : [...current, { gene, parts: WHOLE_GENE }],
      )
      zoomToGenes(gene)
    },
    [zoomToGenes],
  )
  const handleToggleGene = useCallback(
    (gene: GeneRecord) => {
      if (geneHighlights.some(highlight => highlight.gene === gene)) {
        setGeneHighlights(geneHighlights.filter(highlight => highlight.gene !== gene))
      } else {
        setGeneHighlights([...geneHighlights, { gene, parts: WHOLE_GENE }])
        zoomToGenes(null)
      }
    },
    [geneHighlights, zoomToGenes],
  )
  const handleGenePartsChange = useCallback(
    (parts: ReadonlySet<string>) => {
      if (!selectedGene) return
      const others = geneHighlights.filter(highlight => highlight.gene !== selectedGene)
      if (parts.size === 0) {
        setGeneHighlights(others)
        return
      }
      setGeneHighlights(
        others.length === geneHighlights.length
          ? [...geneHighlights, { gene: selectedGene, parts }]
          : geneHighlights.map(highlight =>
              highlight.gene === selectedGene ? { gene: selectedGene, parts } : highlight,
            ),
      )
      zoomToGenes(selectedGene)
    },
    [geneHighlights, selectedGene, zoomToGenes],
  )
  useEffect(() => {
    setSelectedGene(null)
    setGeneHighlights([])
  }, [currentGraph, activeGeneTrack])

  // Blocks or stretches clicked in the Structure view, highlighted in both
  // views; the graph fits them all in view when one is picked or added.
  const [structureHighlights, setStructureHighlights] =
    useState<StructureHighlight[]>([])
  const [structureHighlightsRequestId, setStructureHighlightsRequestId] = useState(0)
  const handleStructureHighlightsChange = useCallback(
    (highlights: StructureHighlight[], zoom: boolean) => {
      setStructureHighlights(highlights)
      if (zoom) setStructureHighlightsRequestId(id => id + 1)
    },
    [],
  )
  useEffect(() => {
    setStructureHighlights([])
  }, [currentGraph])

  // A click on empty space in either view drops every highlight and closes
  // the gene.
  const handleClearHighlights = useCallback(() => {
    setSelectedGene(null)
    setGeneHighlights([])
    setStructureHighlights([])
  }, [])

  // Which way the followed path (Paths tab) and the stretches highlighted
  // from the Structure view walk each node, relative to the same reference as
  // the Structure view's.
  const followedPath = useMemo(() => {
    if (!currentGraph) return null
    const targets: FollowTarget[] = [
      ...(followedPathName ? [{ pathName: followedPathName }] : []),
      ...structureHighlights.map(({ follower, stretches }) => ({
        label: follower,
        stretches,
      })),
    ]
    return targets.length > 0
      ? followPaths(
          currentGraph,
          targets,
          haplotypeReference,
          layoutOptions.referencePathName,
        )
      : null
  }, [
    currentGraph,
    followedPathName,
    structureHighlights,
    haplotypeReference,
    layoutOptions.referencePathName,
  ])

  // Genes are shown as soon as they are known: once per graph and gene set
  // (a new graph, the built-in genes arriving, a BED loaded), the Genes color
  // scheme is picked if any gene lies on the graph's reference. Choosing
  // another scheme afterwards sticks until the next graph or gene set.
  const autoGeneColoringRef = useRef<{
    graph: Graph
    genes: GeneRecord[]
  } | null>(null)
  useEffect(() => {
    // Forgotten between graphs, so it never keeps an old graph alive.
    if (!currentGraph) {
      autoGeneColoringRef.current = null
      return
    }
    if (activeGeneTrack.length === 0) return
    const last = autoGeneColoringRef.current
    if (last?.graph === currentGraph && last.genes === activeGeneTrack) return
    autoGeneColoringRef.current = { graph: currentGraph, genes: activeGeneTrack }
    const result = getGeneNodeMap(currentGraph, activeGeneTrack, geneReferencePath)
    if ('map' in result) setColorScheme('genes')
  }, [activeGeneTrack, currentGraph, geneReferencePath])

  // Linear Layout without a reference path orders nodes by ID, which the
  // layout engine can only parse when every ID is a 32-bit integer - anything
  // else (e.g. rGFA "s604921") aborts the WASM module instead of falling back.
  const hasNumericNodeIds = useMemo(
    () =>
      (currentGraph?.nodes ?? []).every(
        node => /^\d+$/.test(node.name) && Number(node.name) <= INT32_MAX,
      ),
    [currentGraph],
  )
  // Paths that pass a segment twice, which can't be the reference path.
  const repeatedPathNames = useMemo(
    () =>
      currentGraph ? getPathsWithRepeatedSegments(currentGraph) : NO_PATH_NAMES,
    [currentGraph],
  )

  const effectiveLayoutOptions = useMemo(() => {
    let options = layoutOptions
    if (options.linearLayout && options.referencePathName) {
      const referencePath = currentGraph?.paths?.find(
        path => path.name === options.referencePathName,
      )
      const hasRepeatedSegment =
        referencePath &&
        getPathsWithRepeatedSegments(currentGraph!).has(referencePath.name)

      if (!referencePath || hasRepeatedSegment) {
        options = { ...options, referencePathName: '' }
      }
    }

    // Without a usable reference path, a graph whose IDs can't be ordered
    // gets the normal layout rather than crashing the layout engine.
    if (
      options.linearLayout &&
      !options.referencePathName &&
      !hasNumericNodeIds
    ) {
      options = { ...options, linearLayout: false }
    }

    return options
  }, [currentGraph?.paths, layoutOptions, hasNumericNodeIds])
  const linearLayoutNeedsReferencePath =
    layoutOptions.linearLayout && !effectiveLayoutOptions.linearLayout

  // Matches the node count shown above the graph window, so the
  // warning threshold means the same thing to the user in both places.
  const graphNodeCount =
    currentGraph?.sourceRecordCounts?.segments ?? currentGraph?.nodes.length ?? 0
  const isLargeGraph = graphNodeCount > LARGE_GRAPH_NODE_WARNING_THRESHOLD
  const hasPathsInGraph = (currentGraph?.paths?.length ?? 0) > 0
  // For the Haplotype Sharing legend; the walk index is only built once that
  // scheme is picked.
  const legendWalkIndex =
    colorScheme === 'haplotypes' && currentGraph
      ? getWalkIndex(currentGraph)
      : null
  // For the Genes legend: the same genes and reference the canvas colors by.
  const geneResult =
    colorScheme === 'genes' && currentGraph
      ? getGeneNodeMap(currentGraph, activeGeneTrack, geneReferencePath)
      : null
  const geneLegend = !geneResult
    ? null
    : 'map' in geneResult
      ? {
          referencePath: geneResult.map.referencePath,
          geneCount: geneResult.map.geneCount,
          // Genes the graph's edge cuts off, e.g. "PLG: 23%, 3′ end outside".
          cutOff: geneResult.map.genes.flatMap(gene => {
            const part = geneInGraph(geneResult.map, gene)
            return part ? [cutOffSummary(gene.name, part)] : []
          }),
        }
      : { message: geneResult.message }

  // Figure export: the view shown, as SVG or PNG; Shift+S (handled below)
  // includes the box being hovered.
  const graphFigureRef = useRef<FigureHandle>(null)
  const structureFigureRef = useRef<FigureHandle>(null)
  const [figureFormat, setFigureFormat] = useState<FigureFormat>(() =>
    localStorage.getItem('figureFormat') === 'png' ? 'png' : 'svg',
  )
  // In Both, which view the Export button saves; Shift+S saves the one
  // under the pointer.
  const [figureView, setFigureView] = useState<'graph' | 'structure'>('graph')
  const hoveredViewRef = useRef<'graph' | 'structure'>('graph')
  const exportView =
    mainView === 'both' ? figureView : mainView
  const [exportingFigure, setExportingFigure] = useState(false)
  const [figureError, setFigureError] = useState<string | null>(null)
  // The color scheme's legend, as in the Display tab, for a graph figure.
  const schemeLegends = (): FigureLegend[] => {
    if (!currentGraph) return []
    if (colorScheme === 'haplotypes') {
      if (!legendWalkIndex || noHaplotypesMessage(currentGraph, legendWalkIndex)) return []
      return [
        {
          kind: 'gradient',
          title: 'Haplotype sharing',
          gradient: HAPLOTYPE_SHARING_GRADIENT,
          start: '1 haplotype',
          end: `all ${legendWalkIndex.haplotypes.length.toLocaleString()}`,
        },
      ]
    }
    if (colorScheme === 'rgfaRank') {
      const maxRank = getRGFAMaxRank(currentGraph)
      if (maxRank === null) return []
      const legends: FigureLegend[] = [
        {
          kind: 'keys',
          title: 'rGFA rank',
          keys: [{ color: `rgb(${RGFA_REFERENCE_COLOR.join(', ')})`, label: 'Reference (rank 0)' }],
        },
      ]
      if (maxRank > 0) {
        legends.push({
          kind: 'gradient',
          title: 'Other ranks',
          gradient: rgfaRankGradient(isDarkMode),
          start: 'rank 1 (first added)',
          end: `rank ${maxRank} (last)`,
        })
      }
      return legends
    }
    if (colorScheme === 'genes' && geneLegend && geneLegend.message === undefined) {
      const legends: FigureLegend[] = [false, true].map(intron => ({
        kind: 'gradient',
        title: intron ? 'Introns' : 'Exons',
        gradient: geneGradient(isDarkMode, intron, colorScale),
        start: '5′ gene start',
        end: '3′ gene end',
      }))
      legends.push({
        kind: 'note',
        text:
          `${geneLegend.geneCount.toLocaleString()} ${geneLegend.geneCount === 1 ? 'gene' : 'genes'} on ` +
          `${geneLegend.referencePath}. Grey: outside genes, or not on the reference.`,
      })
      if (geneLegend.cutOff.length > 0) {
        legends.push({
          kind: 'note',
          text: `Cut off by the graph's edge, so only part of the color range shows: ${geneLegend.cutOff.join('; ')}.`,
        })
      }
      return legends
    }
    return []
  }
  const exportCurrentFigure = (includeHover: boolean) => {
    const view = mainView === 'both' && includeHover ? hoveredViewRef.current : exportView
    const handle = view === 'structure' ? structureFigureRef.current : graphFigureRef.current
    if (!handle || exportingFigure) return
    setExportingFigure(true)
    setFigureError(null)
    handle
      .exportFigure(figureFormat, includeHover, view === 'graph' ? schemeLegends() : [])
      .catch(error => setFigureError(`Couldn't export the figure: ${error instanceof Error ? error.message : error}`))
      .finally(() => setExportingFigure(false))
  }
  // The latest, for the shortcut's listener.
  const exportCurrentFigureRef = useRef(exportCurrentFigure)
  exportCurrentFigureRef.current = exportCurrentFigure
  useEffect(() => {
    localStorage.setItem('figureFormat', figureFormat)
  }, [figureFormat])
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'S' || !event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return
      const target = event.target as HTMLElement | null
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return
      event.preventDefault()
      exportCurrentFigureRef.current(true)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const graphSectionRef = useRef<HTMLElement>(null)
  const [graphSectionWidth, setGraphSectionWidth] = useState(1200)
  const [viewportHeight, setViewportHeight] = useState(() => window.innerHeight)
  // The info panel can be dragged wider to read long path names. The chosen
  // width is remembered, and clamped so the canvas keeps its minimum width.
  const [infoPanelWidth, setInfoPanelWidth] = useState(() => {
    const saved = Number(localStorage.getItem('selectionInfoPanelWidth'))
    return saved > 0 ? saved : SELECTION_INFO_PANEL_DEFAULT_WIDTH
  })
  useEffect(() => {
    localStorage.setItem('selectionInfoPanelWidth', String(infoPanelWidth))
  }, [infoPanelWidth])
  useEffect(() => {
    const section = graphSectionRef.current
    if (!section) return
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setGraphSectionWidth(Math.floor(entry.contentRect.width))
    })
    observer.observe(section)
    const handleResize = () => setViewportHeight(window.innerHeight)
    window.addEventListener('resize', handleResize)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', handleResize)
    }
  }, [])
  const isBothViews = mainView === 'both'
  const maxInfoPanelWidth = Math.max(
    SELECTION_INFO_PANEL_MIN_WIDTH,
    isBothViews
      ? graphSectionWidth - 2 * (MIN_BOTH_VIEW_WIDTH + SELECTION_INFO_PANEL_GAP)
      : graphSectionWidth - MIN_CANVAS_WIDTH - SELECTION_INFO_PANEL_GAP,
  )
  const clampedInfoPanelWidth = Math.min(
    maxInfoPanelWidth,
    Math.max(SELECTION_INFO_PANEL_MIN_WIDTH, infoPanelWidth),
  )
  // Each view's width; in Both, the graph's info panel sits between them.
  const canvasWidth = isBothViews
    ? Math.max(
        MIN_BOTH_VIEW_WIDTH,
        Math.floor(
          (graphSectionWidth - clampedInfoPanelWidth - 2 * SELECTION_INFO_PANEL_GAP) / 2,
        ),
      )
    : Math.max(
        MIN_CANVAS_WIDTH,
        graphSectionWidth - clampedInfoPanelWidth - SELECTION_INFO_PANEL_GAP,
      )
  const canvasHeight = Math.max(
    MIN_CANVAS_HEIGHT,
    viewportHeight - GRAPH_SECTION_CHROME_HEIGHT,
  )
  // In Both, the graph view's info panel serves both views, except while the
  // graph isn't drawn (too large to draw without asking, or a layout error),
  // when the Structure view shows its own. During a layout its place is kept.
  const graphHasInfoPanel = layoutResult !== null || isComputing

  // Use a ref to track the current request ID, so a stale in-flight
  // computation (e.g. the user loaded a different graph, or hit Stop, while
  // one was still running) can't overwrite state after the fact.
  const requestIdRef = useRef(0)

  // Layout is user-triggered for large graphs: loading a graph is instant
  // regardless of size, and a potentially slow/heavy layout only starts when
  // the user asks for it via the Compute Layout/Redraw button - the same
  // load-then-layout split BandageNG uses, so a huge graph never makes the
  // app look stuck the moment it's opened. Small graphs (up to
  // AUTO_LAYOUT_MAX_NODES) are laid out automatically, see below.
  const computeLayout = useCallback(async () => {
    if (!worker || !currentGraph) {
      console.warn('Worker not ready or no graph loaded')
      return
    }

    const currentRequestId = ++requestIdRef.current
    layoutWorkerUsedRef.current = true
    setIsComputing(true)
    setLayoutError(null)
    try {
      const { result, duration } = await worker.computeLayout(
        currentGraph,
        effectiveLayoutOptions,
      )

      if (currentRequestId === requestIdRef.current) {
        setLayoutResult(result)
        setLayoutDuration(duration)
        setAppliedLayoutOptions(effectiveLayoutOptions)
      }
    } catch (error) {
      if (currentRequestId === requestIdRef.current) {
        console.error('Layout computation failed:', error)
        setLayoutError(error instanceof Error ? error.message : String(error))
        // A WASM abort leaves the module unusable, so every later layout
        // would fail too - start the next attempt on a fresh worker.
        void onStopLayout()
      }
    } finally {
      if (currentRequestId === requestIdRef.current) {
        setIsComputing(false)
      }
    }
  }, [worker, currentGraph, effectiveLayoutOptions, onStopLayout])

  // A newly loaded graph starts with no layout at all (see computeLayout
  // above) - this just makes sure a *previous* graph's stale layout/result
  // doesn't linger on screen while the new one waits for the user to
  // trigger a layout.
  useEffect(() => {
    requestIdRef.current++
    setLayoutResult(null)
    setLayoutError(null)
    setAppliedLayoutOptions(null)
    setIsComputing(false)
  }, [currentGraph])

  // Cancels an in-progress layout computation. requestIdRef is bumped first
  // so the terminated worker's eventual rejection (see BandageLayoutWorker's
  // terminate()) is recognized as stale and ignored rather than clearing
  // isComputing a second time.
  const handleStopLayout = useCallback(async () => {
    requestIdRef.current++
    setIsComputing(false)
    await onStopLayout()
  }, [onStopLayout])

  // Lays out each newly loaded small graph, and lays it out again whenever a
  // layout option changes (e.g. Force-directed to Linear), stopping a layout
  // still running with the old options. A large graph waits for its first
  // layout to be asked for (handleComputeLayout). Declared after the reset
  // above, so its request ID isn't immediately made stale by it. The ref
  // keeps a fresh worker (after Stop or a failed layout) from starting the
  // same layout again.
  const layoutOptionsKey = JSON.stringify(effectiveLayoutOptions)
  const lastLayoutRequestRef = useRef<{ graph: Graph; key: string } | null>(null)
  const handleComputeLayout = useCallback(() => {
    if (!currentGraph) return
    lastLayoutRequestRef.current = { graph: currentGraph, key: layoutOptionsKey }
    void computeLayout()
  }, [computeLayout, currentGraph, layoutOptionsKey])
  useEffect(() => {
    if (!currentGraph) return
    const last = lastLayoutRequestRef.current
    const isNewGraph = last?.graph !== currentGraph
    if (!isNewGraph && last.key === layoutOptionsKey) return
    if (isNewGraph && graphNodeCount > AUTO_LAYOUT_MAX_NODES) return
    if (!worker) return
    if (isComputing) {
      // The effect runs again with the fresh worker.
      void handleStopLayout()
      return
    }
    // Sliders change the options many times a second.
    const timeoutId = window.setTimeout(handleComputeLayout, isNewGraph ? 0 : 300)
    return () => window.clearTimeout(timeoutId)
  }, [
    currentGraph,
    graphNodeCount,
    handleComputeLayout,
    handleStopLayout,
    isComputing,
    layoutOptionsKey,
    worker,
  ])

  useEffect(() => {
    if (!processingGraph) {
      setProcessingElapsedMs(0)
      return
    }

    const startedAt = Date.now()
    setProcessingElapsedMs(0)
    const intervalId = window.setInterval(() => {
      setProcessingElapsedMs(Date.now() - startedAt)
    }, 250)

    return () => window.clearInterval(intervalId)
  }, [processingGraph])

  useEffect(() => {
    if (!isComputing) {
      setLayoutElapsedMs(0)
      return
    }

    const startedAt = Date.now()
    setLayoutElapsedMs(0)
    const intervalId = window.setInterval(() => {
      setLayoutElapsedMs(Date.now() - startedAt)
    }, 250)

    return () => window.clearInterval(intervalId)
  }, [isComputing])

  // Close dropdown when clicking outside
  useEffect(() => {
    if (!fileMenuOpen) return

    const handleClickOutside = (e: MouseEvent) => {
      if (
        !(e.target as Element).closest('.menu-item') &&
        !(e.target as Element).closest('.dropdown-item')
      ) {
        setFileMenuOpen(false)
      }
    }

    document.addEventListener('click', handleClickOutside)
    return () => document.removeEventListener('click', handleClickOutside)
  }, [fileMenuOpen])

  // Close dialog with Escape key
  useEffect(() => {
    if (!statsDialogOpen) return

    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setStatsDialogOpen(false)
      }
    }

    document.addEventListener('keydown', handleEscape)
    return () => document.removeEventListener('keydown', handleEscape)
  }, [statsDialogOpen])

  // Close URL dialog with Escape key
  useEffect(() => {
    if (!urlDialogOpen) return

    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setUrlDialogOpen(false)
        setLoadError(null)
        setUrlInput('')
      }
    }

    document.addEventListener('keydown', handleEscape)
    return () => document.removeEventListener('keydown', handleEscape)
  }, [urlDialogOpen])

  const showDownloadGraphs = useCallback(() => setDownloadGraphsOpen(true), [])
  const closeDownloadGraphs = useCallback(() => setDownloadGraphsOpen(false), [])

  // Save dark mode preference to localStorage
  useEffect(() => {
    localStorage.setItem('darkMode', JSON.stringify(isDarkMode))
  }, [isDarkMode])

  useEffect(() => {
    localStorage.setItem('colorScale', colorScale)
  }, [colorScale])

  const originGraphName = graphOrigin.graphId
    ? (indexedGraphs.find(graph => graph.id === graphOrigin.graphId)?.name ??
      graphOrigin.graphId)
    : null

  return (
    <div className={`app ${isDarkMode ? 'dark-mode' : ''}`}>
      <header className="app-header">
        <div className="header-top">
          <h1>gfaidx-viz</h1>
          <div className="menu-bar">
            <div className="menu-item">
              <button
                className="menu-button"
                onClick={() => setFileMenuOpen(!fileMenuOpen)}
              >
                File
              </button>
              {fileMenuOpen && (
                <div className="dropdown-menu">
                  <button
                    className="dropdown-item"
                    onClick={() => {
                      fileInputRef.current?.click()
                      setFileMenuOpen(false)
                    }}
                  >
                    <div className="dropdown-item-title">Open Local File</div>
                    <div className="dropdown-item-desc">
                      Load GFA from your computer
                    </div>
                  </button>
                  <button
                    className="dropdown-item"
                    onClick={() => {
                      setUrlDialogOpen(true)
                      setFileMenuOpen(false)
                    }}
                  >
                    <div className="dropdown-item-title">Open URL</div>
                    <div className="dropdown-item-desc">
                      Load GFA from a URL
                    </div>
                  </button>
                  <button
                    className="dropdown-item"
                    onClick={() => {
                      void handleDownloadGfa()
                      setFileMenuOpen(false)
                    }}
                    disabled={
                      !currentGraph ||
                      (currentGraphGfaFile === null && currentGraphTicket === null) ||
                      downloadingGfa
                    }
                  >
                    <div className="dropdown-item-title">
                      {downloadingGfa ? 'Downloading...' : 'Download Current Graph'}
                    </div>
                    <div className="dropdown-item-desc">
                      Save the loaded graph to a .gfa file
                    </div>
                  </button>
                  <button
                    className="dropdown-item"
                    onClick={() => {
                      showDownloadGraphs()
                      setFileMenuOpen(false)
                    }}
                  >
                    <div className="dropdown-item-title">
                      Download Indexed Graphs
                    </div>
                    <div className="dropdown-item-desc">
                      To query them locally with gfaidx
                    </div>
                  </button>
                </div>
              )}
            </div>
            {page === 'results' && (
              <button
                type="button"
                className="menu-button"
                onClick={() => setPage('start')}
              >
                New query
              </button>
            )}
          </div>
          {page === 'results' && currentGraph && (
            <div className="header-query" title={graphOrigin.lines.join('\n')}>
              <strong>{graphOrigin.title ?? currentGraph.name}</strong>
              {originGraphName && <span>{originGraphName}</span>}
            </div>
          )}
          {SHOW_BACKEND_URL_CONTROL && (
            <form
              className="backend-url-control"
              onSubmit={event => {
                event.preventDefault()
                handleApplyBackendUrl()
              }}
            >
              <label htmlFor="backend-url-input">Backend</label>
              <input
                id="backend-url-input"
                type="url"
                value={backendUrlInput}
                onChange={event =>
                  setBackendUrlInput(event.currentTarget.value)
                }
                placeholder="http://192.168.1.10:18081"
              />
              <button type="submit">Apply</button>
              <button type="button" onClick={handleResetBackendUrl}>
                Reset
              </button>
            </form>
          )}
          <div className="header-actions">
            <HeaderLinks />
            <ThemeToggle isDarkMode={isDarkMode} onChange={setIsDarkMode} />
          </div>
        </div>
      </header>

      {/* The one place file and extraction errors are shown, outside modal
          dialogs. */}
      {draggingFile && (
        <div className="drop-overlay">
          <div className="drop-overlay-message">
            {graphOpen
              ? 'Drop a GFA file to open it, or a BED or CSV file to add it to this graph'
              : 'Drop a GFA file to open it'}
          </div>
        </div>
      )}

      {loadError && !urlDialogOpen && (
        <LoadErrorBanner
          message={loadError}
          downloadUrl={oversizedResultUrl}
          command={oversizedResultCommand}
          onShowDownloadGraphs={showDownloadGraphs}
          onDismiss={() => setLoadError(null)}
        />
      )}

      <main className="app-main">
        <div hidden={page !== 'start'}>
          <StartPage
            graphs={graphSelectionOptions}
            selectedGraphId={selectedIndexedGraph}
            onSelectedGraphIdChange={setSelectedIndexedGraph}
            supportsExtraction={selectedGraphSupportsExtraction}
            selectedGraphIsLocal={selectedGraphIsLocal}
            graphListError={indexedGraphError}
            isLoadingGraphs={isLoadingIndexedGraphs}
            regionPaths={regionPaths}
            selectedRegionPathIndex={selectedRegionPathIndex}
            onSelectedRegionPathIndexChange={setSelectedRegionPathIndex}
            regionPathError={regionPathError}
            isLoadingRegionPaths={isLoadingRegionPaths}
            queryMode={queryMode}
            onQueryModeChange={mode => {
              setQueryMode(mode)
              setQueryError(null)
            }}
            queryText={queryText}
            onQueryTextChange={(text, gene) => {
              setQueryText(text)
              setQueryGene(gene ?? null)
              setQueryError(null)
            }}
            nodeStart={subgraphStartNode}
            onNodeStartChange={setSubgraphStartNode}
            queryError={queryError}
            geneFlank={geneFlank}
            onGeneFlankChange={setGeneFlank}
            nodeMaxNodes={subgraphMaxNodes}
            onNodeMaxNodesChange={setSubgraphMaxNodes}
            regionMaxNodes={regionMaxNodes}
            onRegionMaxNodesChange={setRegionMaxNodes}
            regionHaplotypeGap={regionHaplotypeGap}
            onRegionHaplotypeGapChange={setRegionHaplotypeGap}
            withCoords={extractionWithCoords}
            onWithCoordsChange={setExtractionWithCoords}
            manualRegionReference={manualRegionReference}
            onManualRegionReferenceChange={setManualRegionReference}
            allHaplotypes={regionAllHaplotypes}
            allHaplotypesUnavailable={regionTrackIsRGFA}
            onAllHaplotypesChange={setExtractAllHaplotypes}
            onExplore={handleExplore}
            isExtracting={isExtractingSubgraph || pendingExample !== null}
            jobProgress={gfaidxJobProgress}
            isProcessingGraph={processingGraph}
            processingStep={describeLoadStep(loadStep)}
            bedAnnotations={bedAnnotations}
            selectedBedAnnotation={selectedBedAnnotation}
            onBedAnnotationsChange={handleBedAnnotationsChange}
            onSelectBedAnnotation={handleSelectBedAnnotation}
            onOpenFile={() => fileInputRef.current?.click()}
            examples={
              QUERY_EXAMPLES.filter(example =>
                indexedGraphs.some(graph => graph.id === example.graphId),
              )
            }
            onRunExample={handleRunExample}
            onBackToResults={currentGraph ? () => setPage('results') : null}
          />
        </div>

        {/* Kept laid out while the start page is shown, so the views keep
            their size, zoom and scroll positions. */}
        <div className={page === 'results' ? 'results-page' : 'results-page view-hidden'}>
          <section
            className="visualization-section graph-section"
            ref={graphSectionRef}
          >
            <div className="graph-layout-header">
              <div className="graph-layout-title">
                <div className="view-switch" role="tablist" aria-label="View">
                  {(
                    [
                      ['graph', 'Graph'],
                      ['both', 'Both'],
                      ['structure', 'Structure'],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      role="tab"
                      className={mainView === id ? 'active' : undefined}
                      aria-selected={mainView === id}
                      onClick={() => {
                        if (id !== 'graph') setStructureOpened(true)
                        pickedViewRef.current = id
                        setMainView(id)
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {currentGraph?.sourceRecordCounts && (
                  <div className="graph-layout-counts">
                    {currentGraph.sourceRecordCounts.segments.toLocaleString()} nodes
                    {' · '}
                    {currentGraph.sourceRecordCounts.links.toLocaleString()} edges
                    {' · '}
                    {(currentGraph.paths?.length ?? 0).toLocaleString()} paths
                  </div>
                )}
              </div>
              <div className="figure-export">
                <button
                  className="graph-stats-button"
                  type="button"
                  onClick={() => setStatsDialogOpen(true)}
                  disabled={!currentGraph}
                  title="Statistics of the loaded graph"
                >
                  Statistics
                </button>
                {isBothViews && (
                  <select
                    className="figure-export-format"
                    value={figureView}
                    onChange={event =>
                      setFigureView(event.target.value as 'graph' | 'structure')
                    }
                    aria-label="View to export"
                  >
                    <option value="graph">Graph</option>
                    <option value="structure">Structure</option>
                  </select>
                )}
                <select
                  className="figure-export-format"
                  value={figureFormat}
                  onChange={event => setFigureFormat(event.target.value as FigureFormat)}
                  aria-label="Figure format"
                >
                  <option value="svg">SVG</option>
                  <option value="png">PNG</option>
                </select>
                <button
                  type="button"
                  className="graph-stats-button"
                  onClick={() => exportCurrentFigure(false)}
                  disabled={
                    exportingFigure ||
                    !currentGraph ||
                    (exportView === 'graph' && (!layoutResult || isComputing))
                  }
                >
                  {exportingFigure ? 'Exporting...' : 'Export Figure'}
                </button>
                <HelpIcon
                  wide
                  text={
                    'Saves the view as it is on screen, with its legends below. SVG is vector, so it ' +
                    'stays sharp and can be edited in Inkscape or Illustrator; PNG is 3× the on-screen ' +
                    'size (about 290 dpi).\n\n' +
                    'To include the box you are hovering over (e.g. the copy numbers), press Shift+S ' +
                    'while hovering. With both views shown, Shift+S saves the one under the pointer.'
                  }
                />
              </div>
            </div>
            {figureError && (
              <div className="node-locator-error" role="alert">
                {figureError}
              </div>
            )}
            {nodeLocatorError && (
              <div className="node-locator-error" role="alert">
                {nodeLocatorError}
              </div>
            )}
            {linearLayoutFallbackWarning &&
              mainView !== 'structure' &&
              layoutOptions.linearLayout && (
                <div className="control-warning">{linearLayoutFallbackWarning}</div>
              )}
            {layoutError && (
              <div className="layout-error" role="alert">
                {layoutError}
              </div>
            )}
            {processingGraph ? (
              <div className="loading" style={{ height: canvasHeight }}>
                <div className="spinner"></div>
                <p>
                  {describeLoadStep(loadStep) ?? 'Processing graph...'} (
                  {formatElapsedSeconds(processingElapsedMs)})
                </p>
              </div>
            ) : (
              <div className={isBothViews ? 'views views-both' : 'views'}>
                <div
                  className={
                    mainView === 'structure' && currentGraph
                      ? 'view-column view-hidden'
                      : 'view-column'
                  }
                  style={
                    isBothViews
                      ? {
                          width: graphHasInfoPanel
                            ? canvasWidth + SELECTION_INFO_PANEL_GAP + clampedInfoPanelWidth
                            : canvasWidth,
                        }
                      : undefined
                  }
                  onMouseEnter={() => (hoveredViewRef.current = 'graph')}
                >
                  <form
                    className="view-toolbar node-locator-form"
                    onSubmit={event => {
                      event.preventDefault()
                      handleLocateNode()
                    }}
                  >
                    <input
                      className="control-input node-locator-input"
                      type="search"
                      value={nodeLocatorInput}
                      onChange={event => {
                        setNodeLocatorInput(event.currentTarget.value)
                        setNodeLocatorError(null)
                      }}
                      placeholder="Node ID"
                      aria-label="Node ID to locate"
                      disabled={isComputing || !layoutResult}
                    />
                    <button
                      className="node-locator-button"
                      type="submit"
                      disabled={
                        isComputing || !layoutResult || !nodeLocatorInput.trim()
                      }
                    >
                      Go to Node
                    </button>
                  </form>
                  {isComputing ? (
                    <div className="loading" style={{ height: canvasHeight }}>
                      <div className="spinner"></div>
                      <p>Computing layout... ({formatElapsedSeconds(layoutElapsedMs)})</p>
                      {layoutElapsedMs > 15000 && (
                        <p className="loading-hint">
                          Still working - large graphs, or Linear Layout with a
                          reference path that only covers part of the graph, can
                          take a while.
                        </p>
                      )}
                      <button
                        type="button"
                        className="stop-layout-button"
                        onClick={handleStopLayout}
                      >
                        Stop Layout
                      </button>
                    </div>
                  ) : layoutResult ? (
                    <GraphCanvas
                      layoutResult={layoutResult}
                      graph={currentGraph}
                      width={canvasWidth}
                      height={canvasHeight}
                      isDarkMode={isDarkMode}
                      colorScheme={colorScheme}
                      colorScale={colorScale}
                      zoom={zoom}
                      zoomRequestId={zoomRequestId}
                      onInternalZoomChange={handleCanvasZoomChange}
                      focusNodeId={focusNodeId}
                      focusNodeRequestId={focusNodeRequestId}
                      contigThickness={contigThickness}
                      connectorThickness={connectorThickness}
                      drawLabels={drawLabels}
                      labelLengthThreshold={labelLengthThreshold}
                      drawPaths={drawPaths}
                      linearLayout={appliedLayoutOptions?.linearLayout ?? false}
                      referencePathName={
                        appliedLayoutOptions?.referencePathName ?? ''
                      }
                      visiblePathIds={visiblePathNameSet}
                      filterToSelectedPaths={filterToSelectedPaths}
                      nodeColorOverrides={nodeColorOverrides}
                      csvColorOverrides={csvColorOverrides}
                      nodeLabelOverrides={csvLabelOverrides}
                      nodeCsvMetadata={csvNodeMetadata}
                      geneTrackAnnotations={showGeneTrack ? activeGeneTrack : NO_GENES}
                      geneAnnotations={activeGeneTrack}
                      geneReferencePath={geneReferencePath}
                      geneTrackSource={geneTrackSource}
                      selectedGene={selectedGene}
                      geneHighlights={geneHighlights}
                      onSelectGene={handleSelectGene}
                      onToggleGene={handleToggleGene}
                      onGenePartsChange={handleGenePartsChange}
                      geneZoomRequest={geneZoomRequest}
                      onClearHighlights={handleClearHighlights}
                      stretchHighlights={structureHighlights}
                      stretchHighlightsRequestId={structureHighlightsRequestId}
                      onStretchHighlightsChange={handleStructureHighlightsChange}
                      copyNumberPathNames={copyNumberPathNames}
                      bubbles={currentBubbles}
                      highlightedBubble={highlightedBubble}
                      onHighlightBubble={handleHighlightBubble}
                      focusBubbleRequestId={focusBubbleRequestId}
                      highlightedRoute={pickedTraversal?.nodes ?? null}
                      followedPath={followedPath}
                      onUseAsStartNode={handleUseAsStartNode}
                      infoPanelWidth={clampedInfoPanelWidth}
                      infoPanelMaxWidth={maxInfoPanelWidth}
                      onInfoPanelWidthChange={setInfoPanelWidth}
                      figureRef={graphFigureRef}
                    />
                  ) : currentGraph ? (
                    <div className="placeholder" style={{ height: canvasHeight }}>
                      <div className="placeholder-content">
                        <p>
                          This graph has {graphNodeCount.toLocaleString()} nodes,
                          so it isn't drawn until you ask for it.
                        </p>
                        <button
                          type="button"
                          className="compute-button graph-layout-compute-button"
                          onClick={handleComputeLayout}
                          disabled={!worker}
                        >
                          Compute Layout
                        </button>
                        {isLargeGraph && (
                          <p className="placeholder-warning">
                            This graph has {graphNodeCount.toLocaleString()}{' '}
                            nodes, more than the{' '}
                            {LARGE_GRAPH_NODE_WARNING_THRESHOLD.toLocaleString()}{' '}
                            layout tends to stay comfortable at. Laying it out
                            may be slow or use a lot of memory - you can still
                            try it, or use "Download Current Graph" in the File
                            menu and process it with a desktop tool instead.
                          </p>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="placeholder" style={{ height: canvasHeight }}>
                      <p>Load a GFA file from the File menu to get started</p>
                    </div>
                  )}
                  {currentGraph && (
                    <LayoutBar
                      options={layoutOptions}
                      onChange={setLayoutOptions}
                      hasPathsInGraph={hasPathsInGraph}
                      canOrderByNodeId={hasNumericNodeIds}
                      paths={currentGraph.paths ?? []}
                      repeatedPathNames={repeatedPathNames}
                      needsReferencePath={linearLayoutNeedsReferencePath}
                      onDownloadGfa={() => void handleDownloadGfa()}
                      canDownloadGfa={
                        currentGraphGfaFile !== null || currentGraphTicket !== null
                      }
                      downloadingGfa={downloadingGfa}
                    />
                  )}
                </div>
                {currentGraph && (mainView !== 'graph' || structureOpened) && (
                  <div
                    className={
                      mainView === 'graph' ? 'view-column view-hidden' : 'view-column'
                    }
                    style={
                      isBothViews
                        ? {
                            width: graphHasInfoPanel
                              ? canvasWidth
                              : canvasWidth + SELECTION_INFO_PANEL_GAP + clampedInfoPanelWidth,
                          }
                        : undefined
                    }
                    onMouseEnter={() => (hoveredViewRef.current = 'structure')}
                  >
                    <SyntenyView
                      graph={currentGraph}
                      pickedReferencePath={haplotypeReference}
                      preferredReferencePath={layoutOptions.referencePathName}
                      onReferencePathChange={setHaplotypeReference}
                      onDownload={saveGfaTextAsFile}
                      genes={activeGeneTrack}
                      genesReferencePath={geneReferencePath}
                      geneSource={geneTrackSource}
                      selectedGene={selectedGene}
                      geneHighlights={geneHighlights}
                      onSelectGene={handleSelectGene}
                      onToggleGene={handleToggleGene}
                      onGenePartsChange={handleGenePartsChange}
                      onClearHighlights={handleClearHighlights}
                      colorScale={colorScale}
                      isDarkMode={isDarkMode}
                      width={canvasWidth}
                      height={canvasHeight}
                      infoPanelWidth={clampedInfoPanelWidth}
                      infoPanelMaxWidth={maxInfoPanelWidth}
                      onInfoPanelWidthChange={setInfoPanelWidth}
                      showInfoPanel={!isBothViews || !graphHasInfoPanel}
                      highlights={structureHighlights}
                      onHighlightsChange={handleStructureHighlightsChange}
                      figureRef={structureFigureRef}
                      initialSettings={graphOrigin.structureSettings}
                    />
                  </div>
                )}
              </div>
            )}
          </section>

          <details
            className="disclosure more-options"
            open={moreOptionsOpen}
            onToggle={event => setMoreOptionsOpen(event.currentTarget.open)}
          >
            <summary>More options</summary>
            <section className="visualization-section controls-section">
              <div
                className="view-switch"
                role="tablist"
                aria-label="Graph controls"
              >
                {CONTROL_TABS.map(tab => (
                  <button
                    key={tab.id}
                    type="button"
                    className={controlTab === tab.id ? 'active' : undefined}
                    onClick={() => setControlTab(tab.id)}
                    role="tab"
                    aria-selected={controlTab === tab.id}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {/* Tabs stay mounted and are only hidden, so e.g. the path list
                  keeps its search text and scroll position between visits. */}
            <div hidden={controlTab !== 'display'}>
              <DisplayControls
                isComputing={isComputing}
                zoom={displayZoom}
                onZoomChange={handleControlZoomChange}
                colorScheme={colorScheme}
                onColorSchemeChange={setColorScheme}
                colorScale={colorScale}
                onColorScaleChange={setColorScale}
                haplotypeCount={legendWalkIndex?.haplotypes.length ?? 0}
                noHaplotypesMessage={
                  currentGraph && legendWalkIndex
                    ? noHaplotypesMessage(currentGraph, legendWalkIndex)
                    : null
                }
                rgfaMaxRank={currentGraph ? getRGFAMaxRank(currentGraph) : null}
                geneLegend={geneLegend}
                isDarkMode={isDarkMode}
                drawLabels={drawLabels}
                onDrawLabelsChange={setDrawLabels}
                hasGeneTrack={activeGeneTrack.length > 0}
                geneTrackSource={geneTrackSource}
                showGeneTrack={showGeneTrack}
                onShowGeneTrackChange={setShowGeneTrack}
              />
            </div>
            <div hidden={controlTab !== 'paths'}>
              <div className="settings-tab-content">
                <div className="control-group">
                  <label>
                    <input
                      type="checkbox"
                      checked={drawPaths}
                      onChange={e => setDrawPaths(e.target.checked)}
                      disabled={isComputing || !hasPathsInGraph}
                    />{' '}
                    List Paths{!hasPathsInGraph && ' (no paths present)'}
                  </label>
                  <div className="control-hint">
                    Show the path list. Select paths there to draw overlays.
                  </div>
                </div>
              </div>
              {drawPaths &&
                currentGraph?.paths &&
                currentGraph.paths.length > 0 && (
                  <PathsLegend
                    paths={currentGraph.paths}
                    isDarkMode={isDarkMode}
                    selectedPathNames={visiblePathNames}
                    onTogglePath={handleTogglePath}
                    onSelectAll={handleSelectAllPaths}
                    onDeselectAll={handleDeselectAllPaths}
                    filterToSelectedPaths={filterToSelectedPaths}
                    onFilterToSelectedPathsChange={setFilterToSelectedPaths}
                    onColorPathNodes={handleColorPathNodes}
                    onClearNodeColors={handleClearPathNodeColors}
                    copyNumberPathNames={copyNumberPathNames}
                    onToggleCopyNumberPath={handleToggleCopyNumberPath}
                    hasCopyNumberTrack={
                      !!appliedLayoutOptions?.linearLayout &&
                      !!appliedLayoutOptions?.referencePathName
                    }
                    followedPathName={followedPathName}
                    followNote={
                      followedPath?.referencePath
                        ? `relative to ${followedPath.referencePath}`
                        : 'relative to each node\'s + strand (no reference)'
                    }
                    onFollowPath={setFollowedPathName}
                  />
                )}
            </div>
            <div hidden={controlTab !== 'bubbles'}>
              <BubblesPanel
                bubbles={currentBubbles}
                graph={currentGraph}
                isActive={moreOptionsOpen && controlTab === 'bubbles'}
                isDarkMode={isDarkMode}
                highlightedBubble={highlightedBubble}
                onShowBubble={handleShowBubble}
                pickedReferencePath={haplotypeReference}
                preferredReferencePath={layoutOptions.referencePathName}
                pickedTraversalId={pickedTraversal?.id ?? null}
                onPickTraversal={setPickedTraversal}
                origin={graphOrigin.lines}
                onDownload={saveGfaTextAsFile}
              />
            </div>
            <div hidden={controlTab !== 'haplotypes'}>
              <HaplotypesPanel
                graph={currentGraph}
                isActive={moreOptionsOpen && controlTab === 'haplotypes'}
                referencePath={haplotypeReference}
                preferredReferencePath={layoutOptions.referencePathName}
                onReferencePathChange={setHaplotypeReference}
                origin={graphOrigin.lines}
                queryHaplotypeGapBp={graphOrigin.haplotypeGapBp ?? null}
                onDownload={saveGfaTextAsFile}
              />
            </div>
            <div hidden={controlTab !== 'advanced'}>
              <AdvancedControls
                options={layoutOptions}
                onChange={setLayoutOptions}
                isComputing={isComputing}
                contigThickness={contigThickness}
                onContigThicknessChange={setContigThickness}
                connectorThickness={connectorThickness}
                onConnectorThicknessChange={setConnectorThickness}
                labelLengthThreshold={labelLengthThreshold}
                onLabelLengthThresholdChange={setLabelLengthThreshold}
              />
            </div>
            <div hidden={controlTab !== 'styling'}>
              <NodeStyleCsvPanel
                filesRef={stylingFilesRef}
                hasGraph={!!currentGraph}
                onLoadCsv={handleLoadNodeStyleCsv}
                onClearCsv={handleClearNodeStyleCsv}
                csvInfo={nodeStyleCsvInfo}
                onLoadGeneTrackBed={handleLoadGeneTrackBed}
                onClearGeneTrack={handleClearGeneTrack}
                geneTrackFileName={geneTrackFileName}
                geneTrackCount={geneTrackAnnotations.length}
              />
            </div>
            </section>
          </details>
        </div>
      </main>

      {/* Hidden file input */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".gfa,.gfa1,.gfa2"
        style={{ display: 'none' }}
        onChange={handleLoadFromFile}
      />

      {/* URL Dialog */}
      {urlDialogOpen && (
        <div
          className="dialog-overlay"
          onClick={() => {
            setUrlDialogOpen(false)
            setLoadError(null)
            setUrlInput('')
          }}
        >
          <div className="dialog-content" onClick={e => e.stopPropagation()}>
            <div className="dialog-header">
              <h2>Open GFA from URL</h2>
              <button
                className="dialog-close"
                onClick={() => {
                  setUrlDialogOpen(false)
                  setLoadError(null)
                  setUrlInput('')
                }}
              >
                ×
              </button>
            </div>
            <div className="dialog-body">
              <div style={{ marginBottom: '15px' }}>
                <label
                  htmlFor="url-input"
                  style={{
                    display: 'block',
                    marginBottom: '8px',
                    fontWeight: 500,
                  }}
                >
                  GFA File URL:
                </label>
                <input
                  id="url-input"
                  type="text"
                  value={urlInput}
                  onChange={e => setUrlInput(e.target.value)}
                  placeholder="https://example.com/graph.gfa"
                  disabled={loadingFile}
                  onKeyDown={e => {
                    if (e.key === 'Enter' && !loadingFile) {
                      handleLoadFromURL()
                    }
                  }}
                  style={{
                    width: '100%',
                    padding: '8px',
                    fontSize: '14px',
                    border: isDarkMode ? '1px solid #444' : '1px solid #ddd',
                    borderRadius: '4px',
                    background: isDarkMode ? '#1a1a1a' : 'white',
                    color: isDarkMode ? '#e0e0e0' : '#333',
                  }}
                />
              </div>
              {loadError && (
                <div
                  style={{
                    padding: '10px',
                    marginBottom: '15px',
                    background: '#fee',
                    border: '1px solid #fcc',
                    borderRadius: '4px',
                    color: '#c33',
                    fontSize: '13px',
                  }}
                >
                  {loadError}
                </div>
              )}
              <div
                style={{
                  display: 'flex',
                  gap: '10px',
                  justifyContent: 'flex-end',
                }}
              >
                <button
                  onClick={() => {
                    setUrlDialogOpen(false)
                    setLoadError(null)
                    setUrlInput('')
                  }}
                  disabled={loadingFile}
                  style={{
                    padding: '8px 16px',
                    fontSize: '14px',
                    border: isDarkMode ? '1px solid #444' : '1px solid #ddd',
                    borderRadius: '4px',
                    background: isDarkMode ? '#2a2a2a' : '#f5f5f5',
                    color: isDarkMode ? '#e0e0e0' : '#333',
                    cursor: loadingFile ? 'not-allowed' : 'pointer',
                  }}
                >
                  Cancel
                </button>
                <button
                  onClick={handleLoadFromURL}
                  disabled={loadingFile || !urlInput.trim()}
                  style={{
                    padding: '8px 16px',
                    fontSize: '14px',
                    border: 'none',
                    borderRadius: '4px',
                    background:
                      loadingFile || !urlInput.trim() ? '#ccc' : '#0066cc',
                    color: 'white',
                    cursor:
                      loadingFile || !urlInput.trim()
                        ? 'not-allowed'
                        : 'pointer',
                  }}
                >
                  {loadingFile ? 'Loading...' : 'Load'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {downloadGraphsOpen && (
        <DownloadGraphsDialog
          graphs={indexedGraphs}
          selectedGraphId={selectedIndexedGraph}
          onClose={closeDownloadGraphs}
        />
      )}

      {/* Statistics Dialog */}
      {statsDialogOpen && currentGraph && (
        <div
          className="dialog-overlay"
          onClick={() => setStatsDialogOpen(false)}
        >
          <div className="dialog-content" onClick={e => e.stopPropagation()}>
            <div className="dialog-header">
              <h2>Graph Statistics</h2>
              <button
                className="dialog-close"
                onClick={() => setStatsDialogOpen(false)}
              >
                ×
              </button>
            </div>
            <div className="dialog-body">
              <StatsPanel
                graph={currentGraph}
                layoutDuration={layoutDuration}
                bubbles={currentBubbles}
              />
              <div className="stats-section">
                <h3>Length Distribution</h3>
                <LengthDistribution
                  graph={currentGraph}
                  isDarkMode={isDarkMode}
                  width={700}
                  height={220}
                />
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export default App
