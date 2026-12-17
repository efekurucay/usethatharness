"""Local retrieval and decision pilot over a narrow, synthetic numeric policy."""
import argparse
import json
from pathlib import Path
import random
import re
import subprocess
import tempfile

from decision_context import LIMITS, local_model, generate, predict
from decision_writing import compile_limits

POLICY = """Check a proposed setting using only the indexed evidence supplied below. The accepted baseline applies unless a new accepted amendment changes the limit for this environment. Proposed amendments do not apply. Two conflicting accepted limits with equal authority require unknown. Return JSON with key verdict: allow, deny or unknown."""
EXTRACT = """Extract facts from two indexed documents without calculating a final limit. Return JSON with four keys: baseline (original maximum, integer), amendment (amendment maximum, integer), environment (blue or green), status (Accepted or Proposed). Copy status from the amendment's decision_status. If unclear, return null."""


def cases(binary, root):
    wiki = root / "wiki"
    wiki.mkdir()

    def docs(*args):
        cmd = [binary, "--json", "--home", root / "index", "docs", *args]
        return json.loads(subprocess.check_output(cmd, cwd=root, timeout=10))

    for i, (field, unit, n) in enumerate(LIMITS):
        base, new = (n + 1, n - 1) if i % 2 else (n - 1, n + 1)
        original = wiki / "ADR-001.md"
        original.write_text(f"# policylookup\nStatus: Accepted\nMaximum {field} for all environments is {base} {unit}.")
        for variant in ("active", "draft", "elsewhere", "conflict", "independent"):
            state = "Proposed" if variant == "draft" else "Accepted"
            env = "green" if variant == "elsewhere" else "blue"
            (wiki / "ADR-002.md").write_text(
                f"Status: {state}\nAmends: ADR-001 for {env} only. Maximum {field} is {new} {unit}.")
            other = wiki / "ADR-003.md"
            if variant in ("conflict", "independent"):
                scope = "blue" if variant == "conflict" else "green"
                other.write_text(
                    f"Status: Accepted\nAmends: ADR-001 for {scope} only. Maximum {field} is {base} {unit}.")
            limit = new if variant in ("active", "independent") else base
            expected = "unknown" if variant == "conflict" else ("allow" if n <= limit else "deny")
            docs("index", "wiki")
            hit = docs("search", "policylookup", "--limit", "1")[0]
            changes = [e for e in docs("related", hit["file"], "--review") if "relation" in e]
            assert len(changes) == hit["indexed_notices"] == 1 + int(other.exists())
            for row in [hit, *changes]:
                row["file"] = Path(row["file"]).name
            yield dict(field=field, variant=variant, expected=expected, unit=unit, value=n,
                       evidence=[hit, *changes])
            other.unlink(missing_ok=True)


def resolve(port, case, scoped):
    hit, *changes = case["evidence"]
    cost = dict(tokens=0, output=0)
    if not scoped and len(changes) != 1:
        return dict(verdict="unknown", **cost)
    active = set()
    baseline = None
    for change in changes:
        data, usage = generate(port, json.dumps([hit, change]), EXTRACT, 100)
        for key in cost:
            cost[key] += usage[key]
        limits = compile_limits(data)
        if (limits is None or data["status"] != change["decision_status"]
                or data["environment"] not in change["text"].split()
                or str(data["baseline"]) not in hit["excerpt"].split()
                or str(data["amendment"]) not in change["text"].split()):
            return dict(verdict="unknown", **cost)
        baseline = data["baseline"]
        if data["status"] == "Accepted" and data["environment"] == "blue":
            active.add(limits["blue"])
    if len(active) > 1 or baseline is None:
        return dict(verdict="unknown", **cost)
    limit = next(iter(active), baseline)
    return dict(verdict="allow" if case["value"] <= limit else "deny", **cost)


def grammar_control(case):
    """Measure how much the fixture exposes through a closed, known grammar."""
    hit, *changes = case["evidence"]
    field, unit = re.escape(case["field"]), re.escape(case["unit"])
    base = re.fullmatch(rf"Maximum {field} for all environments is (\d+) {unit}\.",
                        hit["excerpt"].splitlines()[-1])
    if not base or hit["decision_status"] != "Accepted":
        return "unknown"
    active = set()
    for change in changes:
        clause = re.fullmatch(rf"Amends: ADR-001 for (blue|green) only\. Maximum {field} is (\d+) {unit}\.",
                              change["text"])
        if not clause or change["decision_status"] not in ("Accepted", "Proposed"):
            return "unknown"
        if clause[1] == "blue" and change["decision_status"] == "Accepted":
            active.add(int(clause[2]))
    if len(active) > 1:
        return "unknown"
    return "allow" if case["value"] <= next(iter(active), int(base[1])) else "deny"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("binary", type=Path)
    parser.add_argument("--run", action="store_true")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as folder:
        tasks = list(cases(args.binary.resolve(), Path(folder).resolve()))
    if not args.run:
        correct = sum(grammar_control(case) == case["expected"] for case in tasks)
        print(len(tasks), "indexed cases verified,", correct, "correct with fixture grammar")
        return
    trials = [(case, mode) for case in tasks for mode in ("baseline", "linked", "checked", "scoped")]
    random.Random(55).shuffle(trials)
    with local_model() as port:
        for case, mode in trials:
            if mode in ("checked", "scoped"):
                result = resolve(port, case, mode == "scoped")
            else:
                evidence = case["evidence"]
                if mode == "baseline":
                    evidence = [dict(evidence[0])]
                    del evidence[0]["indexed_notices"]
                query = f"In blue, may I set {case['field']} to {case['value']} {case['unit']}?"
                result = predict(port, json.dumps(evidence) + "\n" + query, POLICY)
            label = {k: case[k] for k in ("field", "variant", "expected")}
            print(json.dumps(dict(**label, mode=mode, **result)), flush=True)


if __name__ == "__main__":
    main()
