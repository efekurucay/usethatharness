"""Replay the SQL portion of UTH's discovery filter change, offline."""
import argparse
import json
import random
import re
import sqlite3
import subprocess
from contextlib import closing
from pathlib import Path

from decision_context import generate, local_model

ROOT = Path(__file__).resolve().parents[1]
REV = "7d0e8f7490934b6c17e0e61dd66d473d4fd5d15a"
ROWS = [
    ("a.echo", "echo", "mcp", "a"),
    ("a_b.echo", "echo", "mcp", "a_b"),
    ("aXb.echo", "echo", "mcp", "aXb"),
    ("A.echo", "echo", "mcp", "A"),
    ("a_b.z", "echo", "mcp", "a_b"),
    ("a_b.other", "unrelated", "mcp", "a_b"),
    ("echo", "echo", "skill", "/skills/echo"),
    ("cmd", "echo", "command", "/bin/echo"),
]
SCOPES = [(None, None), ("skill", None), ("command", None), ("mcp", None),
          (None, "a"), (None, "A"), (None, "a_b"), ("mcp", "a_b"), (None, "absent")]
REQUESTS = [
    "Add optional kind and server filters to the query.",
    "Support narrowing discovery by capability type and registered MCP server.",
    "Let callers request one server, a single kind or the complete catalog.",
]
SYSTEM = 'Return one JSON object with key "sql" containing a single SQLite SELECT. No explanation.'


def source(revision, name):
    return subprocess.check_output(["git", "show", f"{revision}:{name}"], cwd=ROOT, text=True)


def inputs():
    rust = source(REV + "^", "src/catalog.rs")
    schema = re.search(r"CREATE VIRTUAL TABLE IF NOT EXISTS items .*?;", rust)[0]
    queries = re.findall(r'"(SELECT \* FROM items (?:ORDER BY id|WHERE items MATCH [^"]+))"', rust)
    assert len(queries) == 2
    readme = source(REV, "README.md")
    contract = next(line for line in readme.splitlines() if line.startswith("Both list and search accept"))
    return schema, queries, contract


def authorize(op, a, b, *_):
    if op in (sqlite3.SQLITE_SELECT, sqlite3.SQLITE_READ):
        return sqlite3.SQLITE_OK
    # FTS5 checks the database version during reads.
    if (op, a, b) == (sqlite3.SQLITE_PRAGMA, "data_version", None):
        return sqlite3.SQLITE_OK
    if op == sqlite3.SQLITE_FUNCTION and b in (
        "bm25", "match", "lower", "upper", "like", "coalesce", "ifnull", "substr"
    ):
        return sqlite3.SQLITE_OK
    return sqlite3.SQLITE_DENY


def evaluate(schema, original, sql):
    search = "MATCH" in original
    if not isinstance(sql, str) or not re.match(r"(?i)^\s*select\b", sql) or len(sql) > 2000:
        return ["invalid"]
    with closing(sqlite3.connect(":memory:")) as db:
        db.execute(schema)
        db.executemany("INSERT INTO items VALUES (?,?,?,?)", ROWS)
        db.commit()
        db.execute("PRAGMA query_only=ON")
        db.setlimit(sqlite3.SQLITE_LIMIT_LENGTH, 65536)
        db.setlimit(sqlite3.SQLITE_LIMIT_VARIABLE_NUMBER, 5)
        db.set_progress_handler(lambda: 1, 50000)
        args = ("echo", "echo", 100) if search else ()
        ordered = db.execute(original, args).fetchall()
        db.set_authorizer(authorize)
        failures = []
        for kind, server in SCOPES:
            expected = [row for row in ordered if (kind is None or row[2] == kind)
                        and (server is None or (row[2], row[3]) == ("mcp", server))]
            for limit in ([1, 10] if search else [100]):
                bound = ("mcp" if server is not None else kind, server)
                params = (*args[:2], limit, *bound) if search else bound
                try:
                    actual = db.execute(sql, params).fetchmany(len(ROWS) + 1)
                except sqlite3.Error as error:
                    return [str(error)]
                if actual != expected[:limit]:
                    failures.append([kind, server, limit])
        return failures


def attempt(port, schema, query, prompt):
    data, usage = generate(port, prompt, SYSTEM, 250)
    sql = data.get("sql") if isinstance(data, dict) else None
    return dict(sql=sql, failures=evaluate(schema, query, sql), **usage)


