# Feature Tracker

Haplotype and bubble features, from the implementation brief plus our notes.
Tick each item once it is done and verified.

## BubbleGun2 (bubbles and nesting)

- [x] Native baseline: time `bubblegun_cpp bchains` on the LPA region and
      check 9,203 simple / 637 super / 486 insertion (all match; detection
      9 ms, whole run incl. reading the 78 MB GFA 60 ms)
- [x] bubblegun2 as a library: `find_bubbles()` returning every bubble with
      its type, ends, inside nodes and parent (no chaining needed)
- [x] `PackedGraph::from_edges()`: build the graph from memory instead of a
      GFA file
- [x] CMake: `bubblegun` library target, CLI optional, zlib optional
- [x] Refactor finds exactly the same bubbles as the baseline (identical
      JSON on LPA and three PGGB subgraphs)
- [x] bubblegun2 added to gfaidx-viz as a git submodule
      (`bubbles_wasm/bubblegun2`)
- [x] WASM build script and worker in gfaidx-viz; time it in the browser
      (LPA: 23-34 ms in WASM, 36-78 ms in total, 192 KB .wasm)
- [x] Bubbles found automatically for every loaded graph (no button), with
      counts and time taken next to the node/edge counts
- [x] Click a node: its nesting stack (innermost first) in the info panel,
      with type, ends, node count and bp per bubble
- [x] Highlight a selected bubble in the current layout; clicking empty
      canvas clears it
- [x] Highlight the two ends (green) apart from the inside nodes (purple)
- [x] Bubble statistics in the Statistics dialog: counts per type, % of
      nodes and sequence in bubbles, max nestedness, detection time
- [x] Bubbles tab: every bubble, biggest first (nodes inside), sortable,
      filter by type; clicking a row highlights and zooms to it
- [x] Download bubbles as TSV and JSON (flat list with parent and
      outermost ids)
- [x] Bubbles tab: Parent and Outermost columns; clicking either ID goes to
      that bubble's row and highlights it
- [ ] "Show only this bubble" as its own small graph with a back button
- [x] Traversals through a bubble: grouped by exact route, the
      reference's marked, length vs the reference, a length histogram for
      10+ traversals, the route highlighted in red, TSV download (see F7)

## Haplotype features

- [x] Task 0: `WalkIndex` (haplotypes, compact node indices, reference
      offsets, haplotypes/visits per node); Σ node length = end − start per
      walk is checked. `utils/walkIndex.ts`, tested with Vitest (LPA: all
      brief values match, built in 164 ms)
- [x] Reference walk selector in the UI (Haplotypes tab): default from
      `pickReferencePath` (queried / linear-layout path, else CHM13, else
      GRCh38); PGGB P-lines grouped by `sample#hap` from the name
- [x] "Haplotype Sharing" color scheme: heat map from red (one haplotype)
      to blue (all), legend in the Display tab
- [x] Node info panel: "Haplotypes: X of N (passes)"
- [x] F1: click a gene (in the gene track, or the gene line of a node's
      info panel): the panel shows it, with its reference nodes found in
      any layout, and the whole gene is outlined in the graph
- [x] F1: pick exons and introns: tick boxes in the gene panel (5′ first,
      with lengths; parts outside the graph greyed), "All exons", "All
      introns", "Clear", "Zoom to highlighted". The outline covers exactly
      the ticked bases, also inside long nodes, in any color scheme
- [x] F1: colour a gene's reference nodes in any layout: the "Genes" color
      scheme, position along the gene as a rainbow from 5′ (blue) to 3′
      (red), introns faded, grey outside genes or off the reference. Nodes
      are colored along their length (a gradient per piece of their line),
      so long nodes show their own stretch of the gene and a node crossing
      an exon/intron boundary or a gene end changes color there. Placed
      through the reference walk (rGFA: the SO tags), so it works in
      force-directed layouts; built-in genes now load in any layout.
      `utils/geneNodes.ts`, tested with Vitest. To decide after trying it:
      whether the faded introns are clear enough
