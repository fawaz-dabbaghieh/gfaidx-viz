#!/usr/bin/env python3
"""Build the gene annotations shipped with the frontend.

One transcript per protein-coding gene. For GRCh38 and T2T-CHM13 it is the
MANE Select transcript:

- GRCh38: MANE's own RefSeq GTF.
- CHM13: the transcripts whose accession is MANE Select on GRCh38, from two
  annotations of T2T-CHM13v2.0:
  - NCBI's RefSeq annotation (UCSC hs1), used first. A transcript that maps
    to more than one locus (UCSC appends "_2", "_3", ...) is kept at each one.
  - The T2T consortium's Liftoff of RefSeq, for the genes NCBI's lacks and for
    extra copies of a gene: where CHM13 has more copies than GRCh38 (e.g.
    seven AMY1 copies against three), NCBI annotates the extras as predicted
    LOC genes, while Liftoff places the GRCh38 transcript on each. Those are
    marked "extra copy N" in the RefSeq column.

For Arabidopsis thaliana TAIR10 it is the first Araport11 isoform (".1", or
the lowest-numbered one there is) from NCBI's RefSeq annotation of TAIR10.1,
whose sequences are named by accession (NC_003070.9 is chromosome 1). The
chloroplast and mitochondrion genes have a single transcript each.

Output, under frontend/public/annotations/<assembly>/:

- <chromosome>.bed.gz: BED12, sorted by start, plus a 13th column with the
  RefSeq transcript (and copy, if an extra one) and a 14th with the Ensembl
  transcript. For TAIR10, the 13th has the RefSeq transcript (or protein, for
  an organelle gene) and the 14th the Araport11 transcript (or locus tag).
  The app fetches only the chromosome it is showing.
- genes.tsv.gz: name, chrom, start, end, strand; used by gene search. A
  TAIR10 gene with a symbol is listed under its locus ID as well.

Usage: python3 scripts/build_gene_annotations.py [--cache DIR]
       [--assembly GRCh38|CHM13|TAIR10 ...]
Only the Python standard library is needed.
"""

import argparse
import gzip
import re
import urllib.request
from collections import defaultdict
from pathlib import Path

MANE_VERSION = "1.5"
MANE_BASE = "https://ftp.ncbi.nlm.nih.gov/refseq/MANE/MANE_human/current"
MANE_SUMMARY_URL = f"{MANE_BASE}/MANE.GRCh38.v{MANE_VERSION}.summary.txt.gz"
GRCH38_URL = f"{MANE_BASE}/MANE.GRCh38.v{MANE_VERSION}.refseq_genomic.gtf.gz"
CHM13_URL = "https://hgdownload.soe.ucsc.edu/goldenPath/hs1/bigZips/genes/hs1.ncbiRefSeq.gtf.gz"
CHM13_LIFTOFF_URL = "https://s3-us-west-2.amazonaws.com/human-pangenomics/T2T/CHM13/assemblies/annotation/chm13v2.0_RefSeq_Liftoff_v5.2.gff3.gz"
TAIR10_URL = "https://ftp.ncbi.nlm.nih.gov/genomes/all/GCF/000/001/735/GCF_000001735.4_TAIR10.1/GCF_000001735.4_TAIR10.1_genomic.gtf.gz"

PRIMARY_CHROM = re.compile(r"^chr([1-9]|1[0-9]|2[0-2]|X|Y)$")
# An exon's or CDS's transcript: transcript_id in GTF, Parent in GFF3.
GTF_TRANSCRIPT_ID = re.compile(r'transcript_id "([^"]+)"')
GFF3_PARENT = re.compile(r"(?:^|;)Parent=([^;]+)")
EXTRA_COPY = re.compile(r"(?:^|;)extra_copy_number=(\d+)")
# "NM_001008219.3_3" (Liftoff's third extra copy) -> "NM_001008219"
ACCESSION = re.compile(r"^(NM_\d+)")
# Every key "value" pair of a GTF line; values can contain ";" (CYCA2;3).
GTF_ATTRIBUTE = re.compile(r'(\w+) "([^"]*)"')
# "gnl|JCVI|mRNA.AT1G01010.2" -> "AT1G01010.2", isoform 2
ARAPORT_TRANSCRIPT = re.compile(r"mRNA\.(.+\.(\d+))$")

REPO_ROOT = Path(__file__).resolve().parent.parent
OUTPUT_DIR = REPO_ROOT / "frontend" / "public" / "annotations"


def download(url: str, cache_dir: Path) -> Path:
    path = cache_dir / url.rsplit("/", 1)[1]
    if not path.exists():
        print(f"Downloading {url}")
        urllib.request.urlretrieve(url, path)
    return path


def read_mane_select(path: Path) -> dict:
    """Unversioned RefSeq accession -> (symbol, RefSeq id, Ensembl id)."""
    selected = {}
    with gzip.open(path, "rt") as handle:
        header = handle.readline().lstrip("#").rstrip("\n").split("\t")
        col = {name: index for index, name in enumerate(header)}
        for line in handle:
            fields = line.rstrip("\n").split("\t")
            if fields[col["MANE_status"]] != "MANE Select":
                continue
            refseq = fields[col["RefSeq_nuc"]]
            selected[refseq.split(".")[0]] = (
                fields[col["symbol"]],
                refseq,
                fields[col["Ensembl_nuc"]],
            )
    return selected


