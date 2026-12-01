import { describe, expect, it } from 'vitest'
import {
  COLOR_SCALES,
  DEFAULT_COLOR_SCALE,
  colorScaleColor,
  colorScaleStops,
  isColorScaleName,
} from './colorScales'

describe('color scales', () => {
  it('defaults to viridis', () => {
    expect(DEFAULT_COLOR_SCALE).toBe('viridis')
  })

  it("leaves out the end that would vanish into the canvas", () => {
    const lightness = ([r, g, b]: number[]) => 0.299 * r! + 0.587 * g! + 0.114 * b!
    const last = <T,>(list: T[]) => list[list.length - 1]!
    for (const name of ['viridis', 'batlow', 'cividis'] as const) {
      const all = COLOR_SCALES[name].stops.light
      const light = colorScaleStops(name, false)
      const dark = colorScaleStops(name, true)
      // Light canvas: the palest color is dropped; the darkest is kept.
      expect(lightness(last(light))).toBeLessThan(lightness(last(all)))
      expect(light[0]).toEqual(all[0])
      // Dark canvas: the darkest color is dropped; the palest is kept.
      expect(lightness(dark[0]!)).toBeGreaterThan(lightness(all[0]!))
      expect(last(dark)).toEqual(last(all))
    }
    // The rainbow has its own light and dark stops, used whole.
    expect(colorScaleStops('rainbow', false)).toBe(COLOR_SCALES.rainbow.stops.light)
  })

  it('runs from the first stop to the last', () => {
    expect(colorScaleColor('viridis', 0, false)).toEqual([68, 1, 84])
    const stops = colorScaleStops('viridis', false)
    expect(colorScaleColor('viridis', 1, false)).toEqual(stops[stops.length - 1])
  })

  it('accepts only known names (e.g. from local storage)', () => {
    expect(isColorScaleName('batlow')).toBe(true)
    expect(isColorScaleName('jet')).toBe(false)
    expect(isColorScaleName(null)).toBe(false)
  })
})
