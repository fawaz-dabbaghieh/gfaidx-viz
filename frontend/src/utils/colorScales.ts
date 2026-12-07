// The app's color scales for a position along something (a gene, the
// reference): one setting, used by the Genes color scheme and the Structure
// view. Viridis is the default: perceptually uniform and readable with the
// common kinds of color blindness (see Crameri, Shephard & Heron, "The misuse
// of colour in science communication", Nature Communications 11:5444, 2020).
//
// Each scale is nine evenly spaced samples of the published map: viridis
// (van der Walt & Smith) and cividis (Nuñez, Anderton & Renslow 2018) from
// matplotlib 3.9.2's _cm_listed.py, batlow from Crameri's Scientific colour
// maps (as in the cmcrameri package). Rainbow is the Genes scheme's earlier
// scale, kept as a choice.

import { type Rgb, rampColor, rampGradient } from './colorRamp'

export type ColorScaleName = 'viridis' | 'batlow' | 'cividis' | 'rainbow'

export const DEFAULT_COLOR_SCALE: ColorScaleName = 'viridis'

type Theme = 'light' | 'dark'

interface ColorScale {
  label: string
  stops: Record<Theme, Rgb[]>
  // The part of the scale used on each canvas: the end closest to the
  // canvas's own color is left out, so it doesn't vanish into it.
  range: Record<Theme, [number, number]>
}

const VIRIDIS: Rgb[] = [
  [68, 1, 84], [71, 45, 123], [59, 82, 139], [44, 114, 142], [33, 145, 140],
  [39, 173, 129], [92, 200, 99], [170, 220, 50], [253, 231, 37],
]
const BATLOW: Rgb[] = [
  [1, 25, 89], [17, 67, 96], [34, 96, 97], [77, 115, 77], [130, 130, 49],
  [190, 144, 53], [241, 157, 107], [253, 180, 180], [250, 204, 250],
]
const CIVIDIS: Rgb[] = [
  [0, 34, 78], [26, 56, 111], [67, 78, 108], [97, 101, 111], [125, 124, 120],
  [154, 147, 118], [187, 173, 109], [221, 200, 88], [254, 232, 56],
]

export const COLOR_SCALES: Record<ColorScaleName, ColorScale> = {
  viridis: {
    label: 'Viridis',
    stops: { light: VIRIDIS, dark: VIRIDIS },
    range: { light: [0, 0.9], dark: [0.12, 1] },
  },
  batlow: {
    label: 'Batlow',
    stops: { light: BATLOW, dark: BATLOW },
    range: { light: [0, 0.82], dark: [0.12, 1] },
  },
  cividis: {
    label: 'Cividis',
    stops: { light: CIVIDIS, dark: CIVIDIS },
    range: { light: [0, 0.92], dark: [0.1, 1] },
  },
  // Blue through cyan, green, yellow and orange to red; mid tones on the
  // light canvas so yellow and green stay visible, lighter ones on the dark.
  rainbow: {
    label: 'Rainbow (not color-blind safe)',
    stops: {
      light: [
        [37, 99, 235], [8, 145, 178], [22, 163, 74],
        [202, 138, 4], [234, 88, 12], [220, 38, 38],
      ],
      dark: [
        [96, 165, 250], [34, 211, 238], [74, 222, 128],
        [250, 204, 21], [251, 146, 60], [248, 113, 113],
      ],
    },
    range: { light: [0, 1], dark: [0, 1] },
  },
}

export function isColorScaleName(value: unknown): value is ColorScaleName {
  return typeof value === 'string' && value in COLOR_SCALES
}

const usedStops = new Map<string, Rgb[]>()

// The stops drawn on a canvas: the used part of the scale, resampled.
export function colorScaleStops(name: ColorScaleName, isDarkMode: boolean): Rgb[] {
  const theme: Theme = isDarkMode ? 'dark' : 'light'
  const key = `${name}:${theme}`
  let stops = usedStops.get(key)
  if (!stops) {
    const scale = COLOR_SCALES[name]
    const [from, to] = scale.range[theme]
    const all = scale.stops[theme]
    stops =
      from === 0 && to === 1
        ? all
        : Array.from({ length: all.length }, (_, k) =>
            rampColor(all, from + ((to - from) * k) / (all.length - 1)),
          )
    usedStops.set(key, stops)
  }
  return stops
}

// The color at t (0 to 1) along the scale.
export function colorScaleColor(name: ColorScaleName, t: number, isDarkMode: boolean): Rgb {
  return rampColor(colorScaleStops(name, isDarkMode), t)
}

// The scale as a CSS gradient, for legends.
export function colorScaleGradient(name: ColorScaleName, isDarkMode: boolean): string {
  return rampGradient(colorScaleStops(name, isDarkMode))
}
