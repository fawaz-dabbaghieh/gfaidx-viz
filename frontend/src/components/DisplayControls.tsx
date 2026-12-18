import type { ColorScheme } from '../types'
import { HAPLOTYPE_SHARING_GRADIENT } from '../utils/haplotypeSharingColor'
import { type ColorScaleName, COLOR_SCALES } from '../utils/colorScales'
import { geneGradient } from '../utils/geneNodes'
import { RGFA_REFERENCE_COLOR, rgfaRankGradient } from '../utils/rgfaRank'
import { HelpIcon } from './HelpIcon'

interface DisplayControlsProps {
  isComputing: boolean
  zoom: number
  onZoomChange: (zoom: number) => void
  colorScheme: ColorScheme
  onColorSchemeChange: (scheme: ColorScheme) => void
  // The color scale for position along a gene or the reference.
  colorScale: ColorScaleName
  onColorScaleChange: (scale: ColorScaleName) => void
  // Haplotypes in the graph, for the Haplotype Sharing legend (0 unless
  // that scheme is chosen), or why there are none to count.
  haplotypeCount: number
  noHaplotypesMessage: string | null
  // The highest rGFA rank (SR tag), null when the graph has none; for the
  // rGFA Rank legend.
  rgfaMaxRank: number | null
  // For the Genes legend: the reference the genes sit on and how many of
  // them are in the graph, or why there are none (null unless that scheme is
  // chosen).
  geneLegend:
    | { referencePath: string; geneCount: number; cutOff: string[] }
    | { message: string }
    | null
  isDarkMode: boolean
  drawLabels: boolean
  onDrawLabelsChange: (draw: boolean) => void
  // Feature B: gene track toggle. Disabled (not hidden) when there are no
  // genes for the drawn reference, so the control is still discoverable.
  hasGeneTrack: boolean
  // Where the genes come from (the user's BED file or the built-in set).
  geneTrackSource: string | null
  showGeneTrack: boolean
  onShowGeneTrackChange: (show: boolean) => void
}

