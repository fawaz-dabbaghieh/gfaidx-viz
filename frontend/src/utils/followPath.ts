// Following one path in the graph view: which way it walks each node,
// relative to the reference walk (as "inverted" in the Structure view), so a
// stretch it walks reversed stands out.

import type { Graph } from '../types'
import { getWalkIndex, resolveReferencePath } from './walkIndex'

// Per node, how the path walks it: along or against the reference's
// orientation of the node (its + strand when the reference doesn't walk it),
// and on its + or - strand, for which way it goes on screen.
export const WALKS_ALONG = 1
export const WALKS_AGAINST = 2
export const WALKS_PLUS = 4
export const WALKS_MINUS = 8
const ON_REFERENCE = 16

export interface FollowedPath {
  pathName: string
  // What the directions are relative to; null when there is no reference.
  referencePath: string | null
  // Per segment index (see getSegmentIndex): the WALKS_ bits, 0 when the
  // path doesn't walk the node.
  walks: Uint8Array
}

export function followPath(
  graph: Graph,
  pathName: string,
  pickedReferencePath: string | null,
  preferredReferencePath: string,
): FollowedPath | null {
  const walkIndex = getWalkIndex(graph)
  const allWalks = walkIndex.haplotypes.flatMap(haplotype => haplotype.walks)
  const walk = allWalks.find(candidate => candidate.pathName === pathName)
  if (!walk) return null
  const referencePath = resolveReferencePath(
    walkIndex,
    pickedReferencePath,
    preferredReferencePath || null,
  )
  const reference = allWalks.find(candidate => candidate.pathName === referencePath)
  // The reference's orientation of each node it walks (its first pass):
  // 1 forward, 0 reverse, -1 not on it.
  const referenceForward = new Int8Array(walkIndex.nodeLen.length).fill(-1)
  if (reference) {
    for (let i = 0; i < reference.nodes.length; i++) {
      const node = reference.nodes[i]!
      if (referenceForward[node]! < 0) referenceForward[node] = reference.fwd[i]!
    }
  }
  const walks = new Uint8Array(walkIndex.nodeLen.length)
  for (let i = 0; i < walk.nodes.length; i++) {
    const node = walk.nodes[i]!
    const forward = walk.fwd[i]!
    const along = referenceForward[node]! < 0 ? 1 : referenceForward[node]!
    walks[node]! |=
      (forward === along ? WALKS_ALONG : WALKS_AGAINST) |
      (forward ? WALKS_PLUS : WALKS_MINUS) |
      (referenceForward[node]! < 0 ? 0 : ON_REFERENCE)
  }
  return { pathName, referencePath: reference ? referencePath : null, walks }
}

// The node hover's line, e.g. "HG02391#1 walks it reversed relative to
// CHM13#0#chr1".
export function describeFollowedNode(followed: FollowedPath, node: number): string {
  const walks = followed.walks[node]!
  const { pathName, referencePath } = followed
  if (!walks) return `${pathName} doesn't walk this node`
  if (walks & WALKS_ALONG && walks & WALKS_AGAINST) return `${pathName} walks it both ways`
  if (!(walks & ON_REFERENCE)) {
    return `${pathName} walks it on its ${walks & WALKS_PLUS ? '+' : '−'} strand${referencePath ? ` (not on ${referencePath})` : ''}`
  }
  return walks & WALKS_AGAINST
    ? `${pathName} walks it reversed relative to ${referencePath}`
    : `${pathName} walks it as ${referencePath} does`
}
