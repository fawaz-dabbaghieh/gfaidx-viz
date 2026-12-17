# Ideas To Implement

## Anchored rGFA / Reference-Aware Layout

Goal: support a layout mode where reference-path nodes are fixed along a
coordinate-aware reference line, while non-reference graph nodes are arranged
around those anchors. This would make rGFA visualizations closer to a reference
genome view: the reference path stays interpretable as genomic coordinates, and
alternate/bubble nodes appear around the relevant reference interval.

### Current Layout Model

The frontend currently sends the WASM layout engine a simplified graph:

```ts
{
  nodes: [{ id, name, length, depth }],
  edges: [{ from, to, overlap }]
}
```

The WASM/C++ layout engine returns only geometry:

```ts
{
  nodePositions: {
    "node+": [{ x, y }, { x, y }]
  }
}
```

This output shape can probably stay the same. The main change would be adding
more layout metadata to the input graph so the C++ layout can distinguish fixed
reference nodes from free non-reference nodes.

### Proposed User-Facing Behavior

- For rGFA graphs, identify nodes that belong to the chosen reference path.
- Draw a horizontal reference coordinate ruler above or through the graph.
- Place reference nodes according to their reference coordinates.
- Keep those reference nodes fixed during layout.
- Lay out non-reference nodes around the fixed reference nodes.
- Preserve the existing path coloring/selection behavior.

Example conceptual layout:

```text
reference: 0 bp ---- 100 kb ---- 200 kb ---- 300 kb

           [refA]----[refB]----[refC]----[refD]
              \        /  \        /
               alt1---    alt2----
```

### Data Needed From rGFA

We probably need to parse and preserve:

- Which path or sample is the reference.
- Which nodes belong to that reference.
- Reference coordinate start/end for each reference node.
- Node orientation on the reference path.
- Possibly rank/order information if exact coordinates are unavailable.

The existing parser already keeps GFA tags in some places, but the frontend graph
model sent to WASM does not currently expose reference-coordinate metadata.

Potential frontend model extension:

```ts
interface GraphNode {
  id: string
  name: string
  length: number
  depth: number
  sequence?: string
  referenceAnchor?: {
    referenceName: string
    start: number
    end: number
    strand: '+' | '-'
    fixedX: number
    fixedY: number
  }
}
```

The exact fields should be decided after checking the rGFA tags we want to
support.

### WASM / C++ Changes

The C++ binding in `src/bindings.cpp` would need to read the extra anchor fields
from JavaScript and store them in the internal graph/node representation.

The layout code in `src/graphlayout.cpp` would need a new layout mode, for
example:

```ts
layoutMode: 'force' | 'linear' | 'anchored-reference'
```

For anchored layout, reference nodes should be initialized to their fixed
coordinates and kept fixed while non-reference nodes move. This likely requires
more than the current `linearLayout` option, because the current linear layout
only seeds initial positions; it does not guarantee that nodes stay pinned.

Possible implementation strategies:

- Seeded layout: start reference nodes at fixed coordinates, but allow OGDF to
  move them. This is easiest, but may not preserve the reference line.
- Pinned-node layout: modify or configure the layout process so reference nodes
  remain fixed and only non-reference nodes move. This is likely the proper
  approach.
- Custom reference-aware layout: place reference nodes directly by coordinate,
  then arrange nearby alternate nodes/bubbles above or below the reference using
  a simpler custom algorithm. This may produce more interpretable rGFA views than
  a generic force-directed layout.

### Incremental Plan

1. Add parser support for the rGFA reference-coordinate fields we care about.
2. Extend the frontend `GraphNode` model with optional reference anchor metadata.
3. Add UI controls for selecting a reference path/sample and enabling anchored
   layout mode.
4. Pass anchor metadata and layout mode into the WASM worker.
5. Extend `bindings.cpp` to parse fixed-node metadata.
6. Add an anchored/reference-aware layout path in `graphlayout.cpp`.
7. Return the same `nodePositions` object as today, so the renderer can remain
   mostly unchanged.
