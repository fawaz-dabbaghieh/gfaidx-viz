# Synteny blocks in gfaidx-viz's Structure view: method notes

These notes describe how gfaidx-viz's Structure (ribbon) view finds the blocks
it draws, as background for writing the method in a paper. They cover:

- what the view shows;
- what comes from halSynteny and what is gfaidx-viz's own;
- how halSynteny's chaining works, step by step, from its code;
- what the two settings do;
- two worked examples, run through the app's real code: a simple one (SNP,
  deletion, inversion, insertion), then repeats.

Every number in the examples is the output of the app's code: its anchor step
and the halSynteny WebAssembly module.

## 1. What the view shows

The view takes a region of a pangenome graph (GFA, haplotypes as walks or
paths). The top row is one reference path, e.g. CHM13. Each further row is a
group of haplotypes with the same structure relative to the reference.

Each row is made of blocks: stretches of the haplotype that follow the
reference collinearly.
- A block is coloured by its reference position.
- Inverted blocks are drawn below the row line.
- Ribbons link blocks in neighbouring rows that cover the same reference
  span.
- Haplotype sequence in no block is drawn as a grey line, to scale. It is
  either not on the reference, or matches it only in pieces too small or too
  far apart to chain into a block.
- A haplotype that comes as several walks (its path leaves the extracted
  region for longer than gfaidx's `--haplotype_gap`, 50 kb by default) has
  its walks laid end to end with "//" between them. The gap drawn is a fixed
  3 kb spacer, not sequence. Hovering over it gives the size of the missing
  stretch when both walks are on the same contig and have coordinates.

The blocks are computed in three steps:

1. **Anchors (gfaidx-viz):** gapless exact matches between each haplotype and
   the reference, read from the graph.
2. **Chaining (halSynteny, unchanged):** anchors are chained into synteny
   blocks.
3. **Structures, row order and ribbons (gfaidx-viz):** haplotypes with the
   same blocks are grouped into one row, rows are ordered, and blocks are
   paired between neighbouring rows.

## 2. Credit: what is taken from halSynteny

**Method (cite this):**

> Krasheninnikova K, Diekhans M, Armstrong J, Dievskii A, Paten B, O'Brien S.
> halSynteny: a fast, easy-to-use conserved synteny block construction method
> for multiple whole-genome alignments. *GigaScience* 9(6): giaa047 (2020).
> doi:10.1093/gigascience/giaa047

**The HAL toolkit, which halSynteny belongs to (also cite):**

> Hickey G, Paten B, Earl D, Zerbino D, Haussler D. HAL: a hierarchical format
> for storing and analyzing multiple genome alignments. *Bioinformatics*
> 29(10): 1341-1342 (2013). doi:10.1093/bioinformatics/btt128

**Code:**
- Source: github.com/ComparativeGenomicsToolkit/hal, folder `synteny/`, commit
  `227ff07`. MIT license.
- These files are copied byte for byte and compiled to WebAssembly with
  Emscripten, so the chaining runs in the browser:
  - `psl_merger.cpp`/`.h`: the chaining, `dag_merge`;
  - `psl_io.cpp`/`.h`: a chain to a PSL record, `construct_psl`;
  - `psl.h`.

**Parameters:** halSynteny's two parameters are used with its defaults, and
users can change both in the app:
- `minBlockSize` (shown as **Min. block**): 5,000 bp;
- `maxAnchorDistance` (shown as **Max. gap**): 5,000 bp.

**What halSynteny normally does:**
1. It reads a HAL whole-genome alignment, such as one made by Cactus.
2. `hal2psl` lifts a query genome onto a target genome with HAL's liftover.
3. The result is split into gapless alignment blocks.
4. `makeSyntenyBlocks` calls `dag_merge` on them and writes each chain as a
   PSL record.

**What gfaidx-viz changes:** only the input.
- A pangenome graph has no HAL file, but it already records which haplotype
  sequence matches the reference: the nodes both walk through.
- gfaidx-viz builds the gapless alignment blocks ("anchors") from the graph
  and passes them to the unchanged `dag_merge`/`construct_psl`.
- Each haplotype walk is a query sequence; the reference path is the target.
- `dag_merge` is called once per walk rather than once with all anchors.
  `dag_merge` already groups anchors by query name and chains each group on
  its own, so the output is identical (this was checked, see section 9). It
  also holds only one walk's anchors in memory at a time.

**Not used:** HAL's library and file format, `hal2psl`, halLiftover, and
halSynteny's command-line program.

## 3. Step 1: anchors from the graph (gfaidx-viz)

**What an anchor is:** for each haplotype walk, an anchor is a **maximal run of
nodes that the walk passes one after another, contiguously, exactly as the
reference walk passes them**.
- It is forward (strand `++`) when the walk and the reference pass the nodes
  in the same orientation.
- It is inverted (strand `+-`) when the walk passes them in reverse order and
  in the opposite orientation.
- Nodes are sequence, so an anchor is a gapless, exact match: haplotype bases
  `[q, q+n)` equal reference bases `[t, t+n)`.

**When an anchor ends:** wherever the walk leaves the reference's route.
- **A SNP:** the walk takes a different 1 bp node, so the next anchor starts
  1 bp later on both the haplotype and the reference.
- **An insertion:** the walk visits nodes the reference doesn't pass.
- **A deletion:** the walk skips reference nodes.
- **An inversion boundary.**
- **A jump** to another part of the reference.

**Nodes the reference passes more than once** (a repeat collapsed onto shared
nodes in the reference itself):
- Such a node ends the current run.
- It gives one single-node anchor **per reference pass**. So the walk's copy is
  offered to halSynteny as a match to every reference copy, and the chaining
  decides which ones to use (section 7).
- This was our choice.

**Nodes the reference never passes** give no anchor. They become the gaps
between anchors.

**Coordinates:**
- Haplotype coordinates are offsets along the walk.
- Reference coordinates are offsets along the reference walk.
- For inverted anchors, the reference start is written on the reference's
  reverse complement (`tSize - end`), as `hal2psl` writes `+-` blocks. In
  these coordinates an inverted stretch increases on both genomes, so it
  chains the same way a forward one does.

**Size:** the anchors are stored as typed arrays, 13 bytes each. A 700 kb region
with ~500 haplotypes has ~400,000 anchors.

## 4. Step 2: chaining (halSynteny's `dag_merge`, unchanged)

This is what the code in `psl_merger.cpp` does:

1. **Group and sort.**
   - Anchors are grouped by query sequence (for us, one haplotype walk).
   - Within a group they are sorted by haplotype start, then reference start.

2. **Which anchor can follow which.** Anchor B can come after anchor A only if
   all of these hold:
   - they are on the same strand and the same target sequence;
   - B starts at or after A's end on **both** the haplotype and the reference,
     so they are in the same order and don't overlap;
   - the gap between them is **< `maxAnchorDistance` on both** genomes.

   The successor lists are pruned. For each anchor, the code scans forward and
   takes the first valid successor. It keeps adding further valid successors,
   but stops at the first one that could also follow that first successor,
   since that one can be reached through it anyway.

3. **Heaviest chain.** A dynamic program runs over the sorted anchors.
   - A chain's weight is the sum of its anchors' lengths, i.e. its aligned
     bases.
   - **Gaps are not penalised**; each step only has to be under the maximum
     gap.
   - The chain is traced back from the heaviest anchor. On a tie, the later
     anchor in sort order wins.

4. **Keep or drop.**
   - The chain is kept as a synteny block if it spans **≥ `minBlockSize` on
     both** the haplotype and the reference (first anchor's start to last
     anchor's end).
   - **Either way, its anchors are marked used.** A chain that is too short is
     discarded, and its anchors are not offered to any other chain.

5. **Repeat.** The weights are recomputed over the unused anchors, and the next
   heaviest chain is taken. This continues until every anchor is used.

6. **Output** (`construct_psl`).
   - Each kept chain becomes one block: haplotype start and end, reference
     start and end, strand, matched bases (sum of anchor lengths) and number
     of anchors.
   - `+-` blocks are converted back to forward reference coordinates.

**Consequences:**
- **Small variants are absorbed.** SNPs and indels shorter than the maximum gap
  sit inside a block. Larger insertions, deletions, inversions and
  rearrangements start a new block.
- **Inversions get their own blocks.** Inverted anchors have the other strand,
  so they can never join a forward chain.
- **The method is greedy.** The largest chain is taken first. In repeats, a
  large chain can take anchors that would fit elsewhere, and short leftover
  pieces are dropped.
- **Each anchor is used once, but the same haplotype bases can be in several
  anchors** (one per reference copy, see section 3). So in repeats, a stretch
  of a haplotype can end up in more than one block.

## 5. The two settings

| Setting | Lower | Higher |
|---|---|---|
| **Min. block** (`minBlockSize`): the shortest block kept, on both genomes | Shorter features show up: small inversions, short copies, pieces of a rearrangement. There are more blocks, ribbons and structures. Very low values let short chains in repeats pair a haplotype with another copy on the reference. | A cleaner view of large changes. Anything shorter is dropped and drawn grey, so an inversion shorter than this doesn't show as one. |
| **Max. gap** (`maxAnchorDistance`): the largest gap between two chained anchors, on both genomes | Smaller insertions and deletions show as breaks, giving more, shorter blocks and more structures. | Larger indels are bridged, giving fewer, longer blocks. Changes shorter than this no longer show. |

**Rule of thumb:**
- Max. gap sets the size of change that **breaks** a block.
- Min. block sets the size of the smallest piece that is **drawn**.

Max. gap is also the tolerance for grouping haplotypes into structures (section
8).

## 6. Worked example 1: SNP, deletion, inversion, insertion

A toy graph with a reference (REF) and one haplotype (HAP):

```
REF:  A1 ─ s ─ A2 ─ B ─ C ─ D ─ E ─ F                 (77,000 bp)
HAP:  A1 ─ t ─ A2 ───── C ─ D(reversed) ─ E ─ I ─ F   (83,000 bp)
```

GFA walks: `REF >A1>s>A2>B>C>D>E>F` and `HAP >A1>t>A2>C<D>E>I>F`.

| Node | Size | In HAP |
|---|---|---|
| A1 | 10,000 bp | shared |
| A2 | 9,999 bp | shared |
| s / t | 1 bp | **SNP** (HAP takes t instead of s) |
| B | 2,000 bp | **deletion** (HAP skips it) |
| C | 20,000 bp | shared |
| D | 15,000 bp | **inversion** (HAP walks it reversed) |
| E, F | 10,000 bp each | shared |
| I | 8,000 bp | **insertion** (only in HAP) |

**Anchors** (step 1). This list is all that halSynteny sees; it never sees
the graph.

| Anchor | HAP | REF | Strand | Why it ends |
|---|---|---|---|---|
| a1 | 0–10,000 | 0–10,000 | forward | SNP: HAP goes to t |
| a2 | 10,001–20,000 | 10,001–20,000 | forward | HAP jumps to C, REF goes to B |
| a3 | 20,000–40,000 | 22,000–42,000 | forward | D is reversed |
| a4 | 40,000–55,000 | 42,000–57,000 | **inverted** | back to forward |
| a5 | 55,000–65,000 | 57,000–67,000 | forward | I isn't in REF |
| a6 | 73,000–83,000 | 67,000–77,000 | forward | end |

**Links** (step 2), at Max. gap = 5 kb:

| Link | Gap on HAP | Gap on REF | Allowed? |
|---|---|---|---|
| a1 → a2 | 1 bp | 1 bp | yes (the SNP) |
| a2 → a3 | 0 | 2,000 bp | yes (the 2 kb deletion is under 5 kb) |
| a3 → a5 | 15,000 bp | 15,000 bp | no (the inverted D lies between) |
| a5 → a6 | 8,000 bp | 0 | no (the 8 kb insertion) |
| a4 | – | – | inverted, so it can only link to other inverted anchors; there are none |

**Chains** (steps 3–5), at Min. block = 5 kb:
1. a1 → a2 → a3 weighs 39,999 bp, the heaviest. It spans HAP 0–40 kb and REF
   0–42 kb, so it is **block 1**.
2. Of the rest, a4 (15 kb) is the heaviest: **block 2, inverted**, HAP 40–55 ↔
   REF 42–57 kb.
3. a5 and a6 (10 kb each) become **blocks 3 and 4**.

**Result:**

```
REF  |======== 0–42 ========|== 42–57 ==|= 57–67 =|= 67–77 =|
HAP  |======== 0–40 ========|▒▒ 40–55 ▒▒|= 55–65 =|---|= 73–83 =|
                             inverted              8 kb insertion (grey)
```

The SNP and the 2 kb deletion sit inside block 1 and don't show. This is
intended: the view is about large structure.

**The same graph at other settings (real output):**

| Setting | Result |
|---|---|
| Max. gap 1 kb | The 2 kb deletion is no longer bridged, so block 1 splits: HAP 0–20 ↔ REF 0–20 and HAP 20–40 ↔ REF 22–42. The deletion shows. |
| Max. gap 10 kb | The 8 kb insertion is bridged: blocks 3 and 4 merge into HAP 55–83 ↔ REF 57–77. The insertion disappears. |
| Max. gap 20 kb | The forward chain jumps over the 15 kb inversion: one forward block HAP 0–83 ↔ REF 0–77. The inverted block is still there, drawn over it. |
| Min. block 12 kb | The two 10 kb blocks (E, F) are dropped and drawn grey, although they match. |

## 7. Worked example 2: repeats

Repeats reach the anchors in two ways, depending on how the graph stores them.

**(a) The haplotype passes the reference's nodes more than once.** A copy that
the haplotype has in excess was collapsed onto the reference's single copy.
- This is common in Minigraph-Cactus graphs.
- In the HPRC Release 2 Minigraph-Cactus graph of the AMY1/AMY2 region
  (chr1:103.25–103.95 Mb), the CHM13 walk passes each of its 20,398 nodes
  once. But 352 of the 501 other walks pass some node more than once.
- In the chr7 inversion region, none of the 463 walks do.

**(b) The reference passes nodes more than once** (its own copies collapsed
together). Each pass gives a separate anchor.
- This happens in PGGB graphs. In the PGGB graph of the same AMY region,
  CHM13 passes 4,762 nodes (67,950 bp) more than once.
- It also happens when a haplotype whose walk revisits nodes is chosen as the
  reference.

**(c) A copy that the graph didn't align to the reference at all** (stored on
non-reference nodes) gives no anchors. It is drawn grey: sequence not on the
reference.

In the examples below, R is an 8 kb repeat unit, and A, B and C are 10 kb
unique sequence. The settings are 5 kb / 5 kb unless stated.

### 7a. An extra copy in the haplotype (tandem duplication)

```
REF:  A ─ R ─ B          (28 kb)
DUP:  A ─ R ─ R ─ B      (36 kb)
```

**Anchors:** HAP 0–18 ↔ REF 0–18 (A+R), and HAP 18–36 ↔ REF 10–28 (R+B).

**Why they can't be chained:** the second starts at REF 10, before the first
ends at REF 18. They overlap on the reference.

**Result:** two blocks, 18 kb each, both covering R (REF 10–18).
- In the view, the row has two blocks over the same reference span.
- Ribbons fan out from the reference's R to both copies.
- So the copy number is visible.

**Caveat:** at Min. block 20 kb, **neither** block is kept, and the whole
haplotype is drawn grey, although it is the reference plus one copy. A
duplication splits a haplotype into pieces, and each piece must pass Min.
block on its own.

### 7b. The reference has two copies

```
REF:   A ─ R ─ B ─ R ─ C      (46 kb; R at REF 10–18 and 28–36)
ONE:   A ─ R ─ B ─ C          (38 kb; the second copy is missing)
AMB:   A ─ R ─ C              (28 kb; which copy is left is ambiguous)
SAME:  A ─ R ─ B ─ R ─ C      (46 kb; identical to REF)
```

Because REF passes R twice, every pass of R by a haplotype gives **two**
anchors, one per reference copy. ONE's anchors:

- A: HAP 0–10 ↔ REF 0–10
- R: HAP 10–18 ↔ REF 10–18 (copy 1)
- R: HAP 10–18 ↔ REF 28–36 (copy 2)
- B: HAP 18–28 ↔ REF 18–28
- C: HAP 28–38 ↔ REF 36–46

**Blocks:**

| Haplotype | 5 kb / 5 kb | Min. block 10 kb | Max. gap 10 kb |
|---|---|---|---|
| ONE | HAP 0–28 ↔ REF 0–28; HAP 28–38 ↔ REF 36–46; **HAP 10–18 ↔ REF 28–36** | the first two only | HAP 0–38 ↔ REF 0–46; **HAP 10–18 ↔ REF 28–36** |
| AMB | HAP 0–18 ↔ REF 0–18; HAP 10–28 ↔ REF 28–46 | same | same |
| SAME | HAP 0–46 ↔ REF 0–46; **HAP 10–18 ↔ REF 28–36; HAP 28–36 ↔ REF 10–18** | HAP 0–46 ↔ REF 0–46 only | same as 5 kb / 5 kb |

**ONE:**
- The main chain A → R(copy 1) → B is taken.
- C can't join it: the missing copy is an 8 kb gap on the reference, over the
  5 kb maximum, so C is its own block. The deletion shows as a break.
- The anchor "R ↔ copy 2" is not used by either chain. It forms its own 8 kb
  chain, which is kept. So the haplotype's single R is in **two** blocks.
- At Max. gap 10 kb, the missing copy is bridged like any small deletion and
  no longer shows.

**AMB:**
- A → R(copy 1) and R(copy 2) → C weigh the same (18 kb).
- Both are kept, and they overlap on the haplotype (HAP 10–18).
- The ambiguity is not resolved: both readings are drawn.

**SAME:** even a haplotype identical to the reference gets two extra
"cross-copy" blocks, each copy matched to the other reference copy.
- Their anchors are separate from the main chain's (different reference
  passes) and out of order with it.
