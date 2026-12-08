#!/usr/bin/env python3
"""Writes a corpus for comparing NextSWC builds (Scripts/builds.py): 300 of next-app's Next client and shared files
(shuffled with seed 1, each under 400 KB) and its own .tsx files, one {source, options} request per line, with the
client-component fixture's options adapted per file.

  python3 Scripts/corpus.py <next-app folder with node_modules> <corpus.jsonl>"""
import json, pathlib, random, sys

app, out = pathlib.Path(sys.argv[1]), sys.argv[2]
base = json.loads((pathlib.Path(__file__).parent.parent / 'Tests/NextSWCTests/Fixtures/client-component.json').read_text())['options']
files = sorted(p for d in ['node_modules/next/dist/client', 'node_modules/next/dist/shared/lib'] for p in (app / d).rglob('*.js')
  if p.stat().st_size < 400_000)
random.Random(1).shuffle(files)
files = files[:300] + sorted(p for p in app.rglob('*.tsx') if 'node_modules' not in p.parts and '.next' not in p.parts)
with open(out, 'w') as corpus:
  for p in files:
    options = json.loads(json.dumps(base))
    options['filename'] = '/project/' + str(p.relative_to(app))
    tsx = p.suffix == '.tsx'
    options['jsc']['parser'] = {'syntax': 'typescript', 'tsx': True} if tsx else {'syntax': 'ecmascript', 'jsx': True}
    if not tsx: options['serverComponents'] = False
    options['isServerCompiler'] = tsx
    corpus.write(json.dumps({'source': p.read_text(), 'options': options}) + '\n')
print(len(files), 'files')