8. Add a frontend reference ruler using the same coordinate transform as the
   graph canvas.
9. Add test rGFA examples with known coordinates and expected visual behavior.

### Open Questions

- Which exact rGFA tags should define the reference coordinates?
- Should the reference line be drawn above the graph, through the graph, or as
  the graph backbone itself?
- Should alternate nodes be drawn above and below by haplotype/path, by graph
  topology, or by local bubble structure?
- How should very long reference intervals be scaled relative to normal Bandage
  node length scaling?
- Should multiple references be supported, or only one active reference at a
  time?

This should be treated as a new layout mode rather than a small rendering tweak.
The best first milestone is probably a simple pinned-reference prototype on a
small rGFA where reference node coordinates are known and easy to validate.

## Local / Desktop Version

Goal: a version of gfaidx-viz that runs on the user's own machine, against
their own indexed graphs and annotation files, with the same queries as the
hosted HPRC graphs. Installed as one conda package (gfaidx-viz depending on
gfaidx from bioconda) or a Docker image.

The frontend is already a static app that talks to a backend only through
the ticket API (see DEVELOPMENT.md: list graphs, region paths, region/node
query, ticket status, result); layout and the Structure view run in the
browser. So a local version is the built frontend plus a small local server
that runs the local gfaidx on local files.

### Pieces

1. **Local server** (small). `gfaidx-viz serve --graphs ~/graphs
   --annotations ~/annotations` serves the built frontend (same origin, so no
   backend URL to set) and implements the ticket API by running gfaidx.
   - `legacy_fastapi_backend/app/main.py` already runs `gfaidx` for region
     paths, region and subgraph queries; it needs the ticket-style endpoints
     the frontend now uses (or a simpler synchronous mode in the frontend).
   - Graphs are found by scanning the folder for indexed graphs (optionally a
     TSV registry like `legacy_fastapi_backend/graphs.tsv`).
   - The browser only picks from what the server lists; it never sends paths.
   - `run_dev.sh` still points at `backend.app.main`, which no longer exists.
2. **Annotations** (medium; the largest change).
   - Today genes are wired to two assemblies (`GeneAssembly = 'GRCh38' |
     'CHM13'` in `frontend/src/utils/builtInGenes.ts`), detected by name,
     loaded from `public/annotations/<assembly>/chrN.bed.gz` and
     `genes.tsv.gz`. That file format can stay.
   - A converter, e.g. `gfaidx-viz annotate genes.gff3 --reference <sample>`,
     writes that format, reusing `scripts/build_gene_annotations.py` (which
     reads GTF).
   - Frontend: annotation sets become a list from the server, matched to the
     graph's reference path by sample/contig name, instead of the two fixed
     ones. Gene search, the gene track and highlighting then work as now.
3. **Packaging** (small).
   - Conda: a noarch package bundling the built frontend, depending on
     `gfaidx` (bioconda), so one install gives both.
   - Docker: built from that, e.g. `docker run -v ~/graphs:/data -p
     8080:8080 gfaidx-viz`.

### Caveats

- Genes need a reference path with bp coordinates (W-lines or rGFA tags).
  PGGB-style graphs, whose extracted P-line subpaths have no coordinates, get
  no gene track, as now.
- GFF3 contig names often differ from the graph's (`NC_000001.11` or `1` vs
  `chr1`): the converter needs a rename option or map.
- GFF3 has many transcripts per gene: draw the MANE/canonical-tagged one when
  present, otherwise the longest.
- "From disk" means the folders given to the server (mounted into the
  container for Docker), not arbitrary paths typed in the browser.

### Open decisions

- Server: adapt the Python backend (conda-friendly, no Go), or run the
  MMseqs2-App Go backend locally (heavier config). Leaning Python.
- Annotation prep: a separate convert step ahead of time (big GFF3 files are
  slow to parse), or convert on server start.
- Order: server + conda first, then annotations, then Docker.