- So they remain after the main chain is taken, and they are kept when the
  copy is ≥ Min. block.
- In graphs whose reference revisits nodes, extra off-diagonal blocks are
  expected for copies at least Min. block long.

### 7c. A real case from the AMY region (Minigraph-Cactus graph)

Hovering AMY2A reports that 386 of 463 haplotypes don't follow it at all. One
of them, HG00099#2, was inspected:
- It has an 8 kb stretch there.
- The graph aligned that stretch, in pieces, to other CHM13 copies
  (103.58–103.60 Mb and 103.65 Mb).
- The pieces are too fragmented to chain into a 5 kb block.

So in copy-number regions, "not on this block" means "not aligned to this
reference copy by the graph", not "absent".

### What this means for repeats, in short

- **Which copy a haplotype's copy is placed on is the graph's decision.**
  The aligner that built the graph (Cactus, PGGB) made it; the chaining only
  works with the anchors it is given.
- **Where several placements are possible, the outcome depends on the
  greedy order.** halSynteny takes the heaviest chain first, and each anchor is
  used once. Ties and leftovers can produce overlapping blocks (AMB, ONE)
  rather than one choice.
- **Min. block controls the repeat noise.** Values below the repeat unit
  length let short cross-copy or fragmentary chains through. Raising it
  removes them, but also drops short real pieces.
