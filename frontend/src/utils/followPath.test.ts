import { describe, expect, it } from 'vitest'
import { WALKS_AGAINST, WALKS_ALONG, WALKS_MINUS, describeFollowedNode, followPath } from './followPath'
import { getSegmentIndex } from './segments'
import { graphFrom, tsv } from './testFixtures'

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
    expect(describeFollowedNode(followed, index('n2'))).toBe('INV#1#c walks it reversed relative to REF#0#chr1')
    expect(describeFollowedNode(followed, index('n4'))).toBe('INV#1#c walks it on its + strand (not on REF#0#chr1)')
    expect(followPath(graph, 'nope', null, '')).toBeNull()
  })
})
