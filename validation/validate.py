#!/usr/bin/env python3
"""Check the ribbon view's blocks against published genotypes.

For every event in regions.tsv with a fetched GFA, each haplotype's blocks
give a call (blocklib.py), and the calls of a sample's two haplotypes are
summed and compared with the published genotype, also summed. Published
haplotype labels (h1|h2) don't match the graph's #1/#2, even per chromosome,
so only the number of carriers is compared. The GRCh38 path is checked
against grch38_expected where it is given.

Calls per haplotype:
- del: the haplotype reaches both sides of the event, and blocks cover less
  than 20% of it (carrier) or more than 80% (not a carrier).
- inv: blocks cover at least half of the event; carrier when inverted blocks
  cover at least a quarter of it. (Inversions are often flanked by inverted
  repeats that the published breakpoints include, while the graph aligns
  them in the forward orientation, so only the core is inverted.)
- ins: the extra haplotype sequence between 3 kb either side of the
  insertion point, in units of the insertion's length (0, 1, 2 copies).
Anything else is "unclear": the haplotype is missing there, split into
several walks, or between the thresholds.

Usage:
    python3 validate.py [--pggb] [--graphs DIR] [--paf] [--details] [NAME ...]
"""

import argparse
import collections
import csv
from pathlib import Path

import paflib
from blocklib import PANSN, haplotype_blocks

HERE = Path(__file__).resolve().parent
REFERENCES = ('CHM13', 'GRCh38')


def published_dosages(truth_locus, truth_rows):
    """Sample -> carrier count, and sample -> whether it comes from the
    HGSVC3+HPRC graph panel (graph-derived, so not independent of how a
    Minigraph-Cactus graph represents the event). truth_locus may add
    several loci, each weighted, e.g. "GSTM1 present+GSTM1 x2*2"."""
    dosages = collections.defaultdict(int)
    from_panel = {}
    for part in truth_locus.split('+'):
        label, _, weight = part.partition('*')
        seen = set()
        for row in truth_rows:
            if row['locus'] != label or row['in_HPRC_R2'] != 'yes':
                continue
            if row['sample'] in seen:
                continue  # the first source listed for a sample is used
            alleles = row['genotype'].replace('/', '|').split('|')
            if any(a not in '0123456789' or a == '' for a in alleles):
                continue
            seen.add(row['sample'])
            dosages[row['sample']] += sum(int(a) for a in alleles) * int(weight or 1)
            from_panel[row['sample']] = 'panel' in row['source']
    return dosages, from_panel


def covered(blocks, start, end, strand=None):
    return sum(max(0, min(b[3], end) - max(b[2], start))
               for b in blocks if strand is None or b[4] == strand)


def haplotype_position(blocks, reference_position):
    for b in blocks:
        if b[4] == 1 and b[2] <= reference_position <= b[3]:
            fraction = (reference_position - b[2]) / max(1, b[3] - b[2])
            return b[0] + fraction * (b[1] - b[0]), b[5]
    return None, None