- **Max. gap decides whether a missing or extra copy shows.** A copy shorter
  than Max. gap is bridged like any small indel.

## 8. Step 3: structures, row order and ribbons (gfaidx-viz)

**Structures:** haplotypes with the same structure are drawn as one row.
- Two haplotypes share a structure when, walk by walk, they match in:
  - their blocks' order, orientation and reference span;
  - the length of their own sequence before, between and after the blocks
    (insertions, or copies not aligned to the reference).
- All positions are rounded to Max. gap.
- The reference's own haplotype is not grouped; it is the top row.
- A structure's representative is its haplotype with the most sequence on
  nodes shared with the reference.

**Row order:** the **Order** setting.
- **Similar structures together** (the default): starting from the reference,
  each next row is the remaining structure most like the row above. Similarity
  is the reference span the two rows' blocks share in the same order
  (an overlap-weighted longest common subsequence), divided by the larger of
  the two rows' total spans. Neighbouring rows then differ little and ribbons
  stay short.
- **Most shared with the reference first:** sorted by the representative's
  sequence on nodes shared with the reference.

**Ribbons:**
- Between neighbouring rows, blocks are paired in order along both rows by the
  same overlap-weighted longest common subsequence. So repeated copies pair
  one to one, not every copy with every copy.
- A block left unpaired (an extra copy) gets a ribbon to its largest overlap in
  the other row, so a duplication fans out.
