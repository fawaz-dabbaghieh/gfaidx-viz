"""Prototype of the ribbon view's block finder, for checking it against
published structural variant genotypes (see README.md).

A block is a stretch of a haplotype that follows the reference in one
orientation. Walking a haplotype, every node it shares with the reference is
an anchor; consecutive anchors join one block while both the haplotype and
the reference advance by at most TOLERANCE bp between them, in the same
orientation. So SNPs and indels shorter than TOLERANCE stay inside a block,
and larger changes (deletions, insertions, inversions, copies) start a new
one. Blocks shorter than MIN_BLOCK are dropped, and neighbours that line up
again across a dropped block are merged.

Block: [hap_start, hap_end, ref_start, ref_end, strand, walk], with
haplotype coordinates from the start of its walk, reference coordinates
absolute on the reference sequence, strand 1 (same orientation as the
reference) or -1 (inverted), and walk "contig:start".
"""

import collections
import re

TOLERANCE = 1000
MIN_BLOCK = 2000

PANSN = re.compile(r'^([^#]+)#([^#]+)#(.+):(\d+)-(\d+)$')


def load(path, reference_sample='CHM13'):
    """Node lengths and the walks of a GFA (W-lines, or P-lines named
    sample#hap#contig:start-end as in PGGB graphs)."""
    lengths, walks = {}, []
    for line in open(path):
        if line[0] == 'S':
            fields = line.split('\t', 3)
            lengths[fields[1]] = len(fields[2].rstrip('\n'))
        elif line[0] == 'W':
            fields = line.rstrip('\n').split('\t')
            if fields[4] == '*':
                raise ValueError(f'{path}: walks have no coordinates')
            steps = [(m[1], m[0] == '>')
                     for m in re.findall(r'([<>])([^<>]+)', fields[6])]
            walks.append(dict(sample=fields[1], hap=fields[2], contig=fields[3],
                              start=int(fields[4]), steps=steps))
        elif line[0] == 'P':
            fields = line.rstrip('\n').split('\t')
            match = PANSN.match(fields[1])
            if not match:
                continue
            steps = [(step[:-1], step[-1] == '+') for step in fields[2].split(',')]
            walks.append(dict(sample=match[1], hap=match[2], contig=match[3],
                              start=int(match[4]), steps=steps))
    references = [w for w in walks if w['sample'] == reference_sample]
    if len(references) != 1:
        raise ValueError(f'{path}: expected one {reference_sample} walk, '
                         f'found {len(references)}')
    return lengths, walks, references[0]


def reference_occurrences(lengths, reference):
    """Node -> [(offset on the reference walk, forward?)]."""
    occurrences, offset = {}, 0
    for node, forward in reference['steps']:
        occurrences.setdefault(node, []).append((offset, forward))
        offset += lengths[node]
    return occurrences


def blocks_of(steps, lengths, occurrences):
    raw, current, position = [], None, 0
    for node, forward in steps:
        length = lengths[node]
        candidates = occurrences.get(node)
        if candidates:
            best = None
            if current:
                for ref_offset, ref_forward in candidates:
                    strand = 1 if forward == ref_forward else -1
                    if strand != current[4]:
                        continue
                    ref_gap = (ref_offset - current[3] if strand == 1
                               else current[2] - (ref_offset + length))
                    hap_gap = position - current[1]
                    if (-length <= ref_gap <= TOLERANCE and hap_gap <= TOLERANCE
                            and (best is None or abs(ref_gap) < best[0])):
                        best = (abs(ref_gap), ref_offset)
            if best:
                current[1] = position + length
                current[5] += length
                if current[4] == 1:
                    current[3] = max(current[3], best[1] + length)
                else:
                    current[2] = min(current[2], best[1])
            else:
                # A new block, at the reference copy nearest the last block.
                ref_offset, ref_forward = (
                    min(candidates, key=lambda c: abs(c[0] - current[3]))
                    if current else candidates[0])
                if current:
                    raw.append(current)
                current = [position, position + length, ref_offset,
                           ref_offset + length,
                           1 if forward == ref_forward else -1, length]
        position += length
    if current:
        raw.append(current)

    merged = []
    for block in (b for b in raw if b[1] - b[0] >= MIN_BLOCK):
        last = merged[-1] if merged else None
        if (last and last[4] == block[4] and block[0] - last[1] <= TOLERANCE
                and ((block[4] == 1 and abs(block[2] - last[3]) <= TOLERANCE)
                     or (block[4] == -1 and abs(last[2] - block[3]) <= TOLERANCE))):
            last[1] = block[1]
            last[2] = min(last[2], block[2])
            last[3] = max(last[3], block[3])
            last[5] += block[5]
        else:
            merged.append(list(block))
    return merged


def haplotype_blocks(path, reference_sample='CHM13'):
    """{'HG00733#1': blocks of all its walks} with absolute reference
    coordinates, and the reference walk's (start, end)."""
    lengths, walks, reference = load(path, reference_sample)
    occurrences = reference_occurrences(lengths, reference)
    by_haplotype = collections.defaultdict(list)
    for walk in walks:
        key = f"{walk['sample']}#{walk['hap']}"
        for b in blocks_of(walk['steps'], lengths, occurrences):
            by_haplotype[key].append([b[0], b[1], b[2] + reference['start'],
                                      b[3] + reference['start'], b[4],
                                      f"{walk['contig']}:{walk['start']}"])
    ref_length = sum(lengths[n] for n, _ in reference['steps'])
    return by_haplotype, (reference['start'], reference['start'] + ref_length)
