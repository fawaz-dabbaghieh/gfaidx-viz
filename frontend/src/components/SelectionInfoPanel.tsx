import { Fragment, useRef, useState } from 'react'
import type { GraphNode } from '../types'
import { BUBBLE_TYPE_LABELS, type Bubble, bubbleId } from '../utils/bubbleGun'
import type { EdgePathGroup } from '../utils/displayGraph'
import type { GeneDescription, GeneStructurePart } from '../utils/geneNodes'
import type { GeneRecord } from '../utils/geneTrackBed'

export type SelectionInfo =
  | {
      kind: 'node'
      node: GraphNode
      sequencePreview: string | null
      csvMetadata?: Record<string, string>
      paths: { name: string; count: number }[]
      // How many of the graph's haplotypes pass the node, and how often;
      // null when the graph has no paths.
      haplotypes: { count: number; total: number; visits: number } | null
      // Where the node sits in each gene it is in, and in their exons and
      // introns (only reference nodes are annotated).
      genes: GeneDescription[]
      // Null until bubble detection has finished on this graph.
      bubbles: { nesting: Bubble[]; endOf: Bubble[] } | null
    }
  | {
      kind: 'edge'
      fromName: string
      toName: string
      groups: EdgePathGroup[]
      totalPathCount: number
      visiblePathCount: number
    }
  | {
      kind: 'gene'
      gene: GeneRecord
      source: string | null
      referencePathName: string
      // Bare names of the reference path's nodes the gene overlaps, in path
      // order.
      referenceNodeNames: string[]
      // When the graph holds only part of the gene, which part.
      inGraph: string | null
      // Its exons and introns, 5′ first, and which are outlined in the graph
      // ('gene' for all of it).
      parts: (GeneStructurePart & { inGraph: boolean })[]
      selectedParts: ReadonlySet<string>
    }

// Exported so App can size the canvas to the space the panel leaves. The gap
// between canvas and panel doubles as the drag handle for resizing it.
export const SELECTION_INFO_PANEL_DEFAULT_WIDTH = 280
export const SELECTION_INFO_PANEL_MIN_WIDTH = 200
export const SELECTION_INFO_PANEL_GAP = 12

interface SelectionInfoPanelProps {
  selection: SelectionInfo | null
  width: number
  maxWidth: number
  onWidthChange?: (width: number) => void
  height: number
  // What to click for details, shown while nothing is selected.
  emptyHint?: string
  // For a node's or connection's paths (the Structure view shows only genes).
  getPathColor?: (pathName: string) => string
  isPathVisible?: (pathName: string) => boolean
  onUseAsStartNode?: (nodeName: string) => void
  highlightedBubble?: number | null
  onHighlightBubble?: (bubbleIndex: number | null) => void
  // The genes in the graph, listed while nothing is selected; partial ones
  // run past the graph's edge.
  genes?: { gene: GeneRecord; partial: boolean }[]
  // Opens a gene from a node's gene line or the gene list.
  onSelectGene?: (gene: GeneRecord) => void
  // The highlighted genes, ticked in the gene list; a tick adds or removes
  // one without opening it.
  highlightedGenes?: ReadonlySet<GeneRecord>
  onToggleGene?: (gene: GeneRecord) => void
  // Closes the gene, back to the node it was opened from or the list.
  onCloseGene?: () => void
  onGenePartsChange?: (parts: ReadonlySet<string>) => void
  // Blocks and stretches picked in the Structure view, listed on top with
  // their colors, each removable.
  highlights?: PanelHighlight[]
  onRemoveHighlight?: (id: string) => void
  onClearHighlights?: () => void
}

export interface PanelHighlight {
  id: string
  color: string
  title: string
  detail: string
}

// One row per path; the "(N×)" suffix only appears for paths that cross the
// edge / visit the node more than once, e.g. through a collapsed repeat.
function PathRow({
  name,
  count,
  color,
  visible,
}: {
  name: string
  count: number
  color: string
  visible: boolean
}) {
  return (
    <div className={`selection-path-row${visible ? '' : ' dimmed'}`}>
      <span className="selection-path-swatch" style={{ background: color }} />
      <span className="selection-path-name" title={name}>
        {name}
      </span>
      {count > 1 && <span className="selection-path-count">({count}×)</span>}
    </div>
  )
}

