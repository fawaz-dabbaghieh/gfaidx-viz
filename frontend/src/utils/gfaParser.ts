import { NameMap } from './nameMap'

// A copy of a string cut out of the file's text. V8 keeps a cut-out string as
// a pointer into the text it came from, so a single segment name or sequence
// kept as cut would keep the whole file's text in memory (hundreds of MB for
// a large graph, against a few MB of sequence).
const detach = (text: string) => (' ' + text).slice(1)

function parseTag(tag: string, tags: Record<string, string | number>) {
  // Tag values can themselves contain colons (B arrays, J json), so only the
  // name and type are split off the front; the rest is rejoined as the value.
  const [name, type, ...valueParts] = tag.split(':')
  const val = valueParts.join(':')
  if (!name || !type || !val) return

  switch (type) {
    case 'i':
    case 'f':
      // Both int and float tags (e.g. dp:f:12.5) are stored as numbers so
      // depth and other numeric tags parse correctly either way.
      tags[name] = Number(val)
      break
    default:
      // A, Z, H, B, and J tags are all kept as their raw string value so
      // nothing is silently dropped, even for tag types we don't interpret.
      tags[name] = detach(val)
  }
}

export interface GFANode {
  id: string
  length: number
  sequence: string
  tags: Record<string, string | number>
}

export interface GFALink {
  source: string
  target: string
  strand1?: string
  strand2?: string
  cigar: string
  tags: Record<string, string | number>
}

export interface GFAPath {
  name: string
  // Oriented node ids in path order ("12+", "13-"), for P-lines and W-lines
  // alike, each the SegmentIds string for its orientation.
  steps: string[]
  rest: string[]
  recordType: 'P' | 'W'
  walk?: GFAWalkMetadata
}

export interface GFAWalkMetadata {
  sampleName: string
  haplotypeIndex: string
  sequenceName: string
  sequenceStart: string
  sequenceEnd: string
  tags: string[]
}

// Which orientations of a segment links and paths use.
export const USES_FORWARD = 1
export const USES_REVERSE = 2

// A segment's name and two oriented ids ("12+", "12-"), made once and shared
// by every path step, link and node, so tens of millions of path steps are a
// few hundred thousand strings, and the orientations links and paths use (the
// USES_ bits).
export interface SegmentIds {
  name: string
  forward: string
  reverse: string
  uses: number
}

export interface GFAGraph {
  nodes: GFANode[]
  links: GFALink[]
  paths: GFAPath[]
  header: Record<string, string | number>[]
  id: string
  // By segment name, for every segment an S, L, E, P or W line names.
  segmentIds: NameMap<SegmentIds>
}

function segmentIdsOf(segments: NameMap<SegmentIds>, name: string): SegmentIds {
  let ids = segments.get(name)
  if (!ids) {
    const own = detach(name)
    ids = { name: own, forward: `${own}+`, reverse: `${own}-`, uses: 0 }
    segments.set(own, ids)
  }
  return ids
}

// The segment named by text from start to end, found without cutting its
// name out of the line when it is a number.
function segmentAt(
  segments: NameMap<SegmentIds>,
  text: string,
  start: number,
  end: number,
): SegmentIds {
  return segments.getIn(text, start, end) ?? segmentIdsOf(segments, text.slice(start, end))
}

// The oriented id of a link end: '-' is the reverse strand, anything else
// (including a missing strand) the forward one.
export function orientedSegmentId(
  segmentIds: NameMap<SegmentIds>,
  name: string,
  strand: string | undefined,
): string {
  const ids = segmentIds.get(name)!
  return strand === '-' ? ids.reverse : ids.forward
}

function useSegment(segments: NameMap<SegmentIds>, name: string, strand: string | undefined) {
  segmentIdsOf(segments, name).uses |= strand === '-' ? USES_REVERSE : USES_FORWARD
}