def call(blocks, kind, start, end):
    if kind in ('del', 'inv'):
        flank = min(5000, (end - start) // 2)
        if (covered(blocks, start - flank, start) < flank / 2
                or covered(blocks, end, end + flank) < flank / 2):
            return None
        length = end - start
        if kind == 'del':
            fraction = covered(blocks, start, end) / length
            return 1 if fraction < 0.2 else 0 if fraction > 0.8 else None
        if covered(blocks, start, end) < length / 2:
            return None
        return 1 if covered(blocks, start, end, -1) >= length / 4 else 0
    # ins: start is the insertion point, end its length
    before, walk_before = haplotype_position(blocks, start - 3000)
    after, walk_after = haplotype_position(blocks, start + 3000)
    if before is None or after is None or walk_before != walk_after:
        return None
    return round(max(0, after - before - 6000) / end)


def paf_blocks(gfa_path, suffix=''):
    """Blocks from make_paf.py's alignments of this subgraph."""
    region = gfa_path.name.removesuffix('.gfa')
    with open(HERE / 'data' / f'{region}.ref.fa') as reference:
        match = PANSN.match(reference.readline()[1:].strip())
    if not match:
        raise ValueError(f'{region}.ref.fa: no coordinates in the reference name')
    return paflib.haplotype_blocks(HERE / 'data' / f'{region}{suffix}.paf', int(match[4]))


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('names', nargs='*', help='events to check (default: all)')
    parser.add_argument('--pggb', action='store_true', help='use the PGGB subgraphs')
    parser.add_argument('--graphs', type=Path, default=HERE / 'data',
                        help='folder with the subgraphs (default: data/)')
    parser.add_argument('--paf', action='store_true',
                        help='blocks from the minimap2 alignments made by make_paf.py '
                             '(data/<region>.paf) instead of from the graph')
    parser.add_argument('--paf-suffix', default='',
                        help='read data/<region><suffix>.paf, e.g. .asm5')
    parser.add_argument('--details', action='store_true',
                        help='list every sample that differs or is unclear')
    options = parser.parse_args()

    truth_rows = list(csv.DictReader(open(HERE / 'truth_table.tsv'), delimiter='\t'))
    events = list(csv.DictReader(open(HERE / 'regions.tsv'), delimiter='\t'))
    if options.names:
        events = [e for e in events if e['name'] in options.names]
    suffix = '.pggb.gfa' if options.pggb else '.gfa'

    print(f"{'':19} {'independent sources':^21} {'graph panel':^21}")
    print(f"{'event':12} {'kind':6} " + f"{'agree':>6} {'differ':>6} {'unclear':>7} " * 2
          + ' GRCh38')
    cache = {}
    for event in events:
        path = options.graphs / f"{event['chrom']}_{event['start']}_{event['end']}{suffix}"
        if event['kind'] not in ('del', 'inv', 'ins') or not path.exists():
            reason = 'not fetched' if not path.exists() else 'no automatic check'
            print(f"{event['name']:12} {event['kind']:6} ({reason})")
            continue
        if path not in cache:
            try:
                cache[path] = (paf_blocks(path, options.paf_suffix) if options.paf
                               else haplotype_blocks(path)[0])
            except (ValueError, FileNotFoundError) as error:
                print(f"{event['name']:12} {event['kind']:6} ({error})")
                continue
        by_haplotype = cache[path]
        start, end = int(event['event_start']), int(event['event_end'])

        tally = {False: [0, 0, 0], True: [0, 0, 0]}  # agree, differ, unclear
        notes = []
        published, from_panel = (published_dosages(event['truth_locus'], truth_rows)
                                 if event['truth_locus'] else ({}, {}))
        for sample, expected in sorted(published.items()):
            calls = [call(by_haplotype.get(f'{sample}#{h}', []), event['kind'], start, end)
                     for h in ('1', '2')]
            source = 'panel' if from_panel[sample] else 'independent'
            if None in calls:
                tally[from_panel[sample]][2] += 1
                notes.append(f'{sample} ({source}): unclear, published {expected}, ours {calls}')
            elif sum(calls) == expected:
                tally[from_panel[sample]][0] += 1
            else:
                tally[from_panel[sample]][1] += 1
                notes.append(f'{sample} ({source}): published {expected}, ours {sum(calls)}')

        grch38 = ''
        if event['grch38_expected']:
            ours = call(by_haplotype.get('GRCh38#0', []), event['kind'], start, end)
            grch38 = (f"expected {event['grch38_expected']}, ours {ours}"
                      + (' ok' if str(ours) == event['grch38_expected'] else ''))
        counts = ''.join(f'{a:>6} {d:>6} {u:>7} ' for a, d, u in (tally[False], tally[True]))
        print(f"{event['name']:12} {event['kind']:6} {counts} {grch38}")
        if options.details:
            for line in notes:
                print(f'    {line}')


if __name__ == '__main__':
    main()