// The everyday display choices (the "Display" tab), which apply to the
// current drawing. Force-directed or Linear is chosen under the graph
// (LayoutBar), and fine-tuning sliders live in AdvancedControls.
export function DisplayControls({
  isComputing,
  colorScheme,
  onColorSchemeChange,
  colorScale,
  onColorScaleChange,
  haplotypeCount,
  noHaplotypesMessage,
  rgfaMaxRank,
  geneLegend,
  isDarkMode,
  drawLabels,
  onDrawLabelsChange,
  hasGeneTrack,
  geneTrackSource,
  showGeneTrack,
  onShowGeneTrackChange,
}: DisplayControlsProps) {
  // The zoom slider is temporarily hidden (broken sync with canvas wheel-zoom);
  // `zoom`/`onZoomChange` stay in the prop contract for when it's re-enabled.

  return (
    <div className="settings-tab-content">
      <div className="settings-grid">
        <div className="control-group">
          <label>
            <strong>Color Scheme:</strong>
            <HelpIcon
              text={
                'Uniform: one color for every contig. ' +
                'Rainbow: a distinct color per contig. ' +
                'Color by Depth: color scaled by sequencing depth. ' +
                'Haplotype Sharing: a heat map of how many haplotypes carry ' +
                'each node, from red (one) to blue (all); grey where none ' +
                'does. ' +
                'rGFA Rank: for rGFA graphs (e.g. from minigraph), reference ' +
                'nodes (rank 0) in blue and the rest in orange, by the order ' +
                'their assemblies were added. ' +
                'Genes: reference nodes inside genes, colored from the ' +
                "gene's 5′ start to its 3′ end; introns faded. " +
                'Grey: greyscale, useful when relying on path colors instead.'
              }
            />
          </label>
          <select
            value={colorScheme}
            onChange={e => onColorSchemeChange(e.target.value as ColorScheme)}
            disabled={isComputing}
            className="color-scheme-select"
          >
            <option value="uniform">Uniform Color</option>
            <option value="random">Rainbow</option>
            <option value="depth">Color by Depth</option>
            <option value="haplotypes">Haplotype Sharing</option>
            <option value="rgfaRank">rGFA Rank</option>
            <option value="genes">Genes</option>
            <option value="grey">Grey</option>
          </select>
          {colorScheme === 'haplotypes' &&
            (noHaplotypesMessage ? (
              <div className="control-hint">{noHaplotypesMessage}</div>
            ) : (
              <div className="color-scheme-legend">
                <div
                  className="color-scheme-gradient"
                  style={{ background: HAPLOTYPE_SHARING_GRADIENT }}
                />
                <div className="color-scheme-legend-labels">
                  <span>1 haplotype</span>
                  <span>all {haplotypeCount.toLocaleString()}</span>
                </div>
              </div>
            ))}
          {colorScheme === 'rgfaRank' &&
            (rgfaMaxRank === null ? (
              <div className="control-hint">
                This graph has no rGFA rank (SR) tags; only rGFA graphs, e.g.
                from minigraph, have them.
              </div>
            ) : (
              <div className="color-scheme-legend">
                <div className="color-scheme-legend-key">
                  <span
                    className="bubbles-panel-swatch"
                    style={{
                      background: `rgb(${RGFA_REFERENCE_COLOR.join(', ')})`,
                    }}
                  />
                  Reference (rank 0)
                </div>
                {rgfaMaxRank > 0 && (
                  <>
                    <div
                      className="color-scheme-gradient"
                      style={{ background: rgfaRankGradient(isDarkMode) }}
                    />
                    <div className="color-scheme-legend-labels">
                      <span>rank 1 (first added)</span>
                      <span>rank {rgfaMaxRank} (last)</span>
                    </div>
                  </>
                )}
              </div>
            ))}
          {colorScheme === 'genes' &&
            geneLegend &&
            ('message' in geneLegend ? (
              <div className="control-hint">{geneLegend.message}</div>
            ) : (
              <div className="color-scheme-legend">
                <div className="color-scheme-legend-key">Exons</div>
                <div
                  className="color-scheme-gradient"
                  style={{ background: geneGradient(isDarkMode, false, colorScale) }}
                />
                <div className="color-scheme-legend-key gene-legend-introns">
                  Introns
                </div>
                <div
                  className="color-scheme-gradient"
                  style={{ background: geneGradient(isDarkMode, true, colorScale) }}
                />
                <div className="color-scheme-legend-labels">
                  <span>5′ gene start</span>
                  <span>3′ gene end</span>
                </div>
                <div className="control-hint">
                  {geneLegend.geneCount.toLocaleString()}{' '}
                  {geneLegend.geneCount === 1 ? 'gene' : 'genes'} on{' '}
                  {geneLegend.referencePath}. Grey: outside genes, or not on
                  the reference (only reference sequence is annotated). Hover
                  a node for its gene and exon or intron.
                </div>
                {geneLegend.cutOff.length > 0 && (
                  <div className="control-hint">
                    Cut off by the graph's edge, so only part of the color
                    range shows: {geneLegend.cutOff.join('; ')}.
                  </div>
                )}
              </div>
            ))}
        </div>

        <div className="control-group">
          <label>
            Color Scale:
            <HelpIcon
              text={
                'For position along a gene (the Genes color scheme) and ' +
                'along the reference (the Structure view). Viridis, Batlow ' +
                'and Cividis are perceptually uniform and stay readable ' +
                'with the common kinds of color blindness; Cividis looks ' +
                'the same to most people with color blindness.'
              }
            />
          </label>
          <select
            value={colorScale}
            onChange={e => onColorScaleChange(e.target.value as ColorScaleName)}
            className="color-scale-select"
          >
            {Object.entries(COLOR_SCALES).map(([name, scale]) => (
              <option key={name} value={name}>
                {scale.label}
              </option>
            ))}
          </select>
        </div>

        <div className="control-group">
          <label>
            <input
              type="checkbox"
              checked={drawLabels}
              onChange={e => onDrawLabelsChange(e.target.checked)}
              disabled={isComputing}
            />{' '}
            Draw Labels
          </label>
          <div className="control-hint">
            Show contig names on the graph. Set the minimum contig length in
            the Advanced tab.
          </div>
        </div>

        <div className="control-group">
          <label>
            <input
              type="checkbox"
              checked={showGeneTrack}
              onChange={e => onShowGeneTrackChange(e.target.checked)}
              disabled={isComputing || !hasGeneTrack}
            />{' '}
            Show Gene Track{!hasGeneTrack && ' (no genes for this view)'}
          </label>
          <div className="control-hint">
            {hasGeneTrack && geneTrackSource
              ? `Genes from ${geneTrackSource}. `
              : 'Genes are added automatically when a GRCh38, CHM13 or TAIR10 ' +
                'path is drawn with Linear. '}
            Load your own BED in the Styling tab to replace them.
          </div>
        </div>

      </div>
    </div>
  )
}
