#!/usr/bin/env python3
"""Compare the Swift/C path with published Next WASM, then time identical transforms on this Mac."""
import json
import pathlib
import platform
import statistics
import subprocess
import time

root = pathlib.Path(__file__).resolve().parent.parent
fixtures = [json.loads(p.read_text()) for p in sorted((root / 'Tests/NextSWCTests/Fixtures').glob('*.json'))]
# A larger, deterministic TSX module exposes compiler work beyond FFI/JSON overhead.
large = dict(next(f for f in fixtures if f['name'] == 'tsx'))
large['name'] = 'large-tsx'
large['source'] = '\n'.join(f'export function Item{i}({{value}}: {{value: number}}) {{ return <section className="item"><h2>Item {i}</h2><p>{{value + {i}}}</p></section> }}' for i in range(300))
large.pop('expected', None)
fixtures.append(large)
corpus = root / '.build/benchmark-fixtures'
corpus.mkdir(parents=True, exist_ok=True)
for fixture in fixtures:
    (corpus / (fixture['name'] + '.json')).write_text(json.dumps(fixture))
wasm_run = subprocess.run(['node', str(root / 'Scripts/reference.cjs'), str(corpus)], capture_output=True, text=True, check=True)
wasm = {r['name']: r for r in map(json.loads, wasm_run.stdout.splitlines())}
requests = []
for fixture in fixtures:
    requests.extend([fixture] * (1 if fixture['expectError'] else 31))
binary = root / '.build/release/next-swc-probe'
started = time.perf_counter()
native_run = subprocess.run([str(binary)], input=''.join(json.dumps(f)+'\n' for f in requests), capture_output=True, text=True, check=True)
process_seconds = time.perf_counter() - started
native = list(map(json.loads, native_run.stdout.splitlines()))
assert len(native) == len(requests)
rows = []
offset = 0
for fixture in fixtures:
    count = 1 if fixture['expectError'] else 31
    runs = native[offset:offset+count]
    offset += count
    reference = wasm[fixture['name']]
    if fixture['expectError']:
        assert 'error' in runs[0] and 'error' in reference, fixture['name']
        assert fixture['errorContains'] in runs[0]['error'], fixture['name']
        continue
    for run in runs:
        assert 'result' in run, (fixture['name'], run)
        if run['result'] != reference['result']:
            (root / '.build/parity-mismatch.json').write_text(json.dumps({'fixture':fixture['name'], 'native':run,'wasm':reference},indent=2))
            raise AssertionError(f"{fixture['name']}: output differs; see .build/parity-mismatch.json")
    native_ms = statistics.median(r['seconds'] for r in runs[1:]) * 1000
    wasm_ms = statistics.median(reference['warmSeconds']) * 1000
    rows.append({'fixture':fixture['name'], 'sourceBytes':len(fixture['source'].encode()), 'nativeSwiftMedianMS':native_ms, 'wasmNodeMedianMS':wasm_ms, 'ratio':wasm_ms/native_ms})
report = {'platform':platform.platform(), 'next':'16.3.8','parityCases':len(fixtures),'warmRunsPerFixture':30,
          'nativeProcessSeconds':process_seconds,'wasmInitializationMS':next(iter(wasm.values())).get('initializationMS'),
          'note':'Mac only. Native timing includes Swift JSON/C bridging; WASM uses Node. Not iPhone/WebKit or total Next startup.', 'results':rows}
(root / '.build/comparison.json').write_text(json.dumps(report,indent=2)+'\n')
print(json.dumps(report,indent=2))
