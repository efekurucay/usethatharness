"""Replay only query text against a local catalog. Models do not see the labels."""
import json
import subprocess
from pathlib import Path

base = Path(__file__).resolve().parent
tasks = json.loads((base / 'queries.json').read_text())
binary = base.parent / 'target/release/uth'

for source in sorted((base / 'models').glob('*.json')):
    queries = json.loads(source.read_text())
    assert len(queries) == len(tasks) and all(isinstance(q, str) for q in queries)
    print(source.stem)
    single = base / 'single' / source.name
    for method in (['single'] if single.exists() else []) + ['first', 'multi']:
        first = top = 0
        misses = []
        for (request, _, expected), query in zip(tasks, json.loads(single.read_text()) if method == "single" else queries):
            if method == 'first':
                query = query.split('|')[0].strip()
            results = json.loads(subprocess.check_output([binary, '--json', 'search', query]))
            names = [row['id'] for row in results]
            first += names[:1] == [expected]
            top += expected in names
            if expected not in names:
                misses.append(expected)
        print(f'  {method}  @1={first}  @3={top}  misses={misses}')

selection = base / 'selection'
expected = [row[2] for row in json.loads((base / 'transfer.json').read_text())]
for name in ['full', 'filtered', 'verified']:
    picks = json.loads((selection / (name+'.json')).read_text())
    assert len(picks) == len(expected)
    print('Selection', name, sum(a == b for a, b in zip(picks, expected)), '/', len(expected))
