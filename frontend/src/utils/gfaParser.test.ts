import { describe, expect, it } from 'vitest'
import { parseGFA } from './gfaParser'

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
