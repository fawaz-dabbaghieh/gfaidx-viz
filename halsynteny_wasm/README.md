# halSynteny (WASM)

The synteny blocks in gfaidx-viz's ribbon view are computed with
**halSynteny**, a published method by Krasheninnikova et al. (2020) that is
part of the HAL comparative genomics toolkit. The chaining algorithm and its
code are theirs, not ours: this folder compiles their source code, unchanged,
to WebAssembly so the app can run it in the browser. What gfaidx-viz adds is
the input: alignment blocks taken from a pangenome graph instead of from a
HAL alignment file.

## Credit

**Method:**

> Krasheninnikova K, Diekhans M, Armstrong J, Dievskii A, Paten B, O'Brien S.
> halSynteny: a fast, easy-to-use conserved synteny block construction method
> for multiple whole-genome alignments. *GigaScience* 9(6): giaa047 (2020).
> [doi:10.1093/gigascience/giaa047](https://doi.org/10.1093/gigascience/giaa047)
> ([PMC7254927](https://pmc.ncbi.nlm.nih.gov/articles/PMC7254927/))

**Code:** the HAL repository,
[github.com/ComparativeGenomicsToolkit/hal](https://github.com/ComparativeGenomicsToolkit/hal),
folder [`synteny/`](https://github.com/ComparativeGenomicsToolkit/hal/tree/master/synteny),
at commit `227ff07` (30 October 2026). MIT license, Copyright (C) 2012 Glenn
Hickey and 2012-2019 UCSC Computational Genomics Lab; the license is in
[`hal/LICENSE.txt`](hal/LICENSE.txt).

**HAL**, the toolkit halSynteny belongs to:

> Hickey G, Paten B, Earl D, Zerbino D, Haussler D. HAL: a hierarchical format
> for storing and analyzing multiple genome alignments. *Bioinformatics*
> 29(10): 1341-1342 (2013).
> [doi:10.1093/bioinformatics/btt128](https://doi.org/10.1093/bioinformatics/btt128)

Work that uses the ribbon view's synteny blocks should cite the halSynteny
paper (and HAL).

## What is taken from halSynteny

These files are copied byte for byte from the HAL repository and are not
modified:

| File | From | What it does |
|---|---|---|
| `hal/psl_merger.cpp`, `hal/psl_merger.h` | `synteny/impl/`, `synteny/inc/` | The chaining: alignment blocks that are in order on both genomes, on the same strand and less than `maxAnchorDistance` apart on both become linked; the heaviest chain (most aligned bases) is taken, its blocks removed, and this is repeated; a chain spanning at least `minBlockSize` on both genomes is a synteny block (`dag_merge`) |
| `hal/psl_io.cpp`, `hal/psl_io.h` | same | Turns a chain into a PSL record (`construct_psl`): its start and end on both genomes (on the target's forward strand), strand and matched bases |
| `hal/psl.h` | `synteny/inc/` | The block and record types |
| `hal/LICENSE.txt` | repository root | HAL's MIT license |

halSynteny's parameters and their defaults (`minBlockSize` and
`maxAnchorDistance`, both 5,000 bp) are used as they are.

## What gfaidx-viz adds, and how halSynteny is repurposed

halSynteny compares two genomes in a HAL alignment: its `hal2psl.cpp` lifts
the query genome over to the target with HAL's liftover and splits the result
into gapless alignment blocks, which `dag_merge` then chains. A pangenome
graph has no HAL file, but it already says which haplotype sequence matches
the reference: the nodes both walk through. So gfaidx-viz:

- **Makes the alignment blocks from the graph** (in the frontend, not in this
  folder). An anchor is a maximal run of nodes that a haplotype walk and the
  reference walk pass one after the other, in the same relative orientation:
  a gapless match between the two, the same kind of block halSynteny gets
  from HAL. Each haplotype walk is a query sequence and the reference path is
  the target. Anchors walked in the opposite orientation are given strand
  `+-`, with target coordinates on the reverse complement, as `hal2psl.cpp`
  writes them.
- **`hal/hal.h`** (ours): a stand-in for HAL's `hal.h`, which `psl.h`
  includes. The chaining code needs only one type from it, `hal_size_t`.
- **`bindings.cpp`** (ours): the WebAssembly interface. It does what
  halSynteny's `makeSyntenyBlocks` does (`dag_merge`, then `construct_psl`
  for each chain), but once per haplotype walk rather than once with every
  anchor. `dag_merge` chains each query sequence on its own anyway (it groups
  blocks by query name first), so the blocks are the same, and only one
  walk's anchors are held in memory at a time.

Not used: HAL's library and file format, `hal2psl.cpp` and halLiftover, and
halSynteny's command-line program.

## Checks

- The five source files are byte-identical to the HAL repository's.
- Calling `dag_merge` once per walk gives byte-identical output to calling it
  once with every anchor (natively, on the 193,513 anchors of the chr7:54.38
  Mb inversion region and the 410,901 of the AMY1/AMY2 region of the HPRC
  Release 2 Minigraph-Cactus graph), with peak memory 5-10 MB instead of
  180-330 MB.
- This WebAssembly build gives exactly the same blocks as the native build on
  both regions (956 and 2,201 blocks), in 0.12 s and 0.58 s in Chrome, using
  17 MB of WebAssembly memory.
- The app's whole path (its GFA parser, haplotype index, anchors in
  `frontend/src/utils/syntenyBlocks.ts` and this module) gives exactly the
  same blocks as the Python anchors with the native build, on all 13 test
  regions in `validation/`.
- On the test regions in `validation/`, these blocks agree with the
  published structural variant genotypes exactly as the prototype block
  finder's did (checked with the native build, at halSynteny's defaults and
  at a 2 kb minimum block / 1 kb maximum gap).

## Interface

`syntenyBlocks(walkOffsets, qStarts, tStarts, sizes, strands, qSizes, tSize,
minBlockSize, maxAnchorDistance)`, all arrays typed:

- Anchors grouped by walk: walk `w`'s are `[walkOffsets[w], walkOffsets[w + 1])`.
- Each anchor's `qStart`, `tStart`, `size`, and `strand` (0 for `++`, 1 for
  `+-`, whose `tStart` is on the target's reverse complement).
- `qSizes`: each walk's length; `tSize`: the target's length.

It returns one entry per synteny block, as parallel typed arrays: `walk`,
`qStart`, `qEnd`, `tStart`, `tEnd` (on the target's forward strand),
`strand`, `matched` (aligned bases) and `anchors` (blocks in the chain).
`heapBytes()` gives the module's WebAssembly memory. The worker
`js/halsynteny.worker.js` runs it off the main thread; the module also loads
in Node, which the unit tests (`syntenyBlocks.test.ts`) use.

## Build

```bash
conda activate graphviz-wasm
./halsynteny_wasm/build.sh
```

Writes `js/halsynteny.js` and `js/halsynteny.wasm` next to the worker; the
frontend copies them into `public/js/` (`npm run copy-wasm`, run before `dev`
and `build`).