- Overlaps under Min. block / 10 are ignored.

**Gene track:** genes are drawn on the reference row. Hovering a gene
highlights the part of every row's blocks that follows it, and reports how
many haplotypes follow it:
- fully: ≥ 90% of its span;
- partly;
- not at all: < 10%.

## 9. Checks done

- **Unchanged code:** the five halSynteny source files are byte-identical to
  the HAL repository's.
- **Per-walk calls:** calling `dag_merge` once per walk gives byte-identical
  output to calling it once with every anchor, natively, on two regions of the
  HPRC Release 2 Minigraph-Cactus graph:
  - the chr7:54.38 Mb inversion region, 193,513 anchors;
  - the AMY1/AMY2 region, 410,901 anchors.

  Peak memory is 5–10 MB instead of 180–330 MB.
- **WebAssembly build:** it gives exactly the same blocks as the native build
  on both regions (956 and 2,201 blocks), in 0.12 s and 0.58 s in Chrome,
  with 17 MB of WebAssembly memory.
- **The app's whole path** (GFA parser, haplotype index, anchors, WebAssembly
  module) gives exactly the same blocks as an independent Python anchor
  implementation with the native build, on all 13 test regions in
  `validation/`.
- **Published genotypes:** on the test regions in `validation/`, the blocks
  agree with published structural-variant genotypes exactly as the earlier
  prototype block finder's did. This was checked with the native build, at
  halSynteny's defaults and at 2 kb Min. block / 1 kb Max. gap.
  - Detailed numbers are in `validation/README.md`.
  - That README still describes the prototype. Switching it to halSynteny is
    an open task, so treat its numbers as to be updated.

**Not done:** a comparison with halSynteny run on the HPRC HAL alignment
itself.

## 10. Points for the Methods section

- **The chaining is halSynteny's** (Krasheninnikova et al. 2020), unmodified,
  compiled to WebAssembly. Cite it and HAL.
- **The novelty is the input and the display:**
  - anchors are read directly from the graph's walks, so no separate alignment
    step is needed for graphs whose walks already are an alignment
    (Minigraph-Cactus);
  - haplotypes with identical block structure are grouped into rows;
  - rows are ordered by similarity and linked by ribbons.
- **Parameters:** halSynteny's defaults, Min. block 5 kb and Max. gap 5 kb, both
  user-adjustable. Changes shorter than Max. gap are bridged, and blocks
  shorter than Min. block are not drawn.
- **Limitations to state:**
  - In repeats, which copy a haplotype's copy is assigned to is decided by
    the graph, and between equal options by halSynteny's greedy order.
  - Overlapping and cross-copy blocks can occur.
  - Short real pieces can be dropped by Min. block.
- **Not available yet:** PAF-based anchors for PGGB graphs (minimap2
  alignments cut into gapless anchors and chained by the same code). This is
  planned, not implemented.
