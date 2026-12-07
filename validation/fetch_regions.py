#!/usr/bin/env python3
"""Fetch the test regions in regions.tsv as GFA subgraphs.

Every region is queried with all haplotypes (50 kb haplotype gap) and with
coordinates, as the app does, and saved under data/ as
<chrom>_<start>_<end>.gfa (<chrom>_<start>_<end>.pggb.gfa for PGGB). Regions
already on disk are skipped.

- Default: through the app's backend API (the HPRC Release 2
  Minigraph-Cactus CHM13 graph). Large regions can pass the server's size
  limit, and the API rate-limits bursts, so requests go one at a time and
  wait and retry on HTTP 429.
- --print-commands: print the equivalent gfaidx commands instead, to run
  where the indexed graphs are (no size limit), then copy the files into
  data/ (or point validate.py --graphs at their folder).
- --pggb: the HPRC Release 2 PGGB graphs (one per chromosome) instead.

Usage:
    python3 fetch_regions.py [--pggb] [--print-commands] [NAME ...]
"""

import argparse
import csv
import json
import shlex
import time
import urllib.error
import urllib.request
from pathlib import Path

API = 'https://search.foldseek.com'
HAPLOTYPE_GAP = '50kb'
HERE = Path(__file__).resolve().parent


def graph_query(region, pggb):
    """(graph id, reference, sequence) for a region on the chosen graph."""
    if pggb:
        graph = f"20251014_hprc25272.p98-k311.{region['chrom']}.indexed.gfa.gz"
        return graph, '', f"CHM13#0#{region['chrom']}"
    return 'hprc-v2.1-mc-chm13.indexed.gfa.gz', 'CHM13', region['chrom']


def output_path(region, pggb):
    suffix = '.pggb.gfa' if pggb else '.gfa'
    return HERE / 'data' / f"{region['chrom']}_{region['start']}_{region['end']}{suffix}"


def gfaidx_command(region, pggb):
    graph, reference, sequence = graph_query(region, pggb)
    args = ['gfaidx', 'get_region', graph,
            f"{sequence}:{region['start']}-{region['end']}",
            output_path(region, pggb).name,
            '--mode', 'all', '--haplotype_gap', HAPLOTYPE_GAP]
    if reference:
        args += ['--reference', reference]
    args.append('--with_coords')
    return ' '.join(shlex.quote(a) for a in args)


def request(url, payload=None):
    data = json.dumps(payload).encode() if payload is not None else None
    req = urllib.request.Request(url, data=data,
                                 headers={'Content-Type': 'application/json'})
    for attempt in range(10):
        try:
            return urllib.request.urlopen(req).read()
        except urllib.error.HTTPError as error:
            if error.code != 429:
                raise RuntimeError(f'{error.code}: {error.read().decode()[:300]}')
            time.sleep(60)
    raise RuntimeError('still rate-limited after 10 minutes')


def fetch(region, pggb):
    graph, reference, sequence = graph_query(region, pggb)
    payload = {
        'graph_id': graph, 'reference': reference, 'sequence': sequence,
        'start': int(region['start']), 'end': int(region['end']),
        'with_coords': True, 'all_haplotypes': True,
        'haplotype_gap': HAPLOTYPE_GAP,
    }
    ticket = json.loads(request(f'{API}/api/ticket/gfaidx/region', payload))
    while ticket['status'] in ('PENDING', 'RUNNING'):
        time.sleep(2)
        ticket = json.loads(request(f"{API}/api/ticket/{ticket['id']}"))
    if ticket['status'] != 'COMPLETE':
        raise RuntimeError(f"job {ticket['status']}")
    return request(f"{API}/api/result/gfaidx/{ticket['id']}")


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('names', nargs='*', help='regions to fetch (default: all)')
    parser.add_argument('--pggb', action='store_true', help='use the PGGB graphs')
    parser.add_argument('--print-commands', action='store_true',
                        help='print gfaidx commands instead of using the API')
    options = parser.parse_args()

    regions = list(csv.DictReader(open(HERE / 'regions.tsv'), delimiter='\t'))
    if options.names:
        regions = [r for r in regions if r['name'] in options.names]
    seen = set()
    for region in regions:
        path = output_path(region, options.pggb)
        if path in seen:
            continue
        seen.add(path)
        if options.print_commands:
            print(gfaidx_command(region, options.pggb))
            continue
        if path.exists():
            print(f"{region['name']}: {path.name} already there")
            continue
        path.parent.mkdir(parents=True, exist_ok=True)
        started = time.time()
        try:
            content = fetch(region, options.pggb)
        except RuntimeError as error:
            print(f"{region['name']}: failed ({error}); try --print-commands")
            continue
        path.write_bytes(content)
        print(f"{region['name']}: {path.name}, {len(content) / 1e6:.1f} MB "
              f"in {time.time() - started:.0f} s")


if __name__ == '__main__':
    main()
