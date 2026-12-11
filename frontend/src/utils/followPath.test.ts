import { describe, expect, it } from 'vitest'
import { WALKS_AGAINST, WALKS_ALONG, WALKS_MINUS, describeFollowedNode, followPath, followPaths } from './followPath'
import { getSegmentIndex } from './segments'
import { graphFrom, tsv } from './testFixtures'
import { getWalkIndex } from './walkIndex'

// INV walks n2 reversed; n4 is its own, off the reference.
const graph = graphFrom(tsv([
  ...['n1', 'n2', 'n3', 'n4'].map(name => `S ${name} AAAA`),
  'W REF 0 chr1 0 12 >n1>n2>n3',
  'W INV 1 c 0 16 >n1<n2>n3>n4',
]))

describe('followPath', () => {
  it('marks the nodes a path walks against the reference', () => {
    const followed = followPath(graph, 'INV#1#c', null, 'REF#0#chr1')!
    const index = (name: string) => getSegmentIndex(graph).indexByName.get(name)!
    expect(followed.referencePath).toBe('REF#0#chr1')
    expect(followed.walks[index('n1')]! & WALKS_ALONG).toBeTruthy()
    expect(followed.walks[index('n2')]! & WALKS_AGAINST).toBeTruthy()
    expect(followed.walks[index('n2')]! & WALKS_MINUS).toBeTruthy()
    expect(describeFollowedNode(followed, index('n2'))).toEqual(['INV#1#c walks it reversed relative to REF#0#chr1'])
    expect(describeFollowedNode(followed, index('n4'))).toEqual(['INV#1#c walks it on its + strand (not on REF#0#chr1)'])
    expect(followPath(graph, 'nope', null, '')).toBeNull()
  })

  it('follows stretches of walks, alongside a whole path', () => {
    const index = (name: string) => getSegmentIndex(graph).indexByName.get(name)!
    const inv = getWalkIndex(graph).haplotypes.findIndex(haplotype => haplotype.sample === 'INV')
    // INV's bases 4-8: its reversed n2 only.
    const stretches = new Map([[inv, [{ walk: 0, from: 4, to: 8, inverted: true }]]])
    const followed = followPaths(graph, [{ label: 'The inversion', stretches }], null, 'REF#0#chr1')!
    expect(followed.walks[index('n2')]! & WALKS_AGAINST).toBeTruthy()
    expect(followed.walks[index('n1')]).toBe(0)
    expect(describeFollowedNode(followed, index('n1'))).toEqual(['Not on the followed path or a highlighted stretch'])
    const both = followPaths(graph, [{ pathName: 'REF#0#chr1' }, { label: 'The inversion', stretches }], null, 'REF#0#chr1')!
    expect(describeFollowedNode(both, index('n2'))).toEqual([
      'REF#0#chr1 walks it as REF#0#chr1 does',
      'The inversion walks it reversed relative to REF#0#chr1',
    ])
  })
})
