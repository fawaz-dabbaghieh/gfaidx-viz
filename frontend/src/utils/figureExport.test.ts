import { describe, expect, it } from 'vitest'
import { compactSvg, figureFileName } from './figureExport'

describe('compactSvg', () => {
  it('rounds coordinates, drops no-op attributes and sets portable fonts, leaving text alone', () => {
    const svg =
      '<svg><path fill="none" stroke="none"/>' +
      '<path fill="none" stroke="#777" paint-order="fill stroke markers" d=" M 40.034004000470645 550.0056936514496 L -3.14159 2.5" stroke-dasharray=""/>' +
      '<text x="1.23456" font-family="system-ui, sans-serif" text-decoration="undefined">pi is 3.14159</text></svg>'
    expect(compactSvg(svg)).toBe(
      '<svg><path fill="none" stroke="#777" d=" M 40.03 550.01 L -3.14 2.5"/>' +
        '<text x="1.23" font-family="Helvetica, Arial, sans-serif">pi is 3.14159</text></svg>',
    )
  })
})

describe('figureFileName', () => {
  it('names the figure after the graph and the view', () => {
    expect(figureFileName('chr1_103250000_103950000.gfa', 'graph')).toBe('chr1_103250000_103950000.graph')
    expect(figureFileName('my graph (v2).gfa.gz', 'structure')).toBe('my_graph_v2_.structure')
  })
})