def read_transcripts(path: Path, mane: dict) -> list:
    """Collects exons and the coding span of every MANE Select transcript."""
    transcript_id_pattern = (
        GFF3_PARENT if path.name.endswith((".gff3.gz", ".gff.gz")) else GTF_TRANSCRIPT_ID
    )
    transcripts = {}
    with gzip.open(path, "rt") as handle:
        for line in handle:
            if line.startswith("#"):
                continue
            fields = line.rstrip("\n").split("\t")
            if len(fields) < 9:
                continue
            chrom, _, feature, start, end, _, strand, _, attributes = fields
            if feature not in ("exon", "CDS", "start_codon", "stop_codon"):
                continue
            if not PRIMARY_CHROM.match(chrom):
                continue
            match = transcript_id_pattern.search(attributes)
            if not match:
                continue
            transcript_id = match.group(1)
            accession = ACCESSION.match(transcript_id)
            if not accession or accession.group(1) not in mane:
                continue

            copy = EXTRA_COPY.search(attributes)
            record = transcripts.setdefault(
                transcript_id,
                {
                    "chrom": chrom,
                    "strand": strand,
                    "mane": mane[accession.group(1)],
                    "extra_copy": int(copy.group(1)) if copy else 0,
                    "exons": [],
                    "coding": [],
                },
            )
            # GTF and GFF3 are 1-based inclusive; BED is 0-based half-open.
            interval = (int(start) - 1, int(end))
            if feature == "exon":
                record["exons"].append(interval)
            else:
                # A GTF CDS excludes the stop codon, so it's added back here
                # to make the thick (coding) part cover the whole ORF.
                record["coding"].append(interval)

    rows = []
    for record in transcripts.values():
        if not record["exons"]:
            continue
        symbol, refseq_id, ensembl_id = record["mane"]
        refseq = refseq_id
        if record["extra_copy"]:
            refseq += f" (extra copy {record['extra_copy']})"
        rows.append(
            {
                **placement(record),
                "accession": refseq_id.split(".")[0],
                "extra_copy": record["extra_copy"],
                "symbol": symbol,
                "ids": [refseq, ensembl_id],
                "aliases": [],
            }
        )
    return rows


def placement(record: dict) -> dict:
    """Where a transcript with exons and coding intervals is, as BED12 needs
    it: its span, its coding span (empty at its start if none), its exons."""
    exons = sorted(record["exons"])
    start = exons[0][0]
    if record["coding"]:
        thick_start = min(s for s, _ in record["coding"])
        thick_end = max(e for _, e in record["coding"])
    else:
        thick_start = thick_end = start
    return {
        "chrom": record["chrom"],
        "start": start,
        "end": max(exon_end for _, exon_end in exons),
        "strand": record["strand"],
        "thick_start": thick_start,
        "thick_end": thick_end,
        "exons": exons,
    }


def read_tair10(path: Path) -> list:
    """The first Araport11 isoform of every protein-coding gene in NCBI's
    TAIR10.1 GTF, and the transcript of every organelle gene."""
    transcripts = {}
    # Pseudogenes (mostly transposable element genes) have mRNAs too.
    protein_coding = set()
    # Organelle genes whose exons are pieces at separate loci, some on
    # opposite strands (rps12, nad1, nad2, nad5), which one BED12 row can't
    # draw. They are left out.
    trans_spliced = set()
    with gzip.open(path, "rt") as handle:
        for line in handle:
            if line.startswith("#"):
                continue
            fields = line.rstrip("\n").split("\t")
            if len(fields) < 9:
                continue
            chrom, _, feature, start, end, _, strand, _, attributes = fields
            if feature == "gene":
                attrs = dict(GTF_ATTRIBUTE.findall(attributes))
                if "trans-splicing" in attrs.get("exception", ""):
                    trans_spliced.add(attrs["gene_id"])
                elif attrs.get("gene_biotype") == "protein_coding":
                    protein_coding.add(attrs["gene_id"])
                continue
            if feature not in ("transcript", "exon", "CDS", "start_codon", "stop_codon"):
                continue
            attrs = dict(GTF_ATTRIBUTE.findall(attributes))
            record = transcripts.setdefault(
                attrs["transcript_id"],
                {"chrom": chrom, "strand": strand, "exons": [], "coding": []},
            )
            interval = (int(start) - 1, int(end))
            if feature == "transcript":
                record["attrs"] = attrs
            elif feature == "exon":
                record["exons"].append(interval)
            else:
                # As in read_transcripts, the stop codon is added to the CDS.
                record["coding"].append(interval)
                record.setdefault("protein_id", attrs.get("protein_id"))

    # By gene, its mRNA with the lowest isoform number (organelle genes have
    # one, with no Araport11 ID).
    chosen = {}
    for transcript_id, record in transcripts.items():
        attrs = record.get("attrs")
        if (
            not attrs
            or attrs["gene_id"] not in protein_coding
            or attrs.get("transcript_biotype") != "mRNA"
            or not record["exons"]
        ):
            continue
        araport = ARAPORT_TRANSCRIPT.search(attrs.get("orig_transcript_id", ""))
        isoform = int(araport.group(2)) if araport else 0
        gene_id = attrs["gene_id"]
        if gene_id in chosen and chosen[gene_id][0] <= isoform:
            continue
        refseq = transcript_id if araport else record.get("protein_id") or ""
        second = araport.group(1) if araport else attrs.get("locus_tag", gene_id)
        symbol = attrs.get("gene", gene_id)
        chosen[gene_id] = (
            isoform,
            {
                **placement(record),
                "symbol": symbol,
                "ids": [refseq, second],
                "aliases": [gene_id] if gene_id != symbol else [],
            },
        )
    return [row for _, row in chosen.values()]


