// The Structure view: the reference on top (with its genes), then one row per
// structure (haplotypes whose synteny blocks match), each block colored by
// the reference position it follows, inverted blocks below the line, and
// ribbons between neighbouring rows. Blocks come from halSynteny's chaining
// (utils/halSynteny, halsynteny_wasm/) of anchors taken from the graph.

import { type Ref, useCallback, useEffect, useId, useImperativeHandle, useMemo, useRef, useState } from 'react'
import type { Graph } from '../types'
import { type ColorScaleName, colorScaleGradient, colorScaleStops } from '../utils/colorScales'
import { haplotypesToFasta } from '../utils/fasta'
import { type FigureHandle, type FigureLegend, exportFigure, figureFileName } from '../utils/figureExport'
import {
  GENE_MINUS_COLOR,
  GENE_PLUS_COLOR,
  type GeneHighlight,
  cutOffSummary,
  describeGeneInGraph,
  geneHighlightIntervals,
  geneInSpan,
  getGeneNodeMap,
  listGenes,
  selectedGeneDetails,
} from '../utils/geneNodes'
import { type GeneRecord, stripPanSNPrefix } from '../utils/geneTrackBed'
import { chainAnchors } from '../utils/halSynteny'
import { HelpIcon } from './HelpIcon'
import { SearchSelect } from './SearchSelect'
import { SELECTION_INFO_PANEL_DEFAULT_WIDTH, type SelectionInfo, SelectionInfoPanel } from './SelectionInfoPanel'
import {
  DEFAULT_SYNTENY_SETTINGS,
  type StructureOrder,
  type SyntenyBlocks,
  type SyntenySettings,
  buildSyntenyBlocks,
  findWalk,
  groupStructures,
  orderStructures,
} from '../utils/syntenyBlocks'
import {
  LABEL_WIDTH,
  type SyntenyHit,
  type SyntenyScene,
  drawSynteny,
  formatPosition,
  headerHeight,
  hitTest,
  rowScrollTop,
  rowsHeight,
  STRETCH_PICK_COLORS,
  highlightLegend,
  stretchPickColor,
  syntenyFigureTheme,
} from '../utils/syntenyDraw'
import {
  type PickedStretch,
  type StretchPick,
  type StructureHighlight,
  findHaplotypes,
  matchRow,
  packGenes,
  pickedStretches,
  rowsExtent,
  spanCoverage,
  stretchNodes,
  stretchPickAt,
  syntenyRows,
} from '../utils/syntenyLayout'
import {
  type HaploWalk,
  type WalkIndex,
  compareToReference,
  getWalkIndex,
  noHaplotypesMessage,
  resolveReferencePath,
} from '../utils/walkIndex'

interface SyntenyViewProps {
  graph: Graph
  // The Haplotypes tab's reference, and the linear layout's, as in that tab.
  pickedReferencePath: string | null
  preferredReferencePath: string
  // Picking the reference here sets the Haplotypes tab's too (see App).
  onReferencePathChange?: (pathName: string) => void
  // Genes annotated on genesReferencePath (shown when it is the reference).
  genes: GeneRecord[]
  genesReferencePath: string
  // Where the genes come from, for the info panel.
  geneSource?: string | null
  // The gene open in the info panel and the genes highlighted, shared with
  // the graph view (see App): a click on a gene opens it alone (`alone`),
  // ⌘/Ctrl/Shift+click adds or removes it.
  selectedGene?: GeneRecord | null
  geneHighlights?: GeneHighlight[]
  onSelectGene?: (gene: GeneRecord | null, alone?: boolean) => void
  onToggleGene?: (gene: GeneRecord) => void
  onGenePartsChange?: (parts: ReadonlySet<string>) => void
  // A click on empty space drops every highlight (App).
  onClearHighlights?: () => void
  colorScale: ColorScaleName
  isDarkMode: boolean
  width: number
  height: number
  infoPanelWidth?: number
  infoPanelMaxWidth?: number
  onInfoPanelWidthChange?: (width: number) => void
  // False when the graph view's info panel, next to this view, serves both.
  showInfoPanel?: boolean
  // Blocks or stretches clicked in the rows, highlighted here and in the
  // graph (kept by App, which zooms the graph to them all when zoom is set).
  highlights?: StructureHighlight[]
  onHighlightsChange?: (highlights: StructureHighlight[], zoom: boolean) => void
  // For the app's Export button and shortcut.
  figureRef?: Ref<FigureHandle>
  // Saves a file (the haplotypes' FASTA, as in the Haplotypes tab).
  onDownload?: (content: string | string[], filename: string) => void
  // The Min. block and Max. gap to start with (an example's), instead of the
  // defaults. The view is made anew for each graph.
  initialSettings?: SyntenySettings
}

// Blocks per walk index, reference and settings, so switching views or
// settings back doesn't run halSynteny again. A failed run is dropped.
const blocksCache = new WeakMap<WalkIndex, Map<string, Promise<SyntenyBlocks>>>()

function getBlocks(
  walkIndex: WalkIndex,
  referencePath: string,
  settings: SyntenySettings,
): Promise<SyntenyBlocks> {
  let cache = blocksCache.get(walkIndex)
  if (!cache) {
    cache = new Map()
    blocksCache.set(walkIndex, cache)
  }
  const key = `${referencePath}\n${settings.minBlockSize}\n${settings.maxAnchorDistance}`
  let blocks = cache.get(key)
  if (!blocks) {
    blocks = buildSyntenyBlocks(walkIndex, findWalk(walkIndex, referencePath)!, settings, chainAnchors)
    cache.set(key, blocks)
    blocks.catch(() => cache.delete(key))
  }
  return blocks
}

function formatElapsedSeconds(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000)
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return minutes > 0 ? `${minutes}m ${seconds}s` : `${seconds}s`
}

const RIGHT_MARGIN = 12
// Room left for a gene's name between genes in one lane, in px.
const GENE_NAME_ROOM = 70
const NO_GENE_PARTS: ReadonlySet<string> = new Set()
const NO_HIGHLIGHTS: StructureHighlight[] = []
const NO_GENE_HIGHLIGHTS: GeneHighlight[] = []
const NO_GENES: GeneRecord[] = []
// The key that adds a block to the highlights (Ctrl+click is a right click
// on a Mac); Shift works too.
const ADD_KEY = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl'
// Haplotype names listed under the search box while typing.
const MAX_SUGGESTIONS = 8
// Module-level so SearchSelect's search text is computed once.
const walkLabel = (pathName: string) => pathName

