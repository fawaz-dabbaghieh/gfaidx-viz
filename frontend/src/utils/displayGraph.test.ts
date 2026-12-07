import { describe, expect, it } from 'vitest'
import type { Graph, GraphEdge, GraphNode } from '../types'
import {
  type DisplayGraph,
  buildDisplayGraph,
  getDisplayGraph,
  getPathsWithRepeatedSegments,
  pathHasRepeatedSegments,
  stripNodeOrientation,
} from './displayGraph'
import { FIXTURE, graphFrom, tsv } from './testFixtures'

// The string-keyed buildDisplayGraph this file's version replaced, kept here
// to check the faster one gives exactly the same display graph.
function referenceBuildDisplayGraph(graph: Graph) {
  const reverse = (id: string) =>
    id.endsWith('+')
      ? `${id.slice(0, -1)}-`
      : id.endsWith('-')
        ? `${id.slice(0, -1)}+`
        : id
  const canonicalKey = (from: string, to: string) => {
    const forward = `${from}->${to}`
    const reverseComplement = `${reverse(to)}->${reverse(from)}`
    return forward < reverseComplement ? forward : reverseComplement
  }
  const nodeGroups = new Map<string, GraphNode[]>()
  for (const node of graph.nodes) {
    const key = stripNodeOrientation(node.id)
    if (!nodeGroups.has(key)) nodeGroups.set(key, [])
    nodeGroups.get(key)!.push(node)
  }
  const nodes = Array.from(nodeGroups.entries(), ([key, grouped]) => {
    const ids = grouped.map(node => node.id)
    const representativeId =
      ids.find(id => id.endsWith('+')) ?? [...ids].sort()[0] ?? ids[0]!
    return {
      key,
      representativeId,
      node: grouped.find(node => node.id === representativeId) ?? grouped[0]!,
      nodeIds: ids,
      segments: [],
    }
  })
  const nodesByKey = new Map(nodes.map(node => [node.key, node]))
  const edgeGroups = new Map<string, GraphEdge[]>()
  for (const edge of graph.edges) {
    const key = canonicalKey(edge.from, edge.to)
    if (!edgeGroups.has(key)) edgeGroups.set(key, [])
    edgeGroups.get(key)!.push(edge)
  }
  const shells = new Map(
    Array.from(edgeGroups, ([key, edges]) => [
      key,
      {
        representativeEdge:
          edges.find(
            edge =>
              edge.from ===
                nodesByKey.get(stripNodeOrientation(edge.from))?.representativeId &&
              edge.to ===
                nodesByKey.get(stripNodeOrientation(edge.to))?.representativeId,
          ) ?? edges[0]!,
        edges,
        traversals: [] as number[],
        counts: [] as number[],
        pathIndex: -1,
        forwardSlot: -1,
        reverseSlot: -1,
      },
    ]),
  )
  const paths = graph.paths ?? []
  paths.forEach((path, pathIndex) => {
    for (let i = 0; i < path.nodeIds.length - 1; i++) {
      const from = path.nodeIds[i]!
      const to = path.nodeIds[i + 1]!
      const shell = shells.get(canonicalKey(from, to))
      if (!shell) continue
      const isForward =
        from === shell.representativeEdge.from && to === shell.representativeEdge.to
      if (shell.pathIndex !== pathIndex) {
        shell.pathIndex = pathIndex
        shell.forwardSlot = -1
        shell.reverseSlot = -1
      }
      const slot = isForward ? shell.forwardSlot : shell.reverseSlot
      if (slot >= 0) {
        shell.counts[slot]!++
        continue
      }
      if (isForward) shell.forwardSlot = shell.traversals.length
      else shell.reverseSlot = shell.traversals.length
      shell.traversals.push(isForward ? pathIndex : -pathIndex - 1)
      shell.counts.push(1)
    }
  })
  const edges = Array.from(shells, ([key, shell]) => {
    const pathTraversals = Int32Array.from(shell.traversals)
    const pathIndices = new Set(
      Array.from(pathTraversals, encoded => (encoded >= 0 ? encoded : -encoded - 1)),
    )
    return {
      key,
      representativeEdge: shell.representativeEdge,
      edges: shell.edges,
      fromNodeKey: stripNodeOrientation(shell.representativeEdge.from),
      toNodeKey: stripNodeOrientation(shell.representativeEdge.to),
      pathIds: Array.from(pathIndices, index => paths[index]!.name),
      pathTraversals,
      traversalCounts: Uint32Array.from(shell.counts),
    }
  })
  return { nodes, nodesByKey, edges }
}