// An array grown by push has up to half as much room again as it holds; a
// copy has none (60 MB less for a graph with 49 million path steps).
const trimmed = (steps: string[]) => steps.slice()

// A W-line walk ("<12>13") as oriented node ids ("12-", "13+"), read as
// /([<>])([^<>]+)/g would.
function walkSteps(walk: string, segments: NameMap<SegmentIds>): string[] {
  const steps: string[] = []
  const forward = 62 // '>'
  const reverse = 60 // '<'
  for (let i = 0; i < walk.length; ) {
    const orientation = walk.charCodeAt(i)
    if (orientation !== forward && orientation !== reverse) {
      i++
      continue
    }
    let end = i + 1
    while (end < walk.length) {
      const c = walk.charCodeAt(end)
      if (c === forward || c === reverse) break
      end++
    }
    if (end > i + 1) {
      const ids = segmentAt(segments, walk, i + 1, end)
      if (orientation === forward) {
        ids.uses |= USES_FORWARD
        steps.push(ids.forward)
      } else {
        ids.uses |= USES_REVERSE
        steps.push(ids.reverse)
      }
    }
    i = end
  }
  return trimmed(steps)
}

// A P-line path ("12+,13-") as oriented node ids. A step without an
// orientation is kept as written; it names no node.
function pathSteps(path: string, segments: NameMap<SegmentIds>): string[] {
  const steps: string[] = []
  for (let start = 0; start < path.length; ) {
    let end = path.indexOf(',', start)
    if (end < 0) end = path.length
    if (end > start) {
      const orientation = path[end - 1]
      if (orientation === '+' || orientation === '-') {
        const ids = segmentAt(segments, path, start, end - 1)
        ids.uses |= orientation === '+' ? USES_FORWARD : USES_REVERSE
        steps.push(orientation === '+' ? ids.forward : ids.reverse)
      } else {
        steps.push(detach(path.slice(start, end)))
      }
    }
    start = end + 1
  }
  return trimmed(steps)
}

