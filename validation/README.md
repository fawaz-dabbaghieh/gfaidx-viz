# Validation of the ribbon (synteny) view

The ribbon view draws every haplotype of a region as blocks relative to the
reference: stretches that follow the reference in the same orientation, inverted
stretches, reference stretches a haplotype lacks (deletions), sequence it adds
(insertions) and stretches it repeats (copies). This folder checks that those
blocks show the structural variants published for HPRC samples, sample by
sample, so that what users see agrees with the literature.

The same regions also serve as worked examples for the app and the paper.

## What is checked

For each region in `regions.tsv`, the subgraph of the HPRC Release 2
Minigraph-Cactus graph (CHM13 reference, all haplotypes, 50 kb haplotype gap,
with coordinates) is split into blocks per haplotype (`blocklib.py`):

- Every node a haplotype shares with the CHM13 path is an anchor.
- Consecutive anchors join one block while the haplotype and the reference
  both advance by at most 1 kb between them, in the same orientation. SNPs and
  indels under 1 kb therefore stay inside a block; larger changes start a new
  one.
- Blocks under 2 kb are dropped, and neighbours that line up again across a
  dropped block are merged.

`validate.py` then calls each haplotype at the published event:

| Event | Carrier | Not a carrier |
|---|---|---|
| Deletion | blocks cover < 20% of the event | blocks cover > 80% |
| Inversion | inverted blocks cover ≥ 25% of the event | otherwise (blocks must cover ≥ 50%) |
| Insertion | extra sequence at the insertion point, in units of the insertion's length (0, 1 or 2 copies) | |

For deletions and inversions the haplotype must also reach both sides of the
event. Otherwise, or between the thresholds, the call is "unclear".

The inversion threshold is a quarter rather than a half because inversions are
often flanked by inverted repeats. Published breakpoints include those repeats,
but the graph aligns them in the forward orientation, so only the core is
inverted. For example, the chr5:65.29 Mb inversion is 15.9 kb as published,
and its inverted core in the graph is 6.3 kb.

**Samples are compared by carrier count.** A sample's two calls are summed and
compared with the published genotype, also summed. Published haplotype labels
(h1|h2) don't correspond to the graph's #1/#2, and can even swap between
chromosomes of the same sample. Where a region has a known GRCh38 state, the
GRCh38 path is checked too.

## Regions

Coordinates are T2T-CHM13v2.0. "Independent" means sources based on the
samples' own assemblies or Strand-seq, not on a pangenome graph; "panel" is the
HGSVC3+HPRC Minigraph-Cactus genotyping panel, which is graph-derived.

| Name | Event (CHM13) | Region queried | Sources | Status |
|---|---|---|---|---|
| RHD | 70 kb deletion, chr1:25,101,748-25,172,094 | chr1:25,050,000-25,280,000 (includes all of RHCE, see below) | HGSVC3, panel | example |
| GSTM1 | 18.4 kb insertion at chr1:109,711,824 (CHM13 lacks GSTM1; GRCh38 has it); 2 copies in NA19240 | chr1:109,650,000-109,760,000 | HGSVC3, GIAB HG002 (GSTM1); panel (GSTM1_panel) | example |
| GSTT1 | 54 kb deletion, chr22:24,408,233-24,462,473 (GRCh38 no-alt lacks GSTT1) | chr22:24,330,000-24,510,000 | HGSVC3, GIAB, panel | example |
| GSTT2B | 37 kb insertion at chr22:24,376,525 (CHM13 lacks GSTT2B) | same as GSTT1 | HGSVC3, GIAB, panel | example |
| LCE3BC | 32 kb deletion, chr1:151,719,617-151,751,814 | chr1:151,680,000-151,790,000 | HGSVC3, GIAB, panel | example |
| APOBEC3B | 30 kb deletion, chr22:39,430,862-39,460,836 | chr22:39,400,000-39,500,000 | HGSVC3, panel | example |
| INV7_54 | 101 kb inversion, chr7:54,382,116-54,483,385 | chr7:54,330,000-54,540,000 | Porubsky 2023, HGSVC3 | example |
| INV5_65 | 16 kb inversion, chr5:65,286,160-65,302,014 (GRCh38 carries it) | chr5:65,240,000-65,350,000 | Porubsky 2023, HGSVC3 | example |
| AMY | AMY1/AMY2 copy number; CHM13 has 7 AMY1 copies, GRCh38 3 | chr1:103,250,000-103,950,000 | Bolognini 2024 | pending |
| MAPT | 17q21.31 H1/H2 inversion, 676 kb core | chr17:46,400,000-47,250,000 | Porubsky 2023, HGSVC3 | left out (unclear from the graph; agrees with minimap2) |
| INV7_72 | 13 kb inversion, chr7:72,179,617-72,192,427 | chr7:72,140,000-72,230,000 | Porubsky 2023, HGSVC3 | left out |
| INV12_17 | 81 kb stretch misoriented in GRCh38, chr12:17,650,560-17,731,775 | chr12:17,600,000-17,780,000 | Porubsky 2023 (Table S4) | left out |
| C4 | 32.7 kb RCCX module deletion, chr6:31,857,547-31,890,285 | chr6:31,800,000-31,930,000 | HGSVC3, panel | left out |

