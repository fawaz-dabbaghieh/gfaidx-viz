"""Blocks from minimap2 alignments of the haplotypes to the reference (PAF),
the alternative to the graph's blocks (blocklib.py) for graphs whose
reference path loops, such as PGGB graphs.

Following SVbyEye's breakPaf (Porubsky et al. 2025), every alignment is split
at insertions and deletions of at least BREAK bp, read from its CIGAR (the cg
tag; minimap2 -c --eqx). Smaller differences stay inside a block, as in
blocklib.py. Pieces shorter than MIN_BLOCK on the haplotype are dropped.

Blocks have the same layout as in blocklib.py: [hap_start, hap_end,
ref_start, ref_end, strand, walk], with the walk being the query name.
"""

import collections
import re

from blocklib import MIN_BLOCK, PANSN, TOLERANCE

BREAK = TOLERANCE
CIGAR = re.compile(r'(\d+)([MIDNSHP=X])')


def alignment_blocks(fields):
    query, query_start, query_end, strand = fields[0], int(fields[2]), int(fields[3]), fields[4]
    target_start = int(fields[7])
    cigar = next(f[5:] for f in fields[12:] if f.startswith('cg:Z:'))
    forward = strand == '+'
    q = query_start if forward else query_end
    t = target_start
    pieces, piece_q, piece_t = [], q, t

    def close():
        if t > piece_t:
            low, high = sorted((piece_q, q))
            pieces.append([low, high, piece_t, t, 1 if forward else -1, query])

    for length, op in CIGAR.findall(cigar):
        length = int(length)
        if op in 'ID' and length >= BREAK:
            close()
        if op in 'M=XD':
            t += length
        if op in 'M=XI':
            q += length if forward else -length
        if op in 'ID' and length >= BREAK:
            piece_q, piece_t = q, t
    close()
    return [p for p in pieces if p[1] - p[0] >= MIN_BLOCK]


def haplotype_blocks(paf_path, reference_start):
    """{'HG00733#1': blocks} with absolute reference coordinates, given where
    the reference sequence the haplotypes were aligned to starts."""
    by_haplotype = collections.defaultdict(list)
    for line in open(paf_path):
        fields = line.rstrip('\n').split('\t')
        match = PANSN.match(fields[0])
        key = f'{match[1]}#{match[2]}' if match else fields[0]
        for block in alignment_blocks(fields):
            block[2] += reference_start
            block[3] += reference_start
            by_haplotype[key].append(block)
    return by_haplotype