- [x] F1: hover a node (and the node info panel): where it sits in its
      gene and in each exon or intron it overlaps, counted from the gene's
      5′ end, e.g. "AMY1C (−) · gene bases 2,444–3,467 of 8,794" then
      "intron 4 of 10: bases 212–448 of 448", "exon 5 of 11: bases 1–231 of
      231", ...; any part of the node outside the gene is noted
- [x] F1: say when a gene is cut off by the graph's edge: the Genes legend
      lists them ("PLG: 23%, 3′ end outside"), the hover and the gene panel
      say which of its bases are in the graph
- [x] Genes color scheme in dark mode: introns are now washed out toward
      grey at the same brightness instead of faded toward the dark canvas
      (which made them brown). To judge after trying it
- [ ] F2 (later): per-haplotype coverage table for the selected gene
      (nodes, bp, fraction, max multiplicity, total visits) +
      `haplotype_gap` banner. To think about first: gene information for
      every haplotype, not only the reference
- [x] F3: reference-sharing table with orderings (shared sequence, total
      sequence, % of the haplotype on the reference, % of the reference
      covered, sample name) in the Haplotypes tab, with TSV download and a
      warning for split haplotypes. Still missing: a user-supplied metadata
      column (e.g. population) to sort by
- [ ] F4: ribbon (synteny) view: reference on top, one row per structure
      (or haplotype), blocks colored by reference position, inverted blocks
      below the line, ribbons between neighbouring rows. Prototype and
      validation against published genotypes in `validation/` (see its
      README). Decided:
  - Blocks from halSynteny's own chaining code (HAL repo, MIT;
    Krasheninnikova et al. 2020), compiled to WASM unchanged, called once
    per walk (same blocks as all at once, ~10 MB instead of ~330 MB on AMY).
    Anchors: runs of nodes a haplotype walks consecutively with the
    reference. Checked natively: same validation results as the prototype,
    same AMY1 copy counts (427/462 vs sequence, 81/90 vs published),
    inversion blocks within 1 kb. Defaults 5 kb / 5 kb (halSynteny's)
  - Drawn natively on canvas (clustermap.js only for the ribbon shape,
    credited); SVG export through `svgcanvas` with the same drawing code
  - "Graph | Structure" switch; rows per structure with counts, expandable;
    orderings "similar structures together" and "shared with reference"
  - Paper: main figure AMY1 copy number + chr7:54.38 Mb inversion (CHM13
    chr7:54,330,000-54,540,000); the other examples in the supplementary
- [x] F4 step 1: `halsynteny_wasm/` (HAL files unchanged + license, hal.h
      stand-in, per-walk binding), `js/halsynteny.worker.js`, typed arrays
      in/out. Same blocks as the native build on the inversion (956) and AMY
      (2,201) anchors; in Chrome 0.12 s / 0.58 s (cold), 17 MB of WASM memory
- [x] F4 step 2: `utils/syntenyBlocks.ts` (anchors from the WalkIndex,
      blocks, structures, orderings, ribbon pairing) and `utils/halSynteny.ts`
      (worker). Vitest with the real WASM: planted SNP, deletion, insertion,
      inversion, duplication, a node the reference passes twice. All 13
      validation regions give the same blocks as the Python/native path.
      AMY (411,000 anchors, 5.3 MB): anchors 136 ms, + halSynteny 494 ms,
      structures/order/ribbons < 3 ms
- [x] F4 step 3: Structure view (`components/SyntenyView.tsx`,
      `utils/syntenyLayout.ts`, `utils/syntenyDraw.ts`): Graph | Structure
      switch; fixed header with axis, gene track (exons, introns, UTRs,
      strand, names, up to 3 lanes) and the reference row; structure rows
      with counts, click to list a structure's haplotypes; blocks colored by
      reference position on the app's color scale, inverted ones below the
      line and hatched; ribbons between neighbouring rows; only rows in view
      are drawn; Ctrl/⌘+scroll zoom, drag pan, double-click fit; hover for
      blocks and genes; order and halSynteny settings; status line; dark
      mode; rGFA / no-haplotype message. Structures now also compare each
      haplotype's own sequence before/between/after its blocks (so extra
      unaligned copies split structures)