def add_liftoff(rows: list, liftoff_rows: list) -> list:
    """Adds Liftoff's placements of genes missing from rows, and its extra
    gene copies that don't overlap a placement rows already has."""
    placed = defaultdict(list)
    for row in rows:
        placed[row["accession"]].append(row)

    merged = list(rows)
    for row in liftoff_rows:
        existing = placed.get(row["accession"])
        if existing is not None:
            if not row["extra_copy"]:
                continue
            if any(
                other["chrom"] == row["chrom"]
                and other["start"] < row["end"]
                and row["start"] < other["end"]
                for other in existing
            ):
                continue
        merged.append(row)
    return merged


def write_gzip(path: Path, lines: list) -> None:
    # mtime=0 keeps the output byte-identical across rebuilds of the same data.
    with open(path, "wb") as raw:
        with gzip.GzipFile(fileobj=raw, mode="wb", mtime=0) as handle:
            handle.write("".join(lines).encode())


def write_assembly(assembly: str, rows: list) -> None:
    out_dir = OUTPUT_DIR / assembly
    out_dir.mkdir(parents=True, exist_ok=True)
    for old in out_dir.glob("*.gz"):
        old.unlink()

    by_chrom = defaultdict(list)
    for row in rows:
        by_chrom[row["chrom"]].append(row)

    for chrom, chrom_rows in by_chrom.items():
        chrom_rows.sort(key=lambda row: (row["start"], row["end"]))
        lines = []
        for row in chrom_rows:
            sizes = ",".join(str(e - s) for s, e in row["exons"])
            starts = ",".join(str(s - row["start"]) for s, _ in row["exons"])
            lines.append(
                f"{chrom}\t{row['start']}\t{row['end']}\t{row['symbol']}\t0\t"
                f"{row['strand']}\t{row['thick_start']}\t{row['thick_end']}\t0\t"
                f"{len(row['exons'])}\t{sizes}\t{starts}\t"
                + "\t".join(row["ids"])
                + "\n"
            )
        write_gzip(out_dir / f"{chrom}.bed.gz", lines)

    names = [(name, row) for row in rows for name in [row["symbol"], *row["aliases"]]]
    names.sort(key=lambda entry: (entry[0].upper(), entry[1]["chrom"], entry[1]["start"]))
    write_gzip(
        out_dir / "genes.tsv.gz",
        [
            f"{name}\t{row['chrom']}\t{row['start']}\t{row['end']}\t{row['strand']}\n"
            for name, row in names
        ],
    )
    print(
        f"{assembly}: {len(rows)} transcripts, "
        f"{len({row['symbol'] for row in rows})} genes, {len(by_chrom)} chromosomes"
    )


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument(
        "--cache",
        type=Path,
        default=REPO_ROOT / "build" / "annotation-sources",
        help="where downloaded source files are kept",
    )
    parser.add_argument(
        "--assembly",
        action="append",
        choices=["GRCh38", "CHM13", "TAIR10"],
        help="build only this assembly (repeatable; default: all)",
    )
    args = parser.parse_args()
    args.cache.mkdir(parents=True, exist_ok=True)
    assemblies = args.assembly or ["GRCh38", "CHM13", "TAIR10"]

    if "GRCh38" in assemblies or "CHM13" in assemblies:
        mane = read_mane_select(download(MANE_SUMMARY_URL, args.cache))
        print(f"MANE Select v{MANE_VERSION}: {len(mane)} transcripts")
    if "GRCh38" in assemblies:
        write_assembly(
            "GRCh38", read_transcripts(download(GRCH38_URL, args.cache), mane)
        )
    if "CHM13" in assemblies:
        write_assembly(
            "CHM13",
            add_liftoff(
                read_transcripts(download(CHM13_URL, args.cache), mane),
                read_transcripts(download(CHM13_LIFTOFF_URL, args.cache), mane),
            ),
        )
    if "TAIR10" in assemblies:
        write_assembly("TAIR10", read_tair10(download(TAIR10_URL, args.cache)))


if __name__ == "__main__":
    main()