const comparable = (displayGraph: DisplayGraph) => ({
  ...displayGraph,
  nodesByKey: [...displayGraph.nodesByKey.keys()],
  edges: displayGraph.edges.map(edge => ({
    ...edge,
    pathTraversals: Array.from(edge.pathTraversals),
    traversalCounts: Array.from(edge.traversalCounts),
  })),
})

// A random graph: links between random oriented nodes, and paths that mostly
// follow links in either direction, sometimes jump without one, loop back,
// or use a node id that isn't in the graph.
function randomGraph(seed: number): Graph {
  let state = seed
  const random = (n: number) => {
    state = (state * 1103515245 + 12345) % 2147483648
    return state % n
  }
  const segments = 2 + random(30)
  const orientation = () => (random(2) ? '+' : '-')
  const lines = Array.from({ length: segments }, (_, i) => `S ${i + 1} ACGT`)
  const links: [number, string, number, string][] = []
  for (let i = 0; i < segments * 2; i++) {
    const link: [number, string, number, string] = [
      1 + random(segments),
      orientation(),
      1 + random(segments),
      orientation(),
    ]
    links.push(link)
    lines.push(`L ${link[0]} ${link[1]} ${link[2]} ${link[3]} 0M`)
  }
  const flip = (strand: string) => (strand === '+' ? '-' : '+')
  for (let p = 0; p < 1 + random(6); p++) {
    const steps: string[] = []
    const [a, sa] = [1 + random(segments), orientation()]
    steps.push(`${a}${sa}`)
    for (let s = 0; s < random(40); s++) {
      const last = steps[steps.length - 1]!
      const name = Number(last.slice(0, -1))
      const strand = last.slice(-1)
      const options = links.flatMap(([x, sx, y, sy]) => [
        ...(x === name && sx === strand ? [`${y}${sy}`] : []),
        ...(y === name && sy === flip(strand) ? [`${x}${flip(sx)}`] : []),
      ])
      steps.push(
        options.length && random(8)
          ? options[random(options.length)]!
          : random(10)
            ? `${1 + random(segments)}${orientation()}`
            : `${segments + 5}+`,
      )
    }
    lines.push(`P path${p} ${steps.join(',')} *`)
  }
  return graphFrom(tsv(lines))
}

describe('buildDisplayGraph', () => {
  it('matches the string-keyed version on the shared fixture', () => {
    const graph = graphFrom(FIXTURE)
    expect(comparable(buildDisplayGraph(graph))).toEqual(
      comparable(referenceBuildDisplayGraph(graph)),
    )
  })

  it('matches the string-keyed version on 300 random graphs', () => {
    for (let seed = 1; seed <= 300; seed++) {
      const graph = randomGraph(seed)
      expect(comparable(buildDisplayGraph(graph)), `seed ${seed}`).toEqual(
        comparable(referenceBuildDisplayGraph(graph)),
      )
    }
  })

  it('is built once per graph', () => {
    const graph = graphFrom(FIXTURE)
    expect(getDisplayGraph(graph)).toBe(getDisplayGraph(graph))
  })
})

describe('getPathsWithRepeatedSegments', () => {
  it('agrees with pathHasRepeatedSegments on every path', () => {
    for (let seed = 1; seed <= 300; seed++) {
      const graph = randomGraph(seed)
      const expected = (graph.paths ?? [])
        .filter(path => pathHasRepeatedSegments(path.nodeIds))
        .map(path => path.name)
      expect([...getPathsWithRepeatedSegments(graph)], `seed ${seed}`).toEqual(expected)
    }
    // HG3#1 passes the bubble twice; the others don't repeat a segment.
    expect([...getPathsWithRepeatedSegments(graphFrom(FIXTURE))]).toEqual(['HG3#1#chr1'])
  })
})
