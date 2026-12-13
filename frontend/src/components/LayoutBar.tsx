import { useMemo, useState } from 'react'
import type { GraphPath, LayoutOptions } from '../types'
import { SearchSelect } from './SearchSelect'

// A Reference Path choice: a path, or '' for node-ID order.
interface ReferenceOption {
  name: string
  label: string
  // A path that repeats a segment can't be laid out as a straight line.
  disabled: boolean
}

// Module-level so SearchSelect's per-item search text is computed once.
const referenceOptionLabel = (option: ReferenceOption) => option.label
const referenceOptionDisabled = (option: ReferenceOption) => option.disabled

interface LayoutBarProps {
  options: LayoutOptions
  onChange: (options: LayoutOptions) => void
  hasPathsInGraph: boolean
  // False when node IDs aren't all integers: the layout engine can't order
  // those, so Linear then needs a reference path.
  canOrderByNodeId: boolean
  paths: GraphPath[]
  // Paths that pass a segment twice, which can't be the reference path.
  repeatedPathNames: Set<string>
  // Linear is chosen, but without a reference path it can't be drawn.
  needsReferencePath: boolean
}

// Under the graph: Force-directed or Linear, which redraws the graph straight
// away (see App), with Linear's own options folded away under a triangle.
export function LayoutBar({
  options,
  onChange,
  hasPathsInGraph,
  canOrderByNodeId,
  paths,
  repeatedPathNames,
  needsReferencePath,
}: LayoutBarProps) {
  const [linearOptionsOpen, setLinearOptionsOpen] = useState(false)
  // A pangenome graph can have hundreds of haplotype paths, so the list can
  // be searched as well as scrolled.
  const referenceOptions = useMemo((): ReferenceOption[] => {
    const pathOptions = paths.map(path => {
      const disabled = repeatedPathNames.has(path.name)
      return {
        name: path.name,
        label: disabled
          ? `${path.name} (repeated segments - unavailable)`
          : path.name,
        disabled,
      }
    })
    return canOrderByNodeId
      ? [{ name: '', label: 'Node ID order', disabled: false }, ...pathOptions]
      : pathOptions
  }, [canOrderByNodeId, paths, repeatedPathNames])
  const linearLayoutUnavailable = !canOrderByNodeId && !hasPathsInGraph
  const showLinearOptions =
    options.linearLayout && (linearOptionsOpen || needsReferencePath)

  return (
    <div className="layout-bar">
      <div className="layout-bar-row">
        <span className="layout-bar-label">Layout</span>
        <div className="view-switch" role="radiogroup" aria-label="Layout">
          {(
            [
              [false, 'Force-directed'],
              [true, 'Linear'],
            ] as const
          ).map(([linear, label]) => (
            <button
              key={label}
              type="button"
              role="radio"
              aria-checked={options.linearLayout === linear}
              className={options.linearLayout === linear ? 'active' : undefined}
              onClick={() => onChange({ ...options, linearLayout: linear })}
              disabled={linear && linearLayoutUnavailable}
              title={
                linear && linearLayoutUnavailable
                  ? "Node IDs aren't numeric and the graph has no path to straighten"
                  : undefined
              }
            >
              {label}
            </button>
          ))}
        </div>
        {options.linearLayout && (
          <button
            type="button"
            className="disclosure-toggle"
            aria-expanded={showLinearOptions}
            onClick={() => setLinearOptionsOpen(!showLinearOptions)}
          >
            Linear options
          </button>
        )}
      </div>

      {showLinearOptions && (
        <div className="layout-bar-options">
          {hasPathsInGraph && (
            <div className="control-group">
              <label htmlFor="reference-path-select">Reference path</label>
              <SearchSelect
                id="reference-path-select"
                items={referenceOptions}
                selectedIndex={referenceOptions.findIndex(
                  option => option.name === options.referencePathName,
                )}
                getLabel={referenceOptionLabel}
                isDisabled={referenceOptionDisabled}
                onSelect={index =>
                  onChange({
                    ...options,
                    referencePathName: referenceOptions[index]!.name,
                  })
                }
                placeholder="Choose a reference path..."
                disabled={false}
              />
              <div className="control-hint">
                Kept straight, in traversal order.
                {needsReferencePath &&
                  " Node IDs aren't numeric, so choose a path to draw the graph linearly."}
              </div>
              {repeatedPathNames.size > 0 && (
                <div className="control-hint">
                  {repeatedPathNames.size} path
                  {repeatedPathNames.size === 1 ? '' : 's'} can't be the
                  reference because they repeat a segment.
                </div>
              )}
            </div>
          )}

          {options.referencePathName && (
            <div className="control-group">
              <label>
                Straightening rounds
                <span className="control-value">
                  {options.referencePathRelaxRounds}
                </span>
              </label>
              <input
                type="range"
                min="1"
                max="8"
                value={options.referencePathRelaxRounds}
                onChange={e =>
                  onChange({
                    ...options,
                    referencePathRelaxRounds: parseInt(e.target.value),
                  })
                }
              />
              <div className="control-hint">
                How often the layout settles around the reference. More is
                straighter, but slower.
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