- [x] F4 step 3b: hover highlighting: a gene highlights the part of every
      row's blocks that follows it (tooltip: haplotypes following it fully /
      partly / not at all); a block highlights the reference span it follows
      on the reference and the other rows, with a band over the gene track
      (tooltip lists the genes it overlaps). In repeats (AMY) "not at all"
      can mean the graph aligned that copy to another reference copy, not
      that it is absent
- [ ] F4 step 4: SVG/PNG export
- [ ] F4 step 5: `validation/` switched to halSynteny (method, numbers from
      the app's code)
- [ ] F4 phase 2: genes on the reference row and projected onto haplotype
      rows; clicking a row/block highlights it in the graph view
- [ ] F4 phase 3: PAF upload for PGGB graphs (reference FASTA download, the
      recommended `minimap2 -x asm20 -c --eqx --secondary=no` command, rows
      matched by PanSN names); PAF alignments cut into gapless anchors from
      the CIGAR and chained by the same halSynteny code
- [ ] F4 phase 4: link non-reference sequence shared between neighbouring
      rows (e.g. the AMY1 copy stored partly off CHM13 in 35 haplotypes)
- [ ] Graph view: show a highlighted haplotype's direction better (e.g.
      nodes walked in reverse in another shade), so inversions stand out
- [x] F6: click a node: its nesting stack in the info panel, one box per
      bubble, innermost on top, each with an arrow down to the bubble it is
      nested in, the last marked "top level"
- [x] F7: traversals through a site, both ends in either order, read
      between the site's own ends (so nested sites are included); list for
      small sites, length distribution for large. LPA KIV-2 site: 464/464
      haplotypes, 457 traversals (451 singletons), 5-172,073 bp, r = 0.9928
      with seqLen. `utils/traversals.ts`, tested with Vitest
- [ ] F7 follow-up (maybe): "structural" traversals: ignore nested bubbles
      below a size threshold (e.g. 50 bp), so haplotypes differing only by
      SNPs inside a superbubble share a traversal (KIV-2: 457 exact
      traversals would collapse to a few copy structures). Optional, off by
      default. FASTA stays exact: one record per exact traversal, spelled
      along the haplotype's path with every SNP, plus a `group=` field in the
      header
- [x] Exports: every table download (bubbles TSV/JSON, traversals TSV,
      haplotypes TSV) starts with where the graph came from: the gfaidx
      graph, region or start node, method (all haplotypes + haplotype gap,
      or BFS + max nodes), "with coordinates", or the uploaded file / URL,
      plus the download date; TSVs as '#' lines under the title (which
      names the reference), the JSON as an "about" field. FASTA has no
      comment lines, so its records carry only their own names

## FASTA downloads

Spelled from the node sequences on the fly ('-' nodes reverse-complemented).
Segments without a sequence ('*') can't be spelled, so say so instead.

- [x] Bubbles tab, picked bubble: "Download FASTA" next to the traversals'
      TSV, one record per traversal, the sequence between the two ends:
      `>bubble7495_T3 bp=99847 reference=no haplotype_count=2
      haplotypes=HG00438#1,HG00621#2` (every haplotype listed, after the
      short ID, so tools that cut names at the first space keep the ID)
- [x] Haplotypes tab: "Download FASTA" next to "Download TSV", one record
      per walk, named by its path with coordinates when known, e.g.
      `>CHM13#0#chr1:103642745-103751970 haplotype=CHM13#0 bp=109225`
      (AMY1C: 519 records, 56 MB, 0.6 s)
- [x] Downloads where they belong: the whole graph from the top, haplotype
      TSV + FASTA in the Haplotypes tab, the bubble list TSV + JSON in the
      Bubbles tab, a picked bubble's traversal TSV + FASTA under it

## rGFA (minigraph) graphs

No haplotype paths, only the reference rebuilt from the rank-0 segments'
SN/SO tags, and each segment's rank (SR) and the assembly that first added
it (SN).