// A node's or connection's paths, folded away under their count: a
// pangenome graph's can be hundreds. Keyed by the selection where used, so
// each new one starts folded.
function PathList({
  paths,
  getPathColor,
  isPathVisible,
}: {
  paths: { name: string; count: number }[]
  getPathColor: (pathName: string) => string
  isPathVisible: (pathName: string) => boolean
}) {
  return (
    <details className="disclosure disclosure-small">
      <summary>
        {paths.length.toLocaleString()} {paths.length === 1 ? 'path' : 'paths'}
      </summary>
      <div className="selection-path-list">
        {paths.map(path => (
          <PathRow
            key={path.name}
            name={path.name}
            count={path.count}
            color={getPathColor(path.name)}
            visible={isPathVisible(path.name)}
          />
        ))}
      </div>
    </details>
  )
}

const NO_GENES: ReadonlySet<GeneRecord> = new Set()

export function SelectionInfoPanel({
  selection,
  width,
  maxWidth,
  onWidthChange,
  height,
  emptyHint = 'Click a node, connection, or gene to see its details here.',
  getPathColor = () => '#888',
  isPathVisible = () => true,
  onUseAsStartNode,
  highlightedBubble = null,
  onHighlightBubble,
  genes = [],
  onSelectGene,
  onCloseGene,
  onGenePartsChange,
  highlights = [],
  onRemoveHighlight,
  onClearHighlights,
  highlightedGenes = NO_GENES,
  onToggleGene,
}: SelectionInfoPanelProps) {
  const dragRef = useRef<{ startX: number; startWidth: number } | null>(null)
  // Kept here so it survives opening a gene and coming back.
  const [geneFilter, setGeneFilter] = useState('')

  // The panel sits right of the canvas, so dragging the handle left widens it.
  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag || !onWidthChange) return
    const nextWidth = drag.startWidth + drag.startX - event.clientX
    onWidthChange(
      Math.round(
        Math.min(maxWidth, Math.max(SELECTION_INFO_PANEL_MIN_WIDTH, nextWidth)),
      ),
    )
  }

  const endDrag = () => {
    dragRef.current = null
  }

  return (
    <>
      <div
        className="selection-info-resizer"
        style={{ width: SELECTION_INFO_PANEL_GAP, height }}
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize info panel"
        title="Drag to resize, double-click to reset"
        onPointerDown={event => {
          event.preventDefault()
          event.currentTarget.setPointerCapture(event.pointerId)
          dragRef.current = { startX: event.clientX, startWidth: width }
        }}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onDoubleClick={() =>
          onWidthChange?.(
            Math.min(maxWidth, SELECTION_INFO_PANEL_DEFAULT_WIDTH),
          )
        }
      />
      <aside className="selection-info-panel" style={{ width, height }}>
        {highlights.length > 0 && (
          <div className="stretch-highlights">
            <div className="stretch-highlights-head">
              <h5>Highlighted in the graph</h5>
              <button type="button" className="link-button" onClick={onClearHighlights}>
                Clear all
              </button>
            </div>
            <ul>
              {highlights.map(highlight => (
                <li key={highlight.id}>
                  <span className="bubbles-panel-swatch" style={{ background: highlight.color }} />
                  <span className="stretch-highlight-text">
                    {highlight.title}
                    <span className="selection-info-subtitle">{highlight.detail}</span>
                  </span>
                  <button
                    type="button"
                    className="stretch-highlight-remove"
                    aria-label={`Remove ${highlight.title}`}
                    title="Remove"
                    onClick={() => onRemoveHighlight?.(highlight.id)}
                  >
                    ✕
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        {!selection && (
          <div className="selection-info-empty">{emptyHint}</div>
        )}
        {!selection && onSelectGene && genes.length > 0 && (
          <GeneList
            genes={genes}
            filter={geneFilter}
            onFilterChange={setGeneFilter}
            onSelect={onSelectGene}
            highlighted={highlightedGenes}
            onToggle={onToggleGene}
          />
        )}

        {selection?.kind === 'node' && (
          <>
            <h4 title={selection.node.name}>{selection.node.name}</h4>
            <dl className="selection-info-fields">
              <dt>Length</dt>
              <dd>{selection.node.length.toLocaleString()} bp</dd>
              <dt>Depth</dt>
              <dd>{selection.node.depth.toFixed(2)}×</dd>
              {selection.haplotypes && (
                <>
                  <dt>Haplotypes</dt>
                  <dd>
                    {selection.haplotypes.count.toLocaleString()} of{' '}
                    {selection.haplotypes.total.toLocaleString()}
                    {selection.haplotypes.visits > selection.haplotypes.count &&
                      ` (${selection.haplotypes.visits.toLocaleString()} passes)`}
                  </dd>
                </>
              )}
              {selection.genes.length > 0 && (
                <>
                  <dt>{selection.genes.length === 1 ? 'Gene' : 'Genes'}</dt>
                  <dd>
                    {selection.genes.map(gene => (
                      <div key={gene.heading}>
                        <div>
                          {onSelectGene ? (
                            <button
                              type="button"
                              className="selection-gene-link"
                              title={`Show ${gene.gene.name}: its exons and introns, to highlight`}
                              onClick={() => onSelectGene(gene.gene)}
                            >
                              {gene.heading}
                            </button>
                          ) : (
                            gene.heading
                          )}
                        </div>
                        {gene.parts.map(part => (
                          <div key={part} className="selection-gene-part">
                            {part}
                          </div>
                        ))}
                        {gene.note && (
                          <div className="selection-gene-part selection-info-subtitle">
                            {gene.note}
                          </div>
                        )}
                      </div>
                    ))}
                  </dd>
                </>
              )}
              <dt>Sequence</dt>
              <dd className="selection-info-mono">
                {selection.sequencePreview ?? 'Not available'}
              </dd>
              {Object.entries(selection.node.tags ?? {}).map(([tag, value]) => (
                <SelectionField key={`tag:${tag}`} label={tag} value={value} />
              ))}
              {Object.entries(selection.csvMetadata ?? {}).map(
                ([column, value]) => (
                  <SelectionField
                    key={`csv:${column}`}
                    label={column}
                    value={value}
                  />
                ),
              )}
            </dl>
            {onUseAsStartNode && (
              <button
                type="button"
                className="selection-info-action"
                onClick={() => onUseAsStartNode(selection.node.name)}
              >
                Use as Start Node
              </button>
            )}
            {selection.bubbles && (
              <BubbleDetails
                {...selection.bubbles}
                highlightedBubble={highlightedBubble}
                onHighlightBubble={onHighlightBubble}
              />
            )}
            {selection.paths.length > 0 && (
              <div className="selection-info-section">
                <h5>Paths</h5>
                <PathList
                  key={selection.node.name}
                  paths={selection.paths}
                  getPathColor={getPathColor}
                  isPathVisible={isPathVisible}
                />
              </div>
            )}
          </>
        )}

        {selection?.kind === 'gene' && (
          <GeneDetails
            selection={selection}
            onClose={onCloseGene}
            onPartsChange={onGenePartsChange}
          />
        )}

        {selection?.kind === 'edge' && (
          <>
            <h4>Connection</h4>
            <div className="selection-info-subtitle">
              {selection.fromName} — {selection.toName}
            </div>
            {selection.totalPathCount > 0 && (
              <div className="selection-info-section">
                <h5>
                  Paths ({selection.visiblePathCount} visible /{' '}
                  {selection.totalPathCount} total)
                </h5>
                {selection.groups.map(group => (
                  <div
                    key={`${group.from}->${group.to}`}
                    className="selection-info-direction"
                  >
                    <div className="selection-info-direction-title">
                      {group.from} → {group.to}
                    </div>
                    <PathList
                      key={`${selection.fromName}\n${selection.toName}`}
                      paths={group.paths}
                      getPathColor={getPathColor}
                      isPathVisible={isPathVisible}
                    />
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </aside>
    </>
  )
}

// One row per bubble; clicking it highlights (or un-highlights) the bubble's
// nodes in the graph.
function BubbleRow({
  bubble,
  highlighted,
  onHighlightBubble,
}: {
  bubble: Bubble
  highlighted: boolean
  onHighlightBubble?: (bubbleIndex: number | null) => void
}) {
  return (
    <button
      type="button"
      className={`selection-bubble-row${highlighted ? ' highlighted' : ''}`}
      aria-pressed={highlighted}
      onClick={() => onHighlightBubble?.(highlighted ? null : bubble.index)}
      title={highlighted ? 'Remove the highlight' : 'Highlight this bubble in the graph'}
    >
      <span className="selection-bubble-type">
        {BUBBLE_TYPE_LABELS[bubble.type]} #{bubbleId(bubble)}
      </span>
      <span className="selection-bubble-ends">
        {bubble.source} – {bubble.sink}
      </span>
      <span className="selection-bubble-size">
        {bubble.inside.length.toLocaleString()} node
        {bubble.inside.length === 1 ? '' : 's'} inside,{' '}
        {bubble.insideBp.toLocaleString()} bp
      </span>
    </button>
  )
}

function BubbleDetails({
  nesting,
  endOf,
  highlightedBubble,
  onHighlightBubble,
}: {
  nesting: Bubble[]
  endOf: Bubble[]
  highlightedBubble: number | null
  onHighlightBubble?: (bubbleIndex: number | null) => void
}) {
  const row = (bubble: Bubble) => (
    <BubbleRow
      key={bubble.index}
      bubble={bubble}
      highlighted={bubble.index === highlightedBubble}
      onHighlightBubble={onHighlightBubble}
    />
  )
  return (
    <div className="selection-info-section">
      <h5>Bubbles</h5>
      {nesting.length === 0 && endOf.length === 0 && (
        <div className="selection-info-subtitle">Not in any bubble</div>
      )}
      {nesting.length > 0 && (
        <>
          <div className="selection-info-subtitle">
            Inside {nesting.length}{' '}
            {nesting.length === 1 ? 'bubble' : 'bubbles'}: the innermost on
            top, each nested in the one below it
          </div>
          {nesting.map((bubble, i) => (
            <Fragment key={bubble.index}>
              {row(bubble)}
              <div className="selection-bubble-arrow" aria-hidden="true">
                {i + 1 < nesting.length ? '↓ inside' : 'top level'}
              </div>
            </Fragment>
          ))}
        </>
      )}
      {endOf.length > 0 && (
        <>
          <div className="selection-info-subtitle">End of {endOf.length}</div>
          {endOf.map(row)}
        </>
      )}
    </div>
  )
}

function SelectionField({
  label,
  value,
}: {
  label: string
  value: React.ReactNode
}) {
  return (
    <>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </>
  )
}

// Links the transcript IDs the built-in genes carry after the BED12 columns
// (RefSeq, then Ensembl for human; RefSeq, then Araport11 for TAIR10, whose
// organelle genes have a RefSeq protein instead); other extra BED columns are
// shown as they are.
function transcriptLink(value: string): { label: string; href: string } | null {
  const id = value.split(' ')[0]!
  if (/^[NX][MR]_\d+/.test(id)) {
    return { label: 'RefSeq', href: `https://www.ncbi.nlm.nih.gov/nuccore/${id}` }
  }
  if (/^[NXY]P_\d+/.test(id)) {
    return { label: 'RefSeq protein', href: `https://www.ncbi.nlm.nih.gov/protein/${id}` }
  }
  if (/^ENST\d+/.test(id)) {
    return {
      label: 'Ensembl',
      href: `https://www.ensembl.org/Homo_sapiens/Transcript/Summary?t=${id.split('.')[0]}`,
    }
  }
  // An Araport11 transcript ("AT1G01010.1") links to its locus at TAIR.
  const araport = /^(AT[1-5CM]G\d{5})\.\d+$/i.exec(id)
  if (araport) {
    return {
      label: 'TAIR',
      href: `https://www.arabidopsis.org/locus?name=${araport[1]!.toUpperCase()}`,
    }
  }
  return null
}

// Coding bases: exon bases inside the thickStart-thickEnd span.
function codingLength(gene: GeneRecord): number | null {
  const { exons, thickStart, thickEnd } = gene
  if (!exons || thickStart === undefined || thickEnd === undefined) return null
  return exons.reduce(
    (sum, exon) =>
      sum +
      Math.max(0, Math.min(exon.end, thickEnd) - Math.max(exon.start, thickStart)),
    0,
  )
}

// The genes in the graph, to open one without finding it on the canvas (a
// force-directed layout has no gene track to click).
function GeneList({
  genes,
  filter,
  onFilterChange,
  onSelect,
  highlighted,
  onToggle,
}: {
  genes: { gene: GeneRecord; partial: boolean }[]
  filter: string
  onFilterChange: (filter: string) => void
  onSelect: (gene: GeneRecord) => void
  highlighted: ReadonlySet<GeneRecord>
  onToggle?: (gene: GeneRecord) => void
}) {
  const needle = filter.trim().toLowerCase()
  const shown = genes
    .map((entry, index) => ({ ...entry, index }))
    .filter(({ gene }) => !needle || gene.name.toLowerCase().includes(needle))
  return (
    <div className="selection-info-section">
      <h5>Genes in this graph ({genes.length.toLocaleString()})</h5>
      <input
        type="search"
        className="gene-list-filter"
        placeholder="Filter by name"
        value={filter}
        onChange={event => onFilterChange(event.target.value)}
      />
      {shown.map(({ gene, partial, index }) => (
        <div key={index} className="gene-list-item">
          {onToggle && (
            <input
              type="checkbox"
              checked={highlighted.has(gene)}
              onChange={() => onToggle(gene)}
              aria-label={`Highlight ${gene.name}`}
              title="Highlight"
            />
          )}
          <button
            type="button"
            className="gene-list-row"
            title={`${gene.chrom}:${gene.start.toLocaleString()}-${gene.end.toLocaleString()}`}
            onClick={() => onSelect(gene)}
          >
            <span className="gene-list-name">{gene.name}</span>
            {partial && <span className="gene-list-note">partial</span>}
            {gene.strand && <span className="gene-list-strand">{gene.strand}</span>}
          </button>
        </div>
      ))}
      {shown.length === 0 && (
        <div className="selection-info-subtitle">No gene matches.</div>
      )}
    </div>
  )
}

function GeneDetails({
  selection,
  onClose,
  onPartsChange,
}: {
  selection: Extract<SelectionInfo, { kind: 'gene' }>
  onClose?: () => void
  onPartsChange?: (parts: ReadonlySet<string>) => void
}) {
  const {
    gene,
    source,
    referencePathName,
    referenceNodeNames,
    inGraph,
    parts,
    selectedParts,
  } = selection
  const coding = codingLength(gene)
  const firstNode = referenceNodeNames[0]
  const lastNode = referenceNodeNames[referenceNodeNames.length - 1]

  return (
    <>
      {onClose && (
        <button type="button" className="selection-gene-link gene-back" onClick={onClose}>
          ← Back
        </button>
      )}
      <h4 title={gene.name}>{gene.name}</h4>
      {source && <div className="selection-info-subtitle">{source}</div>}
      <dl className="selection-info-fields">
        <dt>Location</dt>
        <dd>
          {gene.chrom}:{gene.start.toLocaleString()}-{gene.end.toLocaleString()}
        </dd>
        <dt>Length</dt>
        <dd>{(gene.end - gene.start).toLocaleString()} bp</dd>
        {gene.strand && (
          <>
            <dt>Strand</dt>
            <dd>{gene.strand}</dd>
          </>
        )}
        {gene.exons && (
          <>
            <dt>Exons</dt>
            <dd>{gene.exons.length}</dd>
          </>
        )}
        {coding !== null && coding > 0 && (
          <>
            <dt>Coding</dt>
            <dd>{coding.toLocaleString()} bp</dd>
          </>
        )}
        {(gene.extraColumns ?? []).map((value, index) => {
          const link = transcriptLink(value)
          return link ? (
            <SelectionField
              key={`extra:${index}`}
              label={link.label}
              value={
                <a href={link.href} target="_blank" rel="noreferrer">
                  {value}
                </a>
              }
            />
          ) : (
            <SelectionField
              key={`extra:${index}`}
              label={`Column ${13 + index}`}
              value={value}
            />
          )
        })}
      </dl>
      {referencePathName && (
        <div className="selection-info-section">
          <h5>Reference nodes ({referenceNodeNames.length.toLocaleString()})</h5>
          <div className="selection-info-subtitle" title={referencePathName}>
            {referenceNodeNames.length === 0
              ? `None of ${referencePathName} is drawn here.`
              : referenceNodeNames.length === 1
                ? `Node ${firstNode} on ${referencePathName}`
                : `Nodes ${firstNode} to ${lastNode} on ${referencePathName}`}
          </div>
          {inGraph && <div className="control-warning">{inGraph}</div>}
        </div>
      )}
      {onPartsChange && referenceNodeNames.length > 0 && (
        <GenePartPicker
          parts={parts}
          selected={selectedParts}
          onChange={onPartsChange}
        />
      )}
    </>
  )
}

// Ticks for the whole gene or any of its exons and introns; the ticked ones
// are outlined in both views over exactly their bases, and the graph zooms
// to them (App).
function GenePartPicker({
  parts,
  selected,
  onChange,
}: {
  parts: (GeneStructurePart & { inGraph: boolean })[]
  selected: ReadonlySet<string>
  onChange: (parts: ReadonlySet<string>) => void
}) {
  // The whole gene and single parts are alternatives.
  const toggle = (key: string) => {
    if (key === 'gene') {
      onChange(new Set(selected.has('gene') ? [] : ['gene']))
      return
    }
    const next = new Set(selected)
    next.delete('gene')
    if (next.has(key)) next.delete(key)
    else next.add(key)
    onChange(next)
  }
  const pickAll = (kind: GeneStructurePart['kind']) =>
    onChange(
      new Set(
        parts.filter(part => part.kind === kind && part.inGraph).map(part => part.key),
      ),
    )

  return (
    <div className="selection-info-section">
      <h5>Highlight</h5>
      <label className="gene-part-row">
        <input
          type="checkbox"
          checked={selected.has('gene')}
          onChange={() => toggle('gene')}
        />
        Whole gene
      </label>
      {parts.length > 0 && (
        <>
          <div className="gene-part-actions">
            <button type="button" onClick={() => pickAll('exon')}>
              All exons
            </button>
            <button type="button" onClick={() => pickAll('intron')}>
              All introns
            </button>
            <button type="button" onClick={() => onChange(new Set())}>
              Clear
            </button>
          </div>
          <div className="gene-part-list">
            {parts.map(part => (
              <label
                key={part.key}
                className={`gene-part-row${part.inGraph ? '' : ' dimmed'}`}
                title={part.inGraph ? undefined : 'Outside this graph'}
              >
                <input
                  type="checkbox"
                  checked={selected.has(part.key)}
                  disabled={!part.inGraph}
                  onChange={() => toggle(part.key)}
                />
                <span className="gene-part-name">
                  {part.kind === 'exon' ? 'Exon' : 'Intron'} {part.number}
                </span>
                <span className="gene-part-length">
                  {(part.end - part.start).toLocaleString()} bp
                </span>
              </label>
            ))}
          </div>
        </>
      )}
    </div>
  )
}
