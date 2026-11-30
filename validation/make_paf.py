#!/usr/bin/env python3
"""Align a subgraph's haplotypes to its reference with minimap2.

Writes, under data/:
- <region>.ref.fa: the CHM13 path's sequence, named as in the graph.
- <region>.haps.fa: every other path or walk (haplotypes and GRCh38).
- <region><suffix>.paf: minimap2 -x <preset> -c --eqx --secondary=no
  (asm20 by default, as in SVbyEye's vignette).

<region> is the GFA's file name without .gfa, e.g. chr1_25050000_25230000.pggb.
The FASTA is what the app's "Download haplotypes" gives, so the PAF is what a
user would make on their own machine.

Usage:
    python3 make_paf.py [--minimap2 PATH] [--threads N] [--preset P] [--suffix S] GFA ...
"""

import argparse
import re
import subprocess
from pathlib import Path

from blocklib import PANSN

HERE = Path(__file__).resolve().parent
COMPLEMENT = str.maketrans('ACGTNacgtnRYKMSWBVDHrykmswbvdh', 'TGCANtgcanYRMKSWVBHDyrmkswvbhd')


def walks(gfa):
    """(name, [(node, forward)]) for every W-line and P-line, with the sequence
    of every node."""
    sequences, paths = {}, []
    for line in open(gfa):
        if line[0] == 'S':
            fields = line.rstrip('\n').split('\t')
            sequences[fields[1]] = fields[2]
        elif line[0] == 'W':
            f = line.rstrip('\n').split('\t')
            steps = [(m[1], m[0] == '>') for m in re.findall(r'([<>])([^<>]+)', f[6])]
            paths.append((f'{f[1]}#{f[2]}#{f[3]}:{f[4]}-{f[5]}', steps))
        elif line[0] == 'P':
            f = line.rstrip('\n').split('\t')
            paths.append((f[1], [(s[:-1], s[-1] == '+') for s in f[2].split(',')]))
    return sequences, paths


def spell(sequences, steps):
    return ''.join(sequences[n] if forward else sequences[n].translate(COMPLEMENT)[::-1]
                   for n, forward in steps)


def write_record(handle, name, sequence):
    handle.write(f'>{name}\n')
    for i in range(0, len(sequence), 80):
        handle.write(sequence[i:i + 80] + '\n')


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('gfas', nargs='+', type=Path)
    parser.add_argument('--minimap2', default='minimap2')
    parser.add_argument('--threads', type=int, default=8)
    parser.add_argument('--preset', default='asm20', help='minimap2 -x preset (default: asm20)')
    parser.add_argument('--suffix', default='', help='added to the PAF name, e.g. .asm5')
    options = parser.parse_args()

    out = HERE / 'data'
    out.mkdir(exist_ok=True)
    for gfa in options.gfas:
        region = gfa.name.removesuffix('.gfa')
        if (out / f'{region}.haps.fa').exists() and (out / f'{region}.ref.fa').exists():
            paths = None  # already spelled
        else:
            sequences, paths = walks(gfa)
        if paths is not None:
            reference = [p for p in paths if p[0].startswith('CHM13#')]
            if len(reference) != 1:
                print(f'{gfa.name}: expected one CHM13 path, found {len(reference)}')
                continue
            with open(out / f'{region}.ref.fa', 'w') as ref, \
                    open(out / f'{region}.haps.fa', 'w') as haps:
                for name, steps in paths:
                    write_record(ref if name.startswith('CHM13#') else haps, name,
                                 spell(sequences, steps))
        with open(out / f'{region}{options.suffix}.paf', 'w') as paf:
            subprocess.run([options.minimap2, '-x', options.preset, '-c', '--eqx', '--secondary=no',
                            '-t', str(options.threads), out / f'{region}.ref.fa',
                            out / f'{region}.haps.fa'],
                           stdout=paf, stderr=subprocess.DEVNULL, check=True)
        print(f'{region}: aligned ({options.preset})')


if __name__ == '__main__':
    main()