export function SyntenyView({
  graph,
  pickedReferencePath,
  preferredReferencePath,
  onReferencePathChange,
  genes,
  genesReferencePath,
  geneSource = null,
  selectedGene = null,
  geneHighlights = NO_GENE_HIGHLIGHTS,
  onSelectGene,
  onToggleGene,
  onGenePartsChange,
  onClearHighlights,
  colorScale,
  isDarkMode,
  width,
  height: maxHeight,
  infoPanelWidth = SELECTION_INFO_PANEL_DEFAULT_WIDTH,
  infoPanelMaxWidth = infoPanelWidth,
  onInfoPanelWidthChange,
  showInfoPanel = true,
  highlights = NO_HIGHLIGHTS,
  onHighlightsChange,
  figureRef,
  onDownload,
  initialSettings = DEFAULT_SYNTENY_SETTINGS,
}: SyntenyViewProps) {
  const walkIndex = useMemo(() => getWalkIndex(graph), [graph])
  const unavailable = noHaplotypesMessage(graph, walkIndex)
  const referencePath = unavailable
    ? null
    : resolveReferencePath(walkIndex, pickedReferencePath, preferredReferencePath)
  const walkNames = useMemo(
    () => walkIndex.haplotypes.flatMap(haplotype => haplotype.walks.map(walk => walk.pathName)),
    [walkIndex],
  )
  const referencePicker = (id: string) => (
    <div className="synteny-reference">
      <SearchSelect
        id={id}
        items={walkNames}
        selectedIndex={referencePath ? walkNames.indexOf(referencePath) : -1}
        getLabel={walkLabel}
        onSelect={index => onReferencePathChange?.(walkNames[index]!)}
        placeholder="Choose a reference walk..."
      />
    </div>
  )

  const [settings, setSettings] = useState<SyntenySettings>(initialSettings)
  const [settingsText, setSettingsText] = useState({
    minBlockSize: String(initialSettings.minBlockSize / 1000),
    maxAnchorDistance: String(initialSettings.maxAnchorDistance / 1000),
  })
  const [order, setOrder] = useState<StructureOrder>('similar')
  const [optionsOpen, setOptionsOpen] = useState(false)
  // Walks left out of the last FASTA download (through nodes without sequence).
  const [fastaSkipped, setFastaSkipped] = useState(0)
  const [result, setResult] = useState<{ key: string; blocks: SyntenyBlocks } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [startedAt, setStartedAt] = useState<number | null>(null)
  const [elapsedMs, setElapsedMs] = useState(0)

  const blocksKey = referencePath
    ? `${referencePath}\n${settings.minBlockSize}\n${settings.maxAnchorDistance}`
    : null
  useEffect(() => {
    if (!referencePath || !blocksKey) return
    let current = true
    setError(null)
    setStartedAt(Date.now())
    getBlocks(walkIndex, referencePath, settings)
      .then(blocks => {
        if (current) setResult({ key: blocksKey, blocks })
      })
      .catch(reason => {
        if (current) setError(reason instanceof Error ? reason.message : String(reason))
      })
      .finally(() => {
        if (current) setStartedAt(null)
      })
    return () => {
      current = false
    }
  }, [walkIndex, referencePath, settings, blocksKey])

  useEffect(() => {
    if (startedAt === null) return
    setElapsedMs(Date.now() - startedAt)
    const id = window.setInterval(() => setElapsedMs(Date.now() - startedAt), 250)
    return () => window.clearInterval(id)
  }, [startedAt])

  const blocks = result && result.key === blocksKey ? result.blocks : null
  const sharedBp = useMemo(
    () => (referencePath ? compareToReference(walkIndex, referencePath)?.sharedBp : undefined),
    [walkIndex, referencePath],
  )
  const structures = useMemo(() => {
    if (!blocks || !sharedBp) return []
    return orderStructures(
      groupStructures(blocks, walkIndex, sharedBp, blocks.settings.maxAnchorDistance),
      blocks,
      order,
    )
  }, [blocks, walkIndex, sharedBp, order])

  // Haplotypes found by name, and the one the search is on. Typing only lists
  // suggestions; Enter or picking one runs the search.
  const [searchText, setSearchText] = useState('')
  const [suggestionsOpen, setSuggestionsOpen] = useState(false)
  // -1: none picked with the arrow keys, so Enter searches the typed text.
  const [activeSuggestion, setActiveSuggestion] = useState(-1)
  const [search, setSearch] = useState('')
  const [matchIndex, setMatchIndex] = useState(0)
  const matches = useMemo(
    () => (blocks ? findHaplotypes(walkIndex, blocks.reference.haplotype, structures, search) : []),
    [blocks, walkIndex, structures, search],
  )
  const currentMatchIndex = Math.min(matchIndex, matches.length - 1)
  const currentMatch = matches[currentMatchIndex] ?? null
  // Set when the search moves, so the view scrolls to the haplotype's row.
  const scrollToMatch = useRef(false)
  const goToMatch = (index: number) => {
    setMatchIndex(index)
    scrollToMatch.current = true
  }
  const findHaplotype = (text: string) => {
    setSearchText(text)
    setSearch(text)
    setSuggestionsOpen(false)
    goToMatch(0)
  }
  const stepMatch = (step: number) =>
    goToMatch((currentMatchIndex + step + matches.length) % matches.length)
  const haplotypeListId = useId()
  const haplotypeNames = useMemo(
    () =>
      blocks
        ? [blocks.reference.haplotype, ...structures.flatMap(structure => structure.haplotypes)].map(
            h => walkIndex.haplotypes[h]!.key,
          )
        : [],
    [blocks, structures, walkIndex],
  )
  // Names containing the typed text (the first few, and how many in all).
  const suggestions = useMemo(() => {
    const needle = searchText.trim().toLowerCase()
    const names = needle ? haplotypeNames.filter(name => name.toLowerCase().includes(needle)) : []
    return { names: names.slice(0, MAX_SUGGESTIONS), total: names.length }
  }, [haplotypeNames, searchText])
  const onSearchKey = (event: React.KeyboardEvent<HTMLInputElement>) => {
    const listed = suggestionsOpen ? suggestions.names.length : 0
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (listed === 0) return
      const step = event.key === 'ArrowDown' ? 1 : -1
      setActiveSuggestion(activeSuggestion < 0 && step < 0 ? listed - 1 : (activeSuggestion + step + listed) % listed)
    } else if (event.key === 'Enter') {
      const picked = listed > 0 ? suggestions.names[activeSuggestion] : undefined
      if (picked !== undefined) findHaplotype(picked)
      else if (searchText.trim() === search.trim() && matches.length > 0) {
        setSuggestionsOpen(false)
        stepMatch(event.shiftKey ? -1 : 1)
      } else findHaplotype(searchText)
    } else if (event.key === 'Escape') {
      if (suggestionsOpen) setSuggestionsOpen(false)
      else findHaplotype('')
    }
  }

  // Expanded structures, by their first haplotype (stable across orderings).
  const [expanded, setExpanded] = useState<ReadonlySet<number>>(new Set())
  useEffect(() => setExpanded(new Set()), [blocks])
  const expandedIndices = useMemo(
    () =>
      new Set(
        structures.flatMap((structure, s) => (expanded.has(structure.haplotypes[0]!) ? [s] : [])),
      ),
    [structures, expanded],
  )
  // The haplotype the search is on gets its own row under its structure.
  // Haplotypes kept from Find haplotype (or ⌘/Ctrl/Shift+click on a name):
  // whole-haplotype highlights, each shown on its own row, like the one the
  // search is on.
  const keptHaplotypes = useMemo(
    () =>
      highlights.flatMap(highlight =>
        highlight.pick.kind === 'whole'
          ? [{ id: highlight.id, haplotype: highlight.pick.haplotypes[0]!, color: highlight.color }]
          : [],
      ),
    [highlights],
  )
  const shownMatches = useMemo(() => {
    const structureOf = new Map<number, number>()
    structures.forEach((structure, s) => structure.haplotypes.forEach(h => structureOf.set(h, s)))
    return [
      ...(currentMatch ? [currentMatch] : []),
      ...keptHaplotypes.map(({ haplotype }) => ({ haplotype, structure: structureOf.get(haplotype) ?? -1 })),
    ]
  }, [currentMatch, keptHaplotypes, structures])
  const rows = useMemo(
    () => (blocks ? syntenyRows(blocks, walkIndex, structures, expandedIndices, shownMatches) : []),
    [blocks, walkIndex, structures, expandedIndices, shownMatches],
  )
  const labels = useMemo(
    () =>
      rows.map(row => {
        if (row.kind === 'reference') return `${referencePath} (reference)`
        const key = walkIndex.haplotypes[row.haplotype]!.key
        if (row.kind === 'haplotype') return `      ${key}`
        const marker = row.count > 1 ? (expandedIndices.has(row.structure) ? '▾ ' : '▸ ') : '   '
        return `${marker}×${row.count}  ${key}`
      }),
    [rows, walkIndex, referencePath, expandedIndices],
  )

  // Horizontal view: bp at the data area's left edge and bp per px, fitted
  // to all rows whenever the blocks change.
  const dataWidth = Math.max(50, width - LABEL_WIDTH - RIGHT_MARGIN)
  const [view, setView] = useState({ xStart: 0, bpPerPx: 1 })
  const fit = useCallback(() => {
    if (rows.length === 0) return
    const [min, max] = rowsExtent(rows)
    setView({ xStart: min, bpPerPx: Math.max(1e-3, (max - min) / dataWidth) })
  }, [rows, dataWidth])
  // Resizing the view (e.g. switching between Both and Structure) keeps the
  // same stretch in view. Before the fit below, which wins when both happen.
  const lastDataWidth = useRef(dataWidth)
  useEffect(() => {
    const previous = lastDataWidth.current
    lastDataWidth.current = dataWidth
    if (previous !== dataWidth) {
      setView(current => ({ ...current, bpPerPx: (current.bpPerPx * previous) / dataWidth }))
    }
  }, [dataWidth])
  const fittedFor = useRef<SyntenyBlocks | null>(null)
  useEffect(() => {
    if (blocks && fittedFor.current !== blocks && rows.length > 0) {
      fittedFor.current = blocks
      fit()
    }
  }, [blocks, rows, fit])

  // Genes only when they are on this reference, with coordinates to match.
  const referenceWalk = useMemo(() => {
    const ref = referencePath ? findWalk(walkIndex, referencePath) : null
    return ref ? walkIndex.haplotypes[ref.haplotype]!.walks[ref.walk]! : null
  }, [walkIndex, referencePath])
  // Only the reference's chromosome's: a BED file can list every chromosome.
  const referenceGenes = useMemo(() => {
    if (!referenceWalk || referenceWalk.start == null || referencePath !== genesReferencePath) {
      return NO_GENES
    }
    const contig = stripPanSNPrefix(referenceWalk.contig)
    return genes.filter(gene => stripPanSNPrefix(gene.chrom) === contig)
  }, [genes, genesReferencePath, referencePath, referenceWalk])
  const genesShown = referenceGenes.length > 0
  const geneLanes = useMemo(() => {
    if (!blocks || !genesShown) return null
    return packGenes(
      referenceGenes,
      blocks.referenceStart,
      blocks.referenceStart + blocks.referenceLength,
      GENE_NAME_ROOM * view.bpPerPx,
      3,
    )
  }, [blocks, referenceGenes, genesShown, view.bpPerPx])
  // Genes the graph's edge cuts off, e.g. "PLG: 23%, 3′ end outside".
  const cutOffGenes = useMemo(() => {
    if (!blocks || !genesShown) return []
    const start = blocks.referenceStart
    const end = start + blocks.referenceLength
    return referenceGenes.flatMap(gene => {
      const part = gene.end > start && gene.start < end ? geneInSpan(gene, start, end) : null
      return part ? [cutOffSummary(gene.name, part)] : []
    })
  }, [blocks, referenceGenes, genesShown])

  // The info panel: the genes' places in the graph (the same cached map as
  // the graph view's), the list while no gene is open, the open gene, and its
  // ticked parts' reference intervals, highlighted on every row. The view
  // isn't zoomed to them, so all the structures stay in sight.
  const geneMap = useMemo(() => {
    if (genes.length === 0) return null
    const result = getGeneNodeMap(graph, genes, genesReferencePath)
    return 'map' in result ? result.map : null
  }, [graph, genes, genesReferencePath])
  const geneList = useMemo(() => (geneMap && genesShown ? listGenes(geneMap) : []), [geneMap, genesShown])
  const selectedGeneParts =
    geneHighlights.find(highlight => highlight.gene === selectedGene)?.parts ?? NO_GENE_PARTS
  const highlightedGenes = useMemo(
    () => new Set(geneHighlights.map(highlight => highlight.gene)),
    [geneHighlights],
  )
  const selectedGeneInfo = useMemo(
    (): SelectionInfo | null =>
      selectedGene && {
        kind: 'gene',
        gene: selectedGene,
        source: geneSource,
        ...(geneMap
          ? selectedGeneDetails(graph, geneMap, selectedGene)
          : { referencePathName: '', referenceNodeNames: [], inGraph: null, parts: [] }),
        selectedParts: selectedGeneParts,
      },
    [selectedGene, selectedGeneParts, geneMap, graph, geneSource],
  )
  const picked = useMemo(
    () =>
      genesShown && geneHighlights.length > 0
        ? geneHighlightIntervals(geneHighlights)
        : null,
    [geneHighlights, genesShown],
  )
  const closeGene = useCallback(() => onSelectGene?.(null), [onSelectGene])

  // Blocks or stretches outside blocks clicked in the rows: each in all of a
  // structure's haplotypes from its own row, or in one listed haplotype.
  // Outlined here in their colors, and their nodes highlighted in the graph.
  // A click picks one, ⌘/Ctrl/Shift+click adds or removes one; new blocks
  // drop them all.
  useEffect(() => {
    onHighlightsChange?.([], false)
  }, [blocks, onHighlightsChange])
  const highlightStretches = useMemo(
    () =>
      blocks
        ? highlights.map(highlight => ({
            color: stretchPickColor(highlight.color, isDarkMode),
            stretches: pickedStretches(blocks, walkIndex, highlight.pick),
          }))
        : [],
    [highlights, blocks, walkIndex, isDarkMode],
  )
  const panelHighlights = useMemo(
    () =>
      highlights.map(({ id, color, title, detail }) => ({
        id,
        color: stretchPickColor(color, isDarkMode),
        title,
        detail,
      })),
    [highlights, isDarkMode],
  )
  const togglePick = (pick: StretchPick | null, add: boolean) => {
    if (!blocks) return
    if (!pick) return
    const id = JSON.stringify(pick)
    const existing = highlights.find(highlight => highlight.id === id)
    if (add) {
      if (existing) {
        onHighlightsChange?.(highlights.filter(highlight => highlight !== existing), false)
        return
      }
      // The first color no highlight has, or round again.
      const used = new Set(highlights.map(highlight => highlight.color % STRETCH_PICK_COLORS.length))
      let color = 0
      while (used.has(color) && color < STRETCH_PICK_COLORS.length) color++
      if (color === STRETCH_PICK_COLORS.length) color = highlights.length
      onHighlightsChange?.([...highlights, newHighlight(id, pick, color)], true)
      return
    }
    if (existing && highlights.length === 1) onHighlightsChange?.([], false)
    else onHighlightsChange?.([existing ?? newHighlight(id, pick, 0)], true)
  }
  // Keeps a whole haplotype highlighted (toggle: or drops it if kept).
  const keepHaplotype = (haplotype: number, toggle: boolean) => {
    const pick: StretchPick = { haplotypes: [haplotype], kind: 'whole' }
    if (!toggle && highlights.some(highlight => highlight.id === JSON.stringify(pick))) return
    togglePick(pick, true)
  }
  // The haplotype the + Add button keeps: the one the search is on, or the
  // first match of what is typed. Not the reference.
  const keepTarget = (() => {
    const text = searchText.trim()
    if (!text || !blocks) return null
    const match =
      text === search.trim()
        ? currentMatch
        : (findHaplotypes(walkIndex, blocks.reference.haplotype, structures, text)[0] ?? null)
    return match && match.structure >= 0 ? match.haplotype : null
  })()
  const keepSearched = () => {
    if (keepTarget === null) return
    keepHaplotype(keepTarget, false)
    findHaplotype('')
  }
  const newHighlight = (id: string, pick: StretchPick, color: number): StructureHighlight => {
    const stretches = pickedStretches(blocks!, walkIndex, pick)
    return {
      id,
      pick,
      color,
      stretches,
      nodes: stretchNodes(walkIndex, stretches),
      ...describePick(blocks!, walkIndex, pick, stretches),
    }
  }

  const found = useMemo(
    () =>
      matches.length > 0
        ? {
            rows: new Set(matches.map(match => matchRow(rows, match))),
            current: currentMatch ? matchRow(rows, currentMatch) : -1,
          }
        : null,
    [matches, currentMatch, rows],
  )

  const scene: SyntenyScene | null = useMemo(
    () =>
      blocks && rows.length > 0
        ? {
            blocks,
            rows,
            labels,
            geneLanes,
            stops: colorScaleStops(colorScale, isDarkMode),
            isDarkMode,
            minOverlap: blocks.settings.minBlockSize / 10,
            found,
            selectedGenes: genesShown
              ? new Set([...highlightedGenes, ...(selectedGene ? [selectedGene] : [])])
              : undefined,
            picked,
            highlights: highlightStretches,
          }
        : null,
    [blocks, rows, labels, geneLanes, colorScale, isDarkMode, found, genesShown, selectedGene, highlightedGenes, picked, highlightStretches],
  )

  // As tall as the rows need, up to the space the app gives the view.
  const height = scene
    ? Math.min(maxHeight, headerHeight(scene) + rowsHeight(scene) + 40)
    : maxHeight
  const [scrollTop, setScrollTop] = useState(0)
  const [pointerHit, setHover] = useState<SyntenyHit | null>(null)
  // What the pointer is over, as of the current rows: listing or hiding a
  // structure's haplotypes changes the rows before the pointer next moves,
  // and can leave it on a row that is gone.
  const hover =
    pointerHit && 'row' in pointerHit && pointerHit.row >= rows.length ? null : pointerHit
  const [pointer, setPointer] = useState<{ x: number; y: number } | null>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const viewport = useMemo(
    () => ({ width, height, scrollTop, xStart: view.xStart, bpPerPx: view.bpPerPx, hover }),
    [width, height, scrollTop, view, hover],
  )

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !scene) return
    const frame = requestAnimationFrame(() => {
      const ratio = window.devicePixelRatio || 1
      if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
        canvas.width = Math.round(width * ratio)
        canvas.height = Math.round(height * ratio)
      }
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
      drawSynteny(ctx, scene, viewport)
    })
    return () => cancelAnimationFrame(frame)
  }, [scene, viewport, width, height])

  // After the search moves: its row in the middle (the reference row is
  // always in view).
  const scrollRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!scrollToMatch.current || !scene) return
    scrollToMatch.current = false
    const r = scene.found?.current ?? -1
    if (r >= 1 && scrollRef.current) scrollRef.current.scrollTop = rowScrollTop(scene, r, height)
  }, [scene, height])

  // Export: what is in view, with the hover box if asked for, and legends.
  const tooltipRef = useRef<HTMLDivElement>(null)
  useImperativeHandle(
    figureRef,
    () => ({
      exportFigure: async (format, includeHover) => {
        const canvas = canvasRef.current
        if (!canvas || !scene || !blocks) return
        const legends: FigureLegend[] = [
          {
            kind: 'gradient',
            title: 'Reference position',
            gradient: colorScaleGradient(colorScale, isDarkMode),
            start: formatPosition(blocks.referenceStart),
            end: formatPosition(blocks.referenceStart + blocks.referenceLength),
          },
        ]
        if (geneLanes && geneLanes.lanes.length > 0) {
          legends.push({
            kind: 'keys',
            title: 'Genes',
            keys: [
              { color: GENE_PLUS_COLOR, label: '+ strand' },
              { color: GENE_MINUS_COLOR, label: '− strand' },
            ],
          })
        }
        legends.push({
          kind: 'note',
          text:
            'Above the line: same orientation as the reference; below, hatched: inverted; grey line: ' +
            'sequence in no block; //: break between two walks of a haplotype (not to scale).',
        })
        if (highlights.length > 0) legends.push(highlightLegend(highlights, isDarkMode))
        if (cutOffGenes.length > 0) {
          legends.push({
            kind: 'note',
            text: `Cut off by the graph's edge, so only part is drawn: ${cutOffGenes.join('; ')}.`,
          })
        }
        legends.push({
          kind: 'note',
          text:
            `Reference ${referencePath}. Synteny blocks from halSynteny (Krasheninnikova et al. 2020), ` +
            `min. block ${blocks.settings.minBlockSize / 1000} kb, max. gap ${blocks.settings.maxAnchorDistance / 1000} kb.`,
        })
        const shown = includeHover ? viewport : { ...viewport, hover: null }
        await exportFigure(
          {
            width,
            height,
            theme: syntenyFigureTheme(scene),
            drawView: (ctx, scale, x, y) => {
              ctx.setTransform(scale, 0, 0, scale, x * scale, y * scale)
              drawSynteny(ctx, scene, shown)
            },
            view: canvas,
            hoverBox: includeHover ? tooltipRef.current : null,
            legends,
          },
          format,
          figureFileName(graph.name, 'structure'),
        )
      },
    }),
    [scene, blocks, viewport, width, height, geneLanes, cutOffGenes, colorScale, isDarkMode, referencePath, graph.name, highlights],
  )

  // Ctrl/⌘ + wheel zooms around the pointer; a sideways wheel (or Shift +
  // wheel) pans. Plain wheel scrolls the rows.
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const onWheel = (event: WheelEvent) => {
      const x = event.offsetX - LABEL_WIDTH
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault()
        setView(current => {
          const bpPerPx = current.bpPerPx * Math.exp(event.deltaY * 0.002)
          const anchor = current.xStart + Math.max(0, x) * current.bpPerPx
          return { xStart: anchor - Math.max(0, x) * bpPerPx, bpPerPx }
        })
      } else if (event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
        event.preventDefault()
        const delta = event.shiftKey ? event.deltaY : event.deltaX
        setView(current => ({ ...current, xStart: current.xStart + delta * current.bpPerPx }))
      }
    }
    canvas.addEventListener('wheel', onWheel, { passive: false })
    return () => canvas.removeEventListener('wheel', onWheel)
  }, [scene])

  const drag = useRef<{ x: number; xStart: number; moved: boolean } | null>(null)
  const [dragging, setDragging] = useState(false)
  const onMouseDown = (event: React.MouseEvent) => {
    drag.current = { x: event.clientX, xStart: view.xStart, moved: false }
  }
  const onMouseMove = (event: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    const x = event.clientX - rect.left
    const y = event.clientY - rect.top
    if (drag.current && event.buttons === 1) {
      const dx = event.clientX - drag.current.x
      if (Math.abs(dx) > 2 && !drag.current.moved) {
        drag.current.moved = true
        setDragging(true)
      }
      const { xStart } = drag.current
      setView(current => ({ ...current, xStart: xStart - dx * current.bpPerPx }))
      return
    }
    setPointer({ x, y })
    if (!scene) return
    const hit = hitTest(scene, viewport, x, y)
    setHover(current => (JSON.stringify(current) === JSON.stringify(hit) ? current : hit))
  }
  // Clicking a gene highlights it alone and opens it in the info panel; a
  // block or stretch outside blocks is highlighted on its own (⌘/Ctrl/Shift
  // add either to the highlights, or remove it); clicking nothing drops all
  // the highlights; a structure's label (or one of its listed haplotypes')
  // lists or hides its haplotypes.
  const onClick = (event: React.MouseEvent) => {
    if (drag.current?.moved) return
    const add = event.metaKey || event.ctrlKey || event.shiftKey
    if (!hover) {
      if (!add) onClearHighlights?.()
      return
    }
    if (hover.kind === 'gene') {
      if (add) onToggleGene?.(hover.gene)
      else onSelectGene?.(hover.gene, true)
      return
    }
    if ((hover.kind === 'block' || hover.kind === 'row') && blocks && hover.row > 0) {
      togglePick(stretchPickAt(blocks, structures, rows[hover.row]!, hover), add)
      return
    }
    if (hover.kind !== 'label') return
    const row = rows[hover.row]
    if (!row || row.kind === 'reference') return
    if (add) {
      keepHaplotype(row.haplotype, true)
      return
    }
    const structure = structures[row.structure]!
    if (structure.haplotypes.length < 2) return
    const first = structure.haplotypes[0]!
    setExpanded(current => {
      const next = new Set(current)
      if (next.has(first)) next.delete(first)
      else next.add(first)
      return next
    })
    // The rows below move, so what was under the pointer isn't any more.
    setHover(null)
  }

  const commitSettings = () => {
    const parse = (text: string) => Math.round(Number(text.replace(',', '.')) * 1000)
    const minBlockSize = parse(settingsText.minBlockSize)
    const maxAnchorDistance = parse(settingsText.maxAnchorDistance)
    if (!(minBlockSize >= 1) || !(maxAnchorDistance >= 1)) {
      setSettingsText({
        minBlockSize: String(settings.minBlockSize / 1000),
        maxAnchorDistance: String(settings.maxAnchorDistance / 1000),
      })
      return
    }
    if (minBlockSize !== settings.minBlockSize || maxAnchorDistance !== settings.maxAnchorDistance) {
      setSettings({ minBlockSize, maxAnchorDistance })
    }
  }

  const hoveredRow = hover && hover.kind !== 'gene' && hover.row > 0 ? rows[hover.row] : undefined
  const tooltip =
    scene && hover && pointer
      ? [
          ...describeHit(scene, walkIndex, referencePath!, hover, structures, referenceGenes),
          ...(hoveredRow && (hover.kind === 'block' || hover.kind === 'row')
            ? [
                hoveredRow.kind === 'structure' && hoveredRow.count > 1
                  ? `Click to highlight it in the graph, in all ${hoveredRow.count} haplotypes`
                  : 'Click to highlight it in the graph',
                `${ADD_KEY}+click to add it to the highlights`,
              ]
            : []),
          ...(hoveredRow && hover.kind === 'label'
            ? [`${ADD_KEY}+click to keep ${walkIndex.haplotypes[hoveredRow.haplotype]!.key} highlighted`]
            : []),
        ]
      : null
  const contentHeight = scene ? headerHeight(scene) + rowsHeight(scene) + 40 : maxHeight
  const haplotypeCount = structures.reduce((sum, s) => sum + s.haplotypes.length, 0)

  if (unavailable || !referencePath) {
    return (
      <div className="synteny-view">
        <div className="control-hint synteny-message">
          {unavailable ?? (
            <>
              <p>
                No walk here is a CHM13 or GRCh38 one, so choose the walk to compare the haplotypes
                with. It can be changed later under Structure options.
              </p>
              <label htmlFor="synteny-reference-first">Reference</label>
              {referencePicker('synteny-reference-first')}
            </>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="synteny-view">
      <div className="view-toolbar synteny-controls">
        <label>
          Find haplotype
          <div className="gene-search">
            <input
              className="control-input synteny-search"
              autoComplete="off"
              spellCheck={false}
              role="combobox"
              aria-expanded={suggestionsOpen && suggestions.total > 0}
              aria-controls={haplotypeListId}
              value={searchText}
              placeholder="e.g. HG00099#2"
              disabled={!scene}
              onChange={e => {
                setSearchText(e.target.value)
                setSuggestionsOpen(true)
                setActiveSuggestion(-1)
              }}
              onBlur={() => setSuggestionsOpen(false)}
              onKeyDown={onSearchKey}
            />
            {suggestionsOpen && suggestions.total > 0 && (
              <ul id={haplotypeListId} className="gene-search-suggestions" role="listbox">
                {suggestions.names.map((name, index) => (
                  <li
                    key={name}
                    role="option"
                    aria-selected={index === activeSuggestion}
                    className={index === activeSuggestion ? 'active' : undefined}
                    // mousedown, not click: it fires before the input's blur
                    // closes the list.
                    onMouseDown={event => {
                      event.preventDefault()
                      findHaplotype(name)
                    }}
                    onMouseEnter={() => setActiveSuggestion(index)}
                  >
                    {name}
                  </li>
                ))}
                {suggestions.total > suggestions.names.length && (
                  <li className="gene-search-empty">
                    {suggestions.total - suggestions.names.length} more; Enter finds all {suggestions.total}
                  </li>
                )}
              </ul>
            )}
          </div>
        </label>
        {search.trim() && (
          <span className="synteny-search-result">
            {matches.length === 0 ? 'No match' : `${currentMatchIndex + 1} of ${matches.length}`}
            {matches.length > 1 && (
              <>
                <button type="button" title="Previous match (Shift+Enter)" onClick={() => stepMatch(-1)}>
                  ↑
                </button>
                <button type="button" title="Next match (Enter)" onClick={() => stepMatch(1)}>
                  ↓
                </button>
              </>
            )}
            <button type="button" title="Clear (Esc)" onClick={() => findHaplotype('')}>
              ✕
            </button>
          </span>
        )}
        <button
          type="button"
          className="synteny-keep"
          onClick={keepSearched}
          disabled={keepTarget === null}
          title="Keep this haplotype highlighted, here and in the graph, and search for another"
        >
          + Add
        </button>
        {/* Scrolls sideways rather than wrapping, so the view below stays
            level with the graph's. */}
        <span className="synteny-kept-list">
        {keptHaplotypes.map(({ id, haplotype, color }) => (
          <span key={id} className="synteny-kept">
            <span className="bubbles-panel-swatch" style={{ background: stretchPickColor(color, isDarkMode) }} />
            {walkIndex.haplotypes[haplotype]!.key}
            <button
              type="button"
              title="Remove"
              aria-label={`Remove ${walkIndex.haplotypes[haplotype]!.key}`}
              onClick={() => onHighlightsChange?.(highlights.filter(highlight => highlight.id !== id), false)}
            >
              ✕
            </button>
          </span>
        ))}
        </span>
        <span className="view-toolbar-end">
          <button type="button" className="synteny-fit" onClick={fit} disabled={!scene}>
            Fit
          </button>
          <SyntenyHelp
            genesNote={
              genesShown || genes.length === 0
                ? null
                : referencePath === genesReferencePath && referenceWalk
                  ? `None of the genes are on ${stripPanSNPrefix(referenceWalk.contig)}, the reference's sequence.`
                  : `Genes are annotated on ${genesReferencePath || 'another path'} only.`
            }
            cutOffGenes={cutOffGenes}
          />
        </span>
      </div>
      <div className="graph-canvas-with-info">
        <div
          ref={scrollRef}
          className="synteny-scroll"
          style={{ height: maxHeight, width }}
          onScroll={e => setScrollTop(e.currentTarget.scrollTop)}
        >
          <canvas
            ref={canvasRef}
            className="synteny-canvas"
            style={{
              width,
              height,
              cursor: dragging
                ? 'grabbing'
                : hover && (hover.kind === 'gene' || (hover.kind !== 'break' && hover.row > 0))
                  ? 'pointer'
                  : 'default',
            }}
            onMouseDown={onMouseDown}
            onMouseMove={onMouseMove}
            onMouseUp={() => {
              setDragging(false)
              // After the click handler, which checks whether this was a drag.
              setTimeout(() => (drag.current = null))
            }}
            onMouseLeave={() => {
              drag.current = null
              setDragging(false)
              setHover(null)
              setPointer(null)
            }}
            onClick={onClick}
            onDoubleClick={fit}
          />
          <div style={{ height: Math.max(0, contentHeight - height) }} />
          {startedAt !== null && !blocks && (
            <div className="loading synteny-loading" style={{ height: maxHeight }}>
              <div className="spinner"></div>
              <p>Finding synteny blocks... ({formatElapsedSeconds(elapsedMs)})</p>
            </div>
          )}
          {tooltip && pointer && (
            <div
              ref={tooltipRef}
              className="synteny-tooltip"
              style={{
                left: Math.min(pointer.x + 14, width - 320),
                top: pointer.y + scrollTop + 14,
              }}
            >
              {tooltip.map((line, i) => (
                <div key={i} className={i === 0 ? 'synteny-tooltip-title' : undefined}>
                  {line}
                </div>
              ))}
            </div>
          )}
        </div>
        {showInfoPanel && (
          <SelectionInfoPanel
            selection={selectedGeneInfo}
            width={infoPanelWidth}
            maxWidth={infoPanelMaxWidth}
            onWidthChange={onInfoPanelWidthChange}
            height={maxHeight}
            emptyHint="Click a gene above the reference to see its exons and introns here."
            genes={geneList}
            onSelectGene={onSelectGene}
            onCloseGene={closeGene}
            onGenePartsChange={onGenePartsChange}
            highlightedGenes={highlightedGenes}
            onToggleGene={onToggleGene}
            highlights={panelHighlights}
            onRemoveHighlight={id =>
              onHighlightsChange?.(
                highlights.filter(highlight => highlight.id !== id),
                false,
              )
            }
            onClearHighlights={() => onHighlightsChange?.([], false)}
          />
        )}
      </div>
      <div className="layout-bar">
        <div className="layout-bar-row">
          <button
            type="button"
            className="disclosure-toggle"
            aria-expanded={optionsOpen}
            onClick={() => setOptionsOpen(!optionsOpen)}
          >
            Structure options
          </button>
          <span className="synteny-legend">
            Reference position
            <span className="synteny-legend-gradient" style={{ background: colorScaleGradient(colorScale, isDarkMode) }} />
            {blocks &&
              `${formatPosition(blocks.referenceStart)} – ${formatPosition(blocks.referenceStart + blocks.referenceLength)}`}
          </span>
          <span className="synteny-status">
            {startedAt !== null
              ? `Finding synteny blocks (${formatElapsedSeconds(elapsedMs)})`
              : error
                ? `Couldn't find synteny blocks: ${error}`
                : blocks
                  ? `${haplotypeCount.toLocaleString()} haplotypes in ${structures.length.toLocaleString()} structures`
                  : ''}
          </span>
        </div>
        {onDownload && (
          <div className="layout-bar-row layout-bar-downloads">
            <button
              type="button"
              className="table-download-button"
              title="Every haplotype's sequence in this graph, one record per walk"
              onClick={() => {
                const fasta = haplotypesToFasta(graph, walkIndex)
                setFastaSkipped(fasta.skipped)
                if (fasta.records > 0) {
                  onDownload(fasta.chunks, `${graph.name.replace(/\.gfa[12]?(\.gz)?$/i, '')}.haplotypes.fa`)
                }
              }}
            >
              Download FASTA
            </button>
          </div>
        )}
        {fastaSkipped > 0 && (
          <div className="control-warning">
            {fastaSkipped.toLocaleString()} {fastaSkipped === 1 ? 'walk was' : 'walks were'} left out of the
            FASTA: {fastaSkipped === 1 ? 'it runs' : 'they run'} through nodes with no sequence in this GFA ('*').
          </div>
        )}
        {optionsOpen && (
          <div className="synteny-options">
            <span className="synteny-reference-option">
              <label htmlFor="synteny-reference-select">Reference</label>
              {referencePicker('synteny-reference-select')}
            </span>
            <label>
              Order
              <HelpIcon wide text={ORDER_HELP} />
              <select value={order} onChange={e => setOrder(e.target.value as StructureOrder)}>
                <option value="similar">Similar structures together</option>
                <option value="shared">Most shared with the reference first</option>
              </select>
            </label>
            <label>
              Min. block (kb)
              <HelpIcon wide text={MIN_BLOCK_HELP} />
              <input
                className="control-input synteny-number"
                inputMode="decimal"
                value={settingsText.minBlockSize}
                onChange={e => setSettingsText({ ...settingsText, minBlockSize: e.target.value })}
                onBlur={commitSettings}
                onKeyDown={e => e.key === 'Enter' && commitSettings()}
              />
            </label>
            <label>
              Max. gap (kb)
              <HelpIcon wide text={MAX_GAP_HELP} />
              <input
                className="control-input synteny-number"
                inputMode="decimal"
                value={settingsText.maxAnchorDistance}
                onChange={e => setSettingsText({ ...settingsText, maxAnchorDistance: e.target.value })}
                onBlur={commitSettings}
                onKeyDown={e => e.key === 'Enter' && commitSettings()}
              />
            </label>
          </div>
        )}
      </div>
    </div>
  )
}

// What a pick is and whose, for the info panel's list, figure legends and
// the graph's node hover.
function describePick(
  blocks: SyntenyBlocks,
  walkIndex: WalkIndex,
  pick: StretchPick,
  stretches: ReadonlyMap<number, readonly PickedStretch[]>,
): { title: string; detail: string; follower: string } {
  const first = pick.haplotypes[0]!
  const key = walkIndex.haplotypes[first]!.key
  const count = pick.haplotypes.length
  const detail = count > 1 ? `${key} and ${count - 1} more` : key
  const follower = count > 1 ? `${key}'s structure (×${count})` : key
  if (pick.kind === 'whole') {
    const { seqLen, walks } = walkIndex.haplotypes[first]!
    const inWalks = walks.length > 1 ? ` in ${walks.length} walks` : ''
    return { title: `Whole haplotype, ${seqLen.toLocaleString()} bp${inWalks}`, detail, follower }
  }
  if (pick.kind === 'block') {
    const i = blocks.haplotypeOffsets[first]! + pick.block
    const span = `${Math.round(blocks.refStart[i]!).toLocaleString()}-${Math.round(blocks.refEnd[i]!).toLocaleString()}`
    return { title: `${blocks.inverted[i] ? 'Inverted block' : 'Block'}, ${span}`, detail, follower }
  }
  const stretch = stretches.get(first)?.[0]
  const length = stretch ? Math.round(stretch.to - stretch.from).toLocaleString() : '?'
  return { title: `Sequence in no block, ${length} bp`, detail, follower }
}

const ORDER_HELP =
  'How the structure rows are ordered.\n\n' +
  'Similar structures together: from the reference down, each next row is the structure most like the row ' +
  'above (the share of their reference span that their blocks follow in the same order), so neighbouring ' +
  'rows differ little and ribbons stay short.\n\n' +
  'Most shared with the reference first: rows sorted by how much of their sequence is on nodes shared with ' +
  'the reference, the closest on top and the most divergent at the bottom.'

const MIN_BLOCK_HELP =
  'The shortest block kept: a chain of anchors must span at least this on both the haplotype and the ' +
  "reference (halSynteny's minBlockSize, default 5 kb).\n\n" +
  'Lower: shorter features show up (small inversions, short copies, pieces of a rearrangement), with more ' +
  'blocks, ribbons and structures. Very low values can let short chains in repeats pair a haplotype with ' +
  'another copy on the reference.\n\n' +
  'Higher: a cleaner view of the large changes. Anything shorter is left out and drawn as grey sequence not ' +
  "on the reference, so an inversion shorter than this won't show as one."

const MAX_GAP_HELP =
  'How far apart two anchors can be, on both the haplotype and the reference, and still be chained into one ' +
  "block (halSynteny's maxAnchorDistance, default 5 kb). Insertions, deletions and unaligned stretches " +
  'shorter than this are bridged.\n\n' +
  'Lower: smaller insertions and deletions show as breaks between blocks, with more, shorter blocks and more ' +
  'structures.\n\n' +
  'Higher: larger ones are bridged, with fewer, longer blocks and fewer structures, but changes shorter than ' +
  'this no longer show.\n\n' +
  "It also sets how closely haplotypes must match to share a structure: their blocks' positions and their " +
  'own sequence are compared rounded to this.'

// The Help button's box: how to read the view, notes on its genes, and how
// the blocks are found, with halSynteny's citation.
function SyntenyHelp({ genesNote, cutOffGenes }: { genesNote: string | null; cutOffGenes: string[] }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  // Closes on a click outside it or Escape.
  useEffect(() => {
    if (!open) return
    const onMouseDown = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onMouseDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onMouseDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  return (
    <div className="synteny-help" ref={ref}>
      <button
        type="button"
        className="synteny-help-button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        title="How to read this view"
      >
        ⓘ Help
      </button>
      {open && (
        <div className="synteny-method" role="dialog" aria-label="About the Structure view">
          <h4>Reading the view</h4>
          <ul>
            <li>
              Each row is a structure: haplotypes whose blocks match. ×86 means 86 haplotypes share it; click its
              name on the left to list them.
            </li>
            <li>
              Blocks are colored by the reference position they follow. Above the line: same orientation as the
              reference; below, hatched: inverted.
            </li>
            <li>Grey line: sequence in no block. //: a break between two walks of a haplotype (hover for its size).</li>
            <li>
              Click a gene to highlight it here and in the graph; {ADD_KEY}+click (or Shift+click) adds more, as do the
              ticks in the gene list. Click empty space to drop all highlights.
            </li>
            <li>
              Click a block or a grey line to highlight that stretch in the graph: in all of a structure's
              haplotypes, or in one haplotype once the structure is listed. The graph follows it, as Follow in the
              Paths tab does: the rest fades, and nodes it walks reversed are hatched. {ADD_KEY}+click (or
              Shift+click) adds more, each in its own color.
            </li>
            <li>
              To highlight whole haplotypes, find one and press + Add to keep it and search for another, or{' '}
              {ADD_KEY}+click a haplotype's name. Each kept haplotype gets its own row.
            </li>
            <li>Ctrl/⌘ + scroll to zoom, drag to pan, double-click to fit.</li>
          </ul>
          {(genesNote || cutOffGenes.length > 0) && (
            <p>
              {genesNote}
              {genesNote && cutOffGenes.length > 0 && ' '}
              {cutOffGenes.length > 0 &&
                `Cut off by the graph's edge, so only part is drawn: ${cutOffGenes.join('; ')}.`}
            </p>
          )}
          <SyntenyMethod />
        </div>
      )}
    </div>
  )
}

// How the Structure view's blocks are found.
function SyntenyMethod() {
  return (
    <>
      <h4>How the blocks are found</h4>
      <ol>
        <li>
          <strong>Anchors, from the graph.</strong> For each haplotype, every run of nodes it walks one after another
          just as the reference does (or in reverse order and orientation, for an inverted stretch) is an anchor: a
          stretch of the haplotype identical to a stretch of the reference. A SNP or other variant ends an anchor,
          since the haplotype takes a different node there. A node the reference passes more than once gives one
          anchor per pass.
        </li>
        <li>
          <strong>Blocks, by halSynteny.</strong> Two anchors can be chained when they are on the same strand, in the
          same order on the haplotype and on the reference, and less than <em>Max. gap</em> apart on both. halSynteny
          takes the chain with the most anchored bases as a block, then the heaviest chain of the anchors left, and
          so on, keeping a chain only if it spans at least <em>Min. block</em> on both the haplotype and the
          reference. So SNPs and small indels inside a block are bridged, while larger insertions, deletions,
          inversions and rearrangements start a new block. Haplotype sequence in no block is drawn as a grey line.
        </li>
        <li>
          <strong>Structures.</strong> Haplotypes whose blocks match in order, orientation and reference span, and
          whose own sequence before, between and after the blocks matches too (positions rounded to{' '}
          <em>Max. gap</em>), share a structure and are drawn as one row. Click a row's label to list its haplotypes.
        </li>
      </ol>
      <p>
        halSynteny's chaining code is used unchanged from the HAL toolkit (MIT license), compiled to WebAssembly;
        only its input, the anchors, comes from the graph instead of a HAL alignment. Krasheninnikova K, Diekhans M,
        Armstrong J, Dievskii A, Paten B, O'Brien S. halSynteny: a fast, easy-to-use conserved synteny block
        construction method for multiple whole-genome alignments. <em>GigaScience</em> 9(6): giaa047 (2020).{' '}
        <a href="https://doi.org/10.1093/gigascience/giaa047" target="_blank" rel="noreferrer">
          doi:10.1093/gigascience/giaa047
        </a>
      </p>
    </>
  )
}

function describeHit(
  scene: SyntenyScene,
  walkIndex: WalkIndex,
  referencePath: string,
  hit: SyntenyHit,
  structures: { haplotypes: number[] }[],
  genes: GeneRecord[],
): string[] {
  const { blocks, rows } = scene
  const chrom = (bp: number) => Math.round(bp).toLocaleString()
  if (hit.kind === 'gene') {
    const gene = hit.gene
    // Of a cut-off gene, only the part in the graph can be followed.
    const part = geneInSpan(gene, blocks.referenceStart, blocks.referenceStart + blocks.referenceLength)
    const { full, partial, none } = spanCoverage(
      blocks,
      structures.flatMap(structure => structure.haplotypes),
      Math.max(gene.start, blocks.referenceStart),
      Math.min(gene.end, blocks.referenceStart + blocks.referenceLength),
    )
    return [
      `${gene.name} (${gene.strand ?? '?'})`,
      `${gene.chrom}:${chrom(gene.start)}-${chrom(gene.end)}`,
      `${(gene.end - gene.start).toLocaleString()} bp${gene.exons ? `, ${gene.exons.length} exons` : ''}`,
      ...(part ? [describeGeneInGraph(part)] : []),
      `Haplotypes following ${part ? 'that part' : 'it'}: ${full} fully, ${partial} partly, ${none} not at all`,
    ]
  }
  const row = rows[hit.row]!
  if (row.kind === 'reference') {
    return [`${referencePath} (reference)`, `${formatPosition(blocks.referenceStart)} – ${formatPosition(blocks.referenceStart + blocks.referenceLength)}`]
  }
  const haplotype = walkIndex.haplotypes[row.haplotype]!
  const title =
    row.kind === 'structure' && row.count > 1
      ? `${haplotype.key} and ${row.count - 1} more with this structure`
      : haplotype.key
  if (hit.kind === 'label') {
    const count = structures[row.structure]?.haplotypes.length ?? 1
    return row.kind === 'structure' && count > 1
      ? [title, 'Click to list or hide its haplotypes']
      : [title]
  }
  // Bases from-to of a walk, on its contig when the walk has coordinates.
  const onWalk = (walk: HaploWalk, from: number, to: number) =>
    walk.start !== null
      ? `${walk.contig}:${chrom(walk.start + from)}-${chrom(walk.start + to)}`
      : `${walk.contig}, bases ${chrom(from + 1)}-${chrom(to)} of the walk`
  if (hit.kind === 'row') {
    const offset = row.walkStarts[hit.walk]!
    return [
      title,
      `Sequence in no block: ${chrom(hit.to - hit.from)} bp`,
      onWalk(haplotype.walks[hit.walk]!, hit.from - offset, hit.to - offset),
      'Not on the reference, or matching it only in pieces too small or too far apart to chain',
    ]
  }
  if (hit.kind === 'break') {
    // Walks are in contig and start order, so a later walk on the same
    // contig starts after the earlier one does.
    const before = haplotype.walks[hit.walk - 1]!
    const after = haplotype.walks[hit.walk]!
    const notToScale = 'The gap drawn between them is not to scale.'
    if (before.contig !== after.contig) {
      return [
        title,
        `Break between walks: ${before.contig} ends, ${after.contig} starts`,
        'On different contigs, so the length between them is unknown.',
        notToScale,
      ]
    }
    if (before.end === null || after.start === null) {
      return [title, `Break between walks of ${before.contig}`, 'The walks have no coordinates, so its length is unknown.', notToScale]
    }
    const missing = after.start - before.end
    return [
      title,
      missing >= 0
        ? `Break between walks: ${chrom(missing)} bp of ${before.contig} not in this graph`
        : `Break between walks of ${before.contig}, which overlap by ${chrom(-missing)} bp`,
      ...(missing > 0 ? [`${before.contig}:${chrom(before.end)}-${chrom(after.start)}`] : []),
      notToScale,
    ]
  }
  const block = row.blocks[hit.block]!
  const i = block.index
  const walk = haplotype.walks[blocks.walk[i]!]!
  const hapStart = blocks.hapStart[i]!
  const hapEnd = blocks.hapEnd[i]!
  const length = hapEnd - hapStart
  const overlapping = genes.filter(gene => gene.end > block.refStart && gene.start < block.refEnd)
  const geneNames = overlapping.slice(0, 8).map(gene => gene.name).join(', ')
  return [
    title,
    `${block.inverted ? 'Inverted' : 'Same orientation'}: ${onWalk(walk, hapStart, hapEnd)}`,
    `Follows ${referencePath} ${chrom(block.refStart)}-${chrom(block.refEnd)}`,
    `${length.toLocaleString()} bp, ${Math.round((100 * blocks.matched[i]!) / Math.max(1, length))}% on nodes shared with the reference`,
    ...(overlapping.length > 0
      ? [`Genes: ${geneNames}${overlapping.length > 8 ? ` and ${overlapping.length - 8} more` : ''}`]
      : []),
  ]
}
