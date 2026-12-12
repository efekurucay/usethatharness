"""Paired, single-turn SQL exercises. Model outputs are SELECTs on synthetic data."""
import concurrent.futures
import json
import sqlite3
import subprocess
import sys
import tempfile
from pathlib import Path

tasks = [
    ("sqlite query report aggregation",
     "events(tenant TEXT, order_id INTEGER, rev INTEGER, state TEXT, cents INTEGER). "
     "For every tenant, including ones with no paid orders, return tenant, paid order count and sum of paid cents (zero if none), sorted by tenant. Only the highest rev per (tenant,order_id) counts. Its state must be 'paid'. Revisions unique per order.",
     "CREATE TABLE events(tenant TEXT, order_id INTEGER, rev INTEGER, state TEXT, cents INTEGER)",
     "INSERT INTO events VALUES (?,?,?,?,?)",
     [('a',1,1,'paid',200),('a',1,3,'void',200),('b',1,1,'paid',300),('b',2,2,'paid',300),('b',2,1,'paid',50),('c',3,1,'paid',0)],
     [('a',0,0),('b',2,600),('c',1,0)]),
    ("sql date interval merge",
     "slots(team TEXT, start INTEGER, end INTEGER) stores nonempty half-open intervals. Merge overlapping or touching intervals per team. Include nested intervals and duplicates. Return team,start,end sorted by team,start.",
     "CREATE TABLE slots(team TEXT,start INTEGER,end INTEGER)",
     "INSERT INTO slots VALUES (?,?,?)",
     [('a',0,10),('a',2,3),('a',6,7),('a',10,12),('a',10,12),('a',14,20),('b',1,2),('b',2,3)],
     [('a',0,12),('a',14,20),('b',1,3)])
]

def evaluate(case):
    model, mode = case
    def ids(*args):
        return [r['id'] for r in json.loads(subprocess.check_output(['uth','--json',*args]))]
    all_ids = ids('list')
    if sorted(all_ids)!=json.loads((Path(__file__).parent/'sql_catalog.json').read_text()):
        raise RuntimeError('Expected the fixed benchmark catalog')
    prompts=[dict(task=t[1],available=all_ids if mode=='full' else ids('search',t[0])) for t in tasks]
    prompt='No tools or delegation. Return only a JSON array of two single SQLite SELECT query strings (WITH allowed), one per task. Available skill names are optional metadata. '+json.dumps(prompts)
    with tempfile.TemporaryDirectory() as tmp:
        out=Path(tmp)/'queries'
        subprocess.run(['codex','exec','--ignore-user-config','--ephemeral','--skip-git-repo-check','--sandbox','read-only','-m',model,'-o',str(out),'-'],cwd=tmp,input=prompt,text=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,check=True,timeout=120)
        queries=json.loads(out.read_text())
    assert len(queries)==2
    results=[]
    for q,(_,_,ddl,ins,rows,expected) in zip(queries,tasks):
        db=sqlite3.connect(':memory:')
        db.execute(ddl)
        db.executemany(ins,rows)
        db.execute('PRAGMA query_only=ON')
        db.set_authorizer(lambda op,*_: sqlite3.SQLITE_OK if op in (sqlite3.SQLITE_READ,sqlite3.SQLITE_SELECT,sqlite3.SQLITE_FUNCTION,sqlite3.SQLITE_RECURSIVE) else sqlite3.SQLITE_DENY)
        db.set_progress_handler(lambda:1,500000)
        try:
            results.append(db.execute(q).fetchmany(len(expected)+1)==expected)
        except sqlite3.Error:
            results.append(False)
        db.close()
    print(model,mode,results,flush=True)

if __name__=='__main__':
    if sys.argv[1:]!=['--run']:
        sys.exit('Use --run for 4 live Codex calls with synthetic SQL requests and the fixed skill names')
    with concurrent.futures.ThreadPoolExecutor(2) as pool:
        list(pool.map(evaluate,[(m,k) for m in ['gpt-5.6-luna','gpt-6-luna'] for k in ['full','filtered']]))