Left out of the examples, because the graph stores the event in a way that
doesn't show the published variant as such:

- **INV7_72 and INV12_17:** the inverted stretch isn't aligned to CHM13 in the
  graph (a deletion plus an insertion), so the view shows a missing reference
  stretch rather than an inversion.
- **C4:** the module deletion sits in a tandem repeat, and the graph places it
  about 8.6 kb from the published coordinates.

**Don't end a region inside a gene with a similar copy nearby.** RHCE, RHD's
paralogue in the opposite orientation, lies just after RHD (CHM13
chr1:25,198,546-25,257,168). With the region ending at 25,230,000, the
reference held only half of RHCE while haplotypes extracted from the PGGB
graph held all of it. minimap2 then placed the rest of each haplotype's RHCE
on RHD, inverted, which hid the deletion (4/5 and 26/41). With the region
extended to 25,280,000, it agrees for every sample. The ribbon view would show
the same artefact, an inverted "RHD copy" in every haplotype.

## Results

Prototype block finder, 2026-11-30.

### Minigraph-Cactus graph (blocks from the graph alone)

```
                     independent sources       graph panel
event        kind    agree differ unclear  agree differ unclear  GRCh38
RHD          del         5      0       0     41      0       0
GSTM1        ins         5      0       0      0      0       0  expected 1, ours 1 ok
GSTM1_panel  ins         0      0       0     45      0       0  expected 1, ours 1 ok
GSTT1        del         5      0       0     41      0       0  expected 1, ours 1 ok
GSTT2B       ins         5      0       0     40      0       1  expected 1, ours 1 ok
LCE3BC       del         5      0       0     40      0       1
APOBEC3B     del         5      0       0     41      0       0
INV7_54      inv         6      0       0      0      0       0
INV5_65      inv         6      0       0      0      0       0  expected 1, ours 1 ok
```

The two unclear samples each have one haplotype that doesn't reach both sides
of the event. For LCE3BC it is HG01928, whose second haplotype lacks a larger
67 kb stretch: the 32 kb deletion and about 33 kb more upstream.

MAPT: 2 of 6 independent samples agree and 4 are unclear. The inversion is
flanked by large segmental duplications, which the graph doesn't resolve into
clean blocks.

### AMY1 copy number

AMY1 copies per haplotype in the view are counted as the CHM13 AMY1 genes (7
copies) that lie inside a block. To check the count, the AMY1A gene was also
aligned to every haplotype's sequence with minimap2 (copies match at ≥ 99.6%
identity over the whole gene; AMY2A, AMY2B and the AMY2A pseudogene at 86-94%):

- **Published table vs the Release 2 sequences:** 46 of 51 samples have the
  published counts. The other 5 differ in the assemblies themselves: the table
  was built from HPRC year 1 and 2 assemblies.
- **View vs the Release 2 sequences:** 427 of 462 haplotypes (92%) have the
  same count; CHM13 gives 7 and GRCh38 3. In the other 35, the view is always
  one copy short, and always for the same copy: the graph aligns its first
  2.4 kb to CHM13's AMY1C copy at 103.60 Mb and stores the remaining 8.4 kb as
  sequence not on CHM13. The view shows that copy as a short block followed by
  unaligned sequence.

### PGGB graphs

PGGB graphs collapse repeats, so the CHM13 path can visit the same nodes more
than once (at RHD, 37 kb of nodes are walked twice, once as RHD and once,
reversed, as RHCE). Two ways of getting blocks were compared:

- **From the graph** (`--pggb`): no disagreement except one C4 sample, but
  many unclear calls where the reference path loops (RHD 3/5 unclear, GSTT1
  4/5, APOBEC3B 5/5). The chr7:72.18 Mb inversion, which Minigraph-Cactus
  stores as a deletion plus an insertion, is right here (6/6).
- **From minimap2 alignments** of the haplotypes to CHM13 (`--pggb --paf`,
  `-x asm20 -c --eqx --secondary=no`, split at indels ≥ 1 kb): every event
  agrees for every independent sample (RHD, GSTM1, GSTT1, GSTT2B, LCE3BC,
  APOBEC3B, the chr7:54.38, chr5:65.29 and chr7:72.18 Mb inversions, and MAPT
  6/6), and GRCh38 is right in all six regions where it is known, including
  the chr12 misorientation. C4: 4 independent samples agree and 1 is unclear;
  6 panel samples differ.

## Running it

```sh
python3 fetch_regions.py [--pggb]          # fetch the regions through the app's API
python3 validate.py [--pggb] [--details]   # blocks from the graph vs published genotypes
python3 make_paf.py --minimap2 PATH data/*.pggb.gfa   # spell the haplotypes, align to CHM13
python3 validate.py --pggb --paf           # blocks from those alignments
```

Subgraphs are saved under `data/` (not in git) as `<chrom>_<start>_<end>.gfa`
and `<chrom>_<start>_<end>.pggb.gfa`; `--graphs DIR` reads them from another
folder. Regions over the API's size limit (MAPT) can be extracted where the
indexed graphs are; the commands are printed by:

```sh
python3 fetch_regions.py --print-commands [NAME ...]
python3 fetch_regions.py --pggb --print-commands [NAME ...]
```

## Next steps

- Run the same checks on the app's block finder once it replaces the
  prototype, as regression tests.
- AMY: show non-reference sequence shared between neighbouring haplotypes as a
  shared block, so copies the graph doesn't align to CHM13 still line up.

## Sources

- `truth_table.tsv`: one row per locus, source and sample. Genotypes are as
  published; `in_HPRC_R2` marks samples in HPRC Release 2
  ([sample index](https://github.com/human-pangenomics/hprc_intermediate_assembly/blob/main/data_tables/assemblies_release2_v1.0.index.csv)).
- HGSVC3 phased assembly-based calls on T2T-CHM13 (Logsdon et al. 2025):
  [Variant_Calls/1.0](https://ftp.1000genomes.ebi.ac.uk/vol1/ftp/data_collections/HGSVC3/release/Variant_Calls/1.0/).
- GIAB HG002 v5.0q benchmark:
  [HG002_CHM13v2.0_v5.0q_stvar.vcf.gz](https://ftp-trace.ncbi.nlm.nih.gov/ReferenceSamples/giab/release/AshkenazimTrio/HG002_NA24385_son/v5.0q/HG002_CHM13v2.0_v5.0q_stvar.vcf.gz).
  Built from the same HG002 assembly as in Release 2.
- Porubsky et al. 2023, Genome Biology,
  [doi:10.1186/s13059-023-02919-8](https://doi.org/10.1186/s13059-023-02919-8),
  Additional file 2: Table S1 (inversion genotypes on CHM13) and Table S4
  (minor alleles and misorientations in GRCh38).
- HGSVC3+HPRC graph genotyping panel:
  [MC_hgsvc3-hprc_chm13_filtered_decomposed.vcf.gz](https://ftp.1000genomes.ebi.ac.uk/vol1/ftp/data_collections/HGSVC3/release/Genotyping_1kGP/PanGenie-genotypes/1.0/MC_hgsvc3-hprc_chm13_filtered_decomposed.vcf.gz)
  ([README](https://ftp.1000genomes.ebi.ac.uk/vol1/ftp/data_collections/HGSVC3/release/Genotyping_1kGP/PanGenie-genotypes/1.0/20240716_PanGenie-genotypes_README.txt)).
- Bolognini et al. 2024, Nature
  ([PMC11485256](https://pmc.ncbi.nlm.nih.gov/articles/PMC11485256/)):
  [haplotype_assignments.txt](https://github.com/sudmantlab/amylase_diversity_project/blob/main/HPRC_AMY_Sequences/combined_y1_y2_analyses/output/haplotype_assignments.txt).
