import { useMemo, useState } from 'react'
import {
  loadGeneIndex,
  searchGenes,
  type GeneAssembly,
  type GeneLocation,
} from '../utils/builtInGenes'
import { isRegionLike } from '../utils/regionText'

interface GeneSearchProps {
  id: string
  // null when the graph has no GRCh38/CHM13/TAIR10 track: no suggestions then.
  assembly: GeneAssembly | null
  query: string
  placeholder: string
  disabled: boolean
  // gene is the suggestion picked, so a gene with several copies (e.g. AMY1C)
  // is queried at the copy chosen, not the first one with its name.
  onQueryChange: (query: string, gene?: GeneLocation) => void
}

// The start page's search box: a gene name, with suggestions from the
// built-in GRCh38/CHM13/TAIR10 gene list, or a region, which gets none. The
// list (~250-500 KB) is only fetched once the box is first used. Enter
// submits the form unless a suggestion is highlighted, which it fills in
// instead.
export function GeneSearch({
  id,
  assembly,
  query,
  placeholder,
  disabled,
  onQueryChange,
}: GeneSearchProps) {
  const [geneIndex, setGeneIndex] = useState<{
    assembly: GeneAssembly
    genes: GeneLocation[]
  } | null>(null)
  const [isLoadingIndex, setIsLoadingIndex] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [suggestionsOpen, setSuggestionsOpen] = useState(false)
  // -1 until the arrow keys pick one.
  const [activeSuggestion, setActiveSuggestion] = useState(-1)
  const isGeneQuery = assembly !== null && !isRegionLike(query)

  const suggestions = useMemo(
    () =>
      isGeneQuery && geneIndex && geneIndex.assembly === assembly
        ? searchGenes(geneIndex.genes, query)
        : [],
    [assembly, geneIndex, isGeneQuery, query],
  )

  const ensureGeneIndex = () => {
    if (!assembly || geneIndex?.assembly === assembly || isLoadingIndex) return
    setIsLoadingIndex(true)
    setLoadError(null)
    loadGeneIndex(assembly)
      .then(genes => setGeneIndex({ assembly, genes }))
      .catch(error =>
        setLoadError(error instanceof Error ? error.message : 'Failed to load genes'),
      )
      .finally(() => setIsLoadingIndex(false))
  }

  const pick = (gene: GeneLocation) => {
    setSuggestionsOpen(false)
    setActiveSuggestion(-1)
    onQueryChange(gene.symbol, gene)
  }

  const showSuggestions = suggestionsOpen && isGeneQuery && query.trim() !== ''

  return (
    <div className="gene-search">
      <input
        id={id}
        className="control-input"
        type="search"
        autoComplete="off"
        spellCheck={false}
        role="combobox"
        aria-expanded={showSuggestions}
        aria-controls={`${id}-suggestions`}
        value={query}
        placeholder={placeholder}
        disabled={disabled}
        onFocus={() => {
          ensureGeneIndex()
          setSuggestionsOpen(true)
        }}
        onBlur={() => setSuggestionsOpen(false)}
        onChange={event => {
          onQueryChange(event.currentTarget.value)
          setActiveSuggestion(-1)
          setSuggestionsOpen(true)
          ensureGeneIndex()
        }}
        onKeyDown={event => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault()
            if (!showSuggestions || suggestions.length === 0) return
            const step = event.key === 'ArrowDown' ? 1 : -1
            setActiveSuggestion(
              (activeSuggestion + step + suggestions.length) %
                suggestions.length,
            )
          } else if (event.key === 'Enter') {
            const gene = showSuggestions ? suggestions[activeSuggestion] : undefined
            if (gene) {
              event.preventDefault()
              pick(gene)
            } else {
              setSuggestionsOpen(false)
            }
          } else if (event.key === 'Escape') {
            setSuggestionsOpen(false)
          }
        }}
      />
      {showSuggestions && (
        <ul
          id={`${id}-suggestions`}
          className="gene-search-suggestions"
          role="listbox"
        >
          {isLoadingIndex ? (
            <li className="gene-search-empty">Loading genes...</li>
          ) : suggestions.length === 0 ? (
            <li className="gene-search-empty">No matching genes</li>
          ) : (
            suggestions.map((gene, index) => (
              <li
                key={`${gene.symbol}-${gene.chrom}-${gene.start}`}
                role="option"
                aria-selected={index === activeSuggestion}
                className={index === activeSuggestion ? 'active' : undefined}
                // mousedown, not click: it fires before the input's blur
                // closes the list.
                onMouseDown={event => {
                  event.preventDefault()
                  pick(gene)
                }}
                onMouseEnter={() => setActiveSuggestion(index)}
              >
                <strong>{gene.symbol}</strong>
                <span>
                  {gene.chrom}:{gene.start.toLocaleString()}-
                  {gene.end.toLocaleString()}
                </span>
              </li>
            ))
          )}
        </ul>
      )}
      {loadError && <div className="control-error">{loadError}</div>}
    </div>
  )
}
