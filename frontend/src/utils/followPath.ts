// Following paths in the graph view: which way each walks each node,
// relative to the reference walk (as "inverted" in the Structure view), so a
// stretch walked reversed stands out. What is followed is a whole path (the
// Paths tab) or stretches of walks (blocks picked in the Structure view), or
// several at once.

import type { Graph } from '../types'
import type { PickedStretch } from './syntenyLayout'
import { type HaploWalk, getWalkIndex, resolveReferencePath } from './walkIndex'

// Per node, how the path walks it: along or against the reference's
// orientation of the node (its + strand when the reference doesn't walk it),
// and on its + or - strand, for which way it goes on screen.
export const WALKS_ALONG = 1
export const WALKS_AGAINST = 2
export const WALKS_PLUS = 4
export const WALKS_MINUS = 8
const ON_REFERENCE = 16

// A whole path, by name; or stretches of haplotypes' walks (bp from and to
// along each), with what to call them.
export type FollowTarget =
  | { pathName: string }
  | { label: string; stretches: ReadonlyMap<number, readonly PickedStretch[]> }

export interface FollowedPath {
  // What the directions are relative to; null when there is no reference.
  referencePath: string | null
  // Per segment index (see getSegmentIndex): the WALKS_ bits of everything
  // followed, 0 when none of it walks the node.
  walks: Uint8Array
  // Each followed path or stretch's own bits, for the node hover.
  sources: { label: string; isPath: boolean; walks: Uint8Array }[]
}

export function followPath(
  graph: Graph,
  pathName: string,
  pickedReferencePath: string | null,
  preferredReferencePath: string,
): FollowedPath | null {
  return followPaths(graph, [{ pathName }], pickedReferencePath, preferredReferencePath)
}

// Null when none of the targets is in the graph.
export function followPaths(
  graph: Graph,
  targets: FollowTarget[],
  pickedReferencePath: string | null,
  preferredReferencePath: string,
): FollowedPath | null {
  const walkIndex = getWalkIndex(graph)
  const allWalks = walkIndex.haplotypes.flatMap(haplotype => haplotype.walks)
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
  // The walk's nodes overlapping bases from to to, marked in walks.
  const mark = (walk: HaploWalk, walks: Uint8Array, from = 0, to = Infinity) => {
    let position = 0
    for (let i = 0; i < walk.nodes.length && position < to; i++) {
      const node = walk.nodes[i]!
      const next = position + walkIndex.nodeLen[node]!
      if (next > from) {
        const forward = walk.fwd[i]!
        const along = referenceForward[node]! < 0 ? 1 : referenceForward[node]!
        walks[node]! |=
          (forward === along ? WALKS_ALONG : WALKS_AGAINST) |
          (forward ? WALKS_PLUS : WALKS_MINUS) |
          (referenceForward[node]! < 0 ? 0 : ON_REFERENCE)
      }
      position = next
    }
  }

  const sources: FollowedPath['sources'] = []
  for (const target of targets) {
    const walks = new Uint8Array(walkIndex.nodeLen.length)
    if ('pathName' in target) {
      const walk = allWalks.find(candidate => candidate.pathName === target.pathName)
      if (!walk) continue
      mark(walk, walks)
      sources.push({ label: target.pathName, isPath: true, walks })
    } else {
      target.stretches.forEach((list, h) => {
        for (const stretch of list) {
          const walk = walkIndex.haplotypes[h]?.walks[stretch.walk]
          if (walk) mark(walk, walks, stretch.from, stretch.to)
        }
      })
      sources.push({ label: target.label, isPath: false, walks })
    }
  }
  if (sources.length === 0) return null
  const walks = new Uint8Array(walkIndex.nodeLen.length)
  for (const source of sources) {
    for (let node = 0; node < walks.length; node++) walks[node]! |= source.walks[node]!
  }
  return { referencePath: reference ? referencePath : null, walks, sources }
}

// The node hover's lines, one per path or stretch followed that walks it,
// e.g. "HG02391#1 walks it reversed relative to CHM13#0#chr1".
export function describeFollowedNode(followed: FollowedPath, node: number): string[] {
  const { referencePath, sources } = followed
  const lines = sources.flatMap(({ label, walks: all }) => {
    const walks = all[node]!
    if (!walks) return []
    if (walks & WALKS_ALONG && walks & WALKS_AGAINST) return [`${label} walks it both ways`]
    if (!(walks & ON_REFERENCE)) {
      return [
        `${label} walks it on its ${walks & WALKS_PLUS ? '+' : '−'} strand${referencePath ? ` (not on ${referencePath})` : ''}`,
      ]
    }
    return [
      walks & WALKS_AGAINST
        ? `${label} walks it reversed relative to ${referencePath}`
        : `${label} walks it as ${referencePath} does`,
    ]
  })
  if (lines.length > 0) return lines
  const only = sources.length === 1 ? sources[0]! : null
  return [
    only?.isPath
      ? `${only.label} doesn't walk this node`
      : 'Not on the followed path or a highlighted stretch',
  ]
}