- [x] "rGFA Rank" color scheme: reference (rank 0) blue, other ranks on a
      ramp by the order their assemblies were added (amber to magenta;
      pale yellow to red in dark mode), with a legend
- [x] A clear message instead of "T1 (reference) 100%" and other
      one-haplotype results: bubble traversals, the Haplotypes tab, the
      Haplotype Sharing legend; the node panel drops "Haplotypes: 1 of 1"
- [x] An "All Haplotypes" region query on an rGFA returns only the rank-0
      (reference) segments, since there are no haplotype paths to follow.
      Tracks from segment tags (region-paths `source: "S"`) are now always
      queried with BFS: All Haplotypes is disabled there, with a note

## Small fixes

- [x] `gfaParser.ts`: strip `\r` so CRLF files don't add 1 bp to tagless
      segments
- [x] Rename the "Copy #" / copy-number track to traversal multiplicity
      (button "Multiplicity"; internal names still say copyNumber)
- [x] Default haplotype gap 10kb -> 50kb (AMY1C: 15 of 464 haplotypes split
      instead of 39; 30kb gives the same there) and auto layout up to 12,000
      nodes instead of 10,000, so the AMY1C example (10,638 nodes) is laid
      out straight away
- [x] Split-haplotype warning (Haplotypes tab) says why, per cause: the
      query's haplotype gap (a larger one helps), walks on several contigs
      (broken assembly), or only stretches shorter than the gap missing
      (the graph itself stores separate walks, e.g. a clipped
      Minigraph-Cactus graph; a larger gap won't help). AMY1C at 50kb: 4 on
      several contigs, 11 from the graph, so even 1mb leaves them split.
      Each split haplotype's walk count shows its contigs and largest
      missing stretch on hover
- [ ] "No gap" all-haplotypes queries: gfaidx keeps whole haplotypes
      without --haplotype_gap, but the backend (MMseqs2-App gfaidxjob.go)
      fills in 10kb and caps at 1mb; would need e.g. haplotype_gap "none"
- [ ] Add the unclipped (full) HPRC v2.1 Minigraph-Cactus graph to the
      backend's graph list, if it is already indexed (Fawaz to check)
- [x] Genes shown on load: once per graph and gene set, the Genes color
      scheme is picked when a gene lies on the reference; a scheme chosen
      afterwards sticks
- [x] Uploaded PGGB graphs: P-lines named "sample#hap#contig:start-end"
      (or "sample#contig:start-end") get coordinates when the range is as
      long as the path, so genes (and the linear-layout ruler) work on
      them; other uploaded P-lines get none, and the Genes legend says why
- [x] On-screen caveats: only sequence on the reference is annotated (in
      the Genes legend); node sharing is not sequence identity (in the
      Haplotypes tab)
- [x] Loading: a "Processing graph" status with a timer (graph area, and
      the query box after "Downloading"), drawn before parsing starts;
      before, nothing showed while the page was blocked
- [x] Loading speed: path steps looked up by number in the display graph
      (2.6 s -> 0.75 s on the 85 MB AMY graph), walks parsed without
      regex/temporary strings (2.5 s -> 1.4 s), the display graph built once
      per graph (not again on Redraw, statistics, or a stale canvas). Blocks
      of the page per load: longest 1.3-3.0 s -> 0.3-0.7 s
- [x] Memory: the previous graph is dropped before parsing the next; the
      gene-coloring and bubble references no longer keep old graphs alive;
      a running layout is cancelled on a new load; both workers restart so
      their WebAssembly memory doesn't stay at the largest graph's size.
      Dev mode: React's per-render performance.measure entries (with prop
      diffs of the whole graph, ~300 MB per load) are cleared as they're
      made - they were the multi-GB growth
- [x] One color scale for position along a gene or the reference (Genes
      color scheme, Structure view), in the Display tab, remembered per
      browser: viridis (default), batlow, cividis, or the earlier rainbow
      (marked not color-blind safe). Stops sampled from the published maps
      (matplotlib 3.9.2, cmcrameri); the end closest to the canvas color is
      trimmed in each mode (`utils/colorScales.ts`)
