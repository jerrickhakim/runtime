#!/usr/bin/env python3
"""Alternates next-swc-probe builds (paths) over one corpus (Scripts/corpus.py), 5 rounds, rotating the order: per
round each probe compiles every file in one process. Reports each build's summed compile time and checks every output
against the first build's. Copy .build/release/next-swc-probe aside after building each variant.

  python3 Scripts/builds.py <corpus.jsonl> <probe> <probe> ..."""
import json, statistics, subprocess, sys, time

corpus = sys.argv[1]
probes = sys.argv[2:]
rounds = 5
sums = {p: [] for p in probes}
walls = {p: [] for p in probes}
reference = None
for round in range(rounds):
    order = probes[round % len(probes):] + probes[:round % len(probes)]
    for probe in order:
        started = time.perf_counter()
        out = subprocess.run([probe], stdin=open(corpus), capture_output=True, text=True, check=True).stdout
        walls[probe].append(time.perf_counter() - started)
        rows = [json.loads(line) for line in out.splitlines()]
        assert all('result' in row for row in rows), (probe, [row for row in rows if 'result' not in row][:1])
        results = [row['result'] for row in rows]
        if reference is None: reference = results
        assert results == reference, f'{probe}: output differs from {probes[0]}'
        sums[probe].append(sum(row['seconds'] for row in rows) * 1000)
for probe in probes:
    print(f"{probe:10} compile sum ms: median {statistics.median(sums[probe]):7.1f}  range {min(sums[probe]):7.1f}-{max(sums[probe]):7.1f}"
          f"   process s: median {statistics.median(walls[probe]):.3f}")