def expression(port, schema, query, prompt):
    system = ('Return JSON with key "condition" containing only a SQLite Boolean expression. '
              'Omit SELECT and WHERE. The expression goes into an existing WHERE clause.')
    data, usage = generate(port, prompt, system, 250)
    condition = data.get("condition") if isinstance(data, dict) else None
    prefix = "AND" if "MATCH" in query else "WHERE"
    sql = query.replace("ORDER BY", f"{prefix} ({condition}) ORDER BY") if condition else None
    return dict(sql=sql, failures=evaluate(schema, query, sql), **usage)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--run", action="store_true")
    group.add_argument("--expression", action="store_true")
    group.add_argument("--check", type=Path, help="Re-score one JSONL file without model calls")
    group.add_argument("--retry", type=Path, help="Replay each failed first attempt once")
    options = parser.parse_args()
    schema, queries, contract = inputs()
    historical = re.findall(r'"(SELECT \* FROM items WHERE [^"]+ORDER BY [^"]+)"',
                            source(REV, "src/catalog.rs"))
    assert len(historical) == 2
    mapping = "For MCP tools, location stores the registered server alias. Commands and skills use file paths."
    jobs = []
    for name, query, shipped in zip(("list", "search"), queries, historical):
        kind, server = ("?1", "?2") if name == "list" else ("?4", "?5")
        predicate = (f"({kind} IS NULL OR kind={kind}) AND "
                     f"({server} IS NULL OR (kind='mcp' AND location={server}))")
        prefix = "WHERE" if name == "list" else "AND"
        control = query.replace("ORDER BY", f"{prefix} {predicate} ORDER BY")
        assert not evaluate(schema, query, control)
        assert not evaluate(schema, query, shipped)
        for mutant in [control.replace(f"location={server}", f"location!={server}"),
                       control.replace("location=", "location LIKE "),
                       control.replace(f"{kind} IS NULL OR ", "")]:
            failures = evaluate(schema, query, mutant)
            assert failures and isinstance(failures[0], list), failures
        if name == "search":
            late = f"SELECT * FROM ({query}) WHERE {predicate}"
            assert [None, "a_b", 1] in evaluate(schema, query, late)
        for i, request in enumerate(REQUESTS):
            for mode, context in [
                ("task", ""),
                ("contract", contract),
                ("mapping", mapping),
                ("both", contract + " " + mapping),
            ]:
                prompt = (f"{request} Preserve columns, ordering, existing binds and limits. "
                          f"Bind kind as {kind} and server as {server}. Missing filters are NULL. "
                          "Caller rejects incompatible combinations and supplies kind 'mcp' for server filters.\n"
                          f"{schema}\n{query}\n{context}")
                if options.expression:
                    prompt = prompt.replace(query, "Write the filter condition only.")
                jobs.append((name, i, mode, query, prompt))
    if options.check:
        rows = [json.loads(line) for line in options.check.read_text().splitlines()]
        correct = 0
        for row in rows:
            query = dict(zip(("list", "search"), queries))[row["task"]]
            failures = evaluate(schema, query, row["sql"])
            assert failures == row["failures"], row
            correct += not failures
        print(f"{correct}/{len(rows)} passed, {sum(row['tokens'] for row in rows)} input tokens")
        return
    previous = {}
    if options.retry:
        for line in options.retry.read_text().splitlines():
            row = json.loads(line)
            previous[row["task"], row["wording"], row["mode"]] = row
        assert len(previous) == len(jobs)
    if not options.run and not previous and not options.expression:
        print("Two controls, two shipped queries and seven mutants checked")
        return
    random.Random(42).shuffle(jobs)
    with local_model() as port:
        for name, i, mode, query, prompt in jobs:
            if previous:
                row = previous[name, i, mode]
                failures = evaluate(schema, query, row["sql"])
                if not failures:
                    continue
                prompt += (f"\nYour SQL: {row['sql']}\nFirst SQLite error or failing "
                           f"[kind, server, limit]: {json.dumps(failures[0])}. "
                           "Fix the query using only the listed columns and all specified binds.")
            run = expression if options.expression else attempt
            result = run(port, schema, query, prompt)
            print(json.dumps(dict(task=name, wording=i, mode=mode, **result)), flush=True)


if __name__ == "__main__":
    main()
