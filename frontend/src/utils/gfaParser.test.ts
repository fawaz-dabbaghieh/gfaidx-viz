import { describe, expect, it } from 'vitest'
import { USES_FORWARD, USES_REVERSE, parseGFA, parseGFAInSteps } from './gfaParser'

// How walks were read before: every /([<>])([^<>]+)/ match is one step.
const regexSteps = (walk: string) =>
  Array.from(
    walk.matchAll(/([<>])([^<>]+)/g),
    ([, orientation, name]) => `${name}${orientation === '>' ? '+' : '-'}`,
  )

describe('parseGFA walks', () => {
  it('reads W-line steps as the regular expression did', () => {
    const walks = [
      '>1>2<3',
      '<s10>s11<s10',
      '>>1<<2>',
      'x>1y<2',
      '>chr1:5-10<node.2',
      '',
      '<',
      '>a>a>a',
    ]
    for (const walk of walks) {
      const [path] = parseGFA(`W\tS\t1\tchr\t0\t1\t${walk}`).paths
      expect(path!.steps, walk).toEqual(regexSteps(walk))
    }
  })

  it('keeps P-line steps as written', () => {
    const [path] = parseGFA('P\tp1\t1+,2-,3+\t*').paths
    expect(path!.steps).toEqual(['1+', '2-', '3+'])
  })
})

describe('parseGFA segment ids', () => {
  it('shares one id string per orientation and records which are used', () => {
    const graph = parseGFA(
      ['S\t1\tA', 'S\t2\tC', 'S\ts3\tG', 'L\t1\t+\t2\t-\t0M', 'W\tx\t0\tc\t0\t3\t>1<2>s3', 'P\tp\t1+,s3+\t*'].join('\n'),
    )
    const [walk, path] = graph.paths
    expect(walk!.steps).toEqual(['1+', '2-', 's3+'])
    expect(path!.steps[0]).toBe(walk!.steps[0])
    expect(path!.steps[1]).toBe(walk!.steps[2])
    expect(graph.segmentIds.get('1')!.uses).toBe(USES_FORWARD)
    expect(graph.segmentIds.get('2')!.uses).toBe(USES_REVERSE)
    expect(graph.segmentIds.get('s3')!.forward).toBe('s3+')
  })

  it('reads the same in steps as all at once', async () => {
    const gfa = ['S\t1\tA', 'S\t2\tC', 'L\t1\t+\t2\t+\t0M', 'W\tx\t0\tc\t0\t2\t>1>2'].join('\r\n')
    const stepped = await parseGFAInSteps(gfa, async () => {}, 0)
    expect(stepped.nodes).toEqual(parseGFA(gfa).nodes)
    expect(stepped.paths[0]!.steps).toEqual(['1+', '2+'])
  })
})