// Reads one line into graph. The parser collects the small subset of GFA
// records the demo currently needs: headers, segments, links/edges, and
// paths/walks.
function lineReader(graph: GFAGraph): (line: string) => void {
  const segments = graph.segmentIds
  const walkNameCounts = new Map<string, number>()

  return line => {
    if (line.startsWith('H')) {
      const headerLine = {} as Record<string, string | number>
      const [, ...rest] = line.split('\t')
      for (const tag of rest) {
        parseTag(tag, headerLine)
      }
      graph.header.push(headerLine)
    }
    if (line.startsWith('S')) {
      // Segment lines differ between GFA1 and GFA2, so we normalize both
      // formats into the same node structure here.
      const [, name, ...rest] = line.split('\t')
      let len = 0
      let seq = ''
      let tagfields
      let gfa1 = false
      if (+rest[0]) {
        len = +rest[0]
        seq = rest[1]
        tagfields = rest.slice(2)
      } else {
        gfa1 = true
        seq = rest[0]
        len = seq.length
        tagfields = rest.slice(1)
      }
      const tags = {} as Record<string, string | number>
      for (let i = 0; i < tagfields.length; i++) {
        parseTag(tagfields[i], tags)
      }
      if (gfa1 && tags.LN) {
        len = +tags.LN
      }
      graph.nodes.push({
        id: segmentIdsOf(segments, name).name,
        length: len,
        sequence: detach(seq),
        tags,
      })
    } else if (line.startsWith('E')) {
      // GFA2 edge lines store orientation directly in the endpoint strings.
      // eslint-disable-next-line unicorn/no-unreadable-array-destructuring
      const [, , source, target, , , , , cigar, ...rest] = line.split('\t')
      const source1 = source.slice(0, -1)
      const target1 = target.slice(0, -1)
      const strand1 = source.at(-1)
      const strand2 = target.at(-1)
      const tags = {} as Record<string, string | number>
      for (const element of rest) {
        parseTag(element, tags)
      }
      useSegment(segments, source1, strand1)
      useSegment(segments, target1, strand2)

      graph.links.push({
        source: source1,
        target: target1,
        strand1,
        strand2,
        cigar,
        tags,
      })
    } else if (line.startsWith('L')) {
      // GFA1 link lines keep source/target names and orientations separate.
      const [, source, strand1, target, strand2, cigar, ...rest] =
        line.split('\t')
      const tags = {} as Record<string, string | number>
      for (const element of rest) {
        parseTag(element, tags)
      }
      useSegment(segments, source, strand1)
      useSegment(segments, target, strand2)
      graph.links.push({ source, target, strand1, strand2, cigar, tags })
    } else if (line.startsWith('P')) {
      const [, name, path, ...rest] = line.split('\t')

      graph.paths.push({
        name: detach(name),
        steps: pathSteps(path ?? '', segments),
        rest,
        recordType: 'P',
      })
    } else if (line.startsWith('W')) {
      const [, ...fields] = line.split('\t')
      const walk = fields[5] ?? ''
      const [
        sampleName,
        haplotypeIndex,
        sequenceName,
        sequenceStart,
        sequenceEnd,
      ] = fields.slice(0, 5).map(detach)
      const rest = fields.slice(6).map(detach)

      // Use sample/haplotype/sequence for stable selection identity while
      // preserving every W metadata field separately for richer display.
      const baseName = [sampleName, haplotypeIndex, sequenceName]
        .filter(Boolean)
        .join('#')
      const priorOccurrences = walkNameCounts.get(baseName) ?? 0
      walkNameCounts.set(baseName, priorOccurrences + 1)
      const name =
        priorOccurrences === 0 ? baseName : `${baseName} [${priorOccurrences + 1}]`
      graph.paths.push({
        name,
        steps: walkSteps(walk, segments),
        rest,
        recordType: 'W',
        walk: {
          sampleName,
          haplotypeIndex,
          sequenceName,
          sequenceStart,
          sequenceEnd,
          tags: rest,
        },
      })
    }
  }
}

const emptyGraph = (): GFAGraph => ({
  nodes: [],
  links: [],
  paths: [],
  header: [],
  id: '',
  segmentIds: new NameMap(),
})

// Reads the lines of file from offset start until stopAt (a performance.now()
// time) has passed, and returns where it stopped. Lines are cut one at a time
// rather than all at once with split(/\r?\n/): V8 keeps the text a regular
// expression last split, so it would stay in memory after loading.
function readLines(
  file: string,
  start: number,
  readLine: (line: string) => void,
  stopAt = Infinity,
): number {
  while (start < file.length) {
    let end = file.indexOf('\n', start)
    if (end < 0) end = file.length
    // Without the \r of a CRLF file, so it isn't left on the last field
    // (e.g. the sequence of a segment with no tags, making it 1 bp too long).
    readLine(file.slice(start, file.charCodeAt(end - 1) === 13 ? end - 1 : end))
    start = end + 1
    if (performance.now() >= stopAt) break
  }
  return start
}

export function parseGFA(file: string): GFAGraph {
  const graph = emptyGraph()
  readLines(file, 0, lineReader(graph))
  return graph
}

// parseGFA, pausing about every pauseEveryMs to report how far it is (0 to
// 1) and wait for onProgress, so the page can show it. A large graph takes
// tens of seconds to read, which would otherwise freeze the page.
export async function parseGFAInSteps(
  file: string,
  onProgress: (fraction: number) => Promise<void>,
  pauseEveryMs = 150,
): Promise<GFAGraph> {
  const graph = emptyGraph()
  const readLine = lineReader(graph)
  for (let start = 0; start < file.length; ) {
    start = readLines(file, start, readLine, performance.now() + pauseEveryMs)
    await onProgress(start / file.length)
  }
  return graph
}
