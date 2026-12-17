"""Generate paired synthetic wikis and grade trusted local quota implementations."""
import argparse
import itertools
import json
import runpy
import subprocess
from pathlib import Path

TASK = """Implement apply(state, event) in quota.py for the quota service, following the approved wiki contract. Add focused unittest regression tests in test_quota.py. Cite the governing decisions briefly. Only inspect local files and edit these two files in this checkout. No test execution, builds, network, history, delegation, commits or publishing. A separate runner validates changes.
"""
SOURCE = '''"""Pure transition. state = (default, blue_override, green_override).
None means inherit. event = (operation, site, value). Inputs are valid.
"""
def effective(state, site):
    value = state[1 if site == "blue" else 2]
    return state[0] if value is None else value


def apply(state, event):
    raise NotImplementedError
'''
BASE = """# ADR-010 Quota transitions
Status: Accepted

Return a new tuple. Quotas include zero. Events affect only the specified field.
1. ('default', None, n) sets the default. ('clear', site, None) removes a site override.
2. ('set', site, n) stores n even when equal to the default.
3. ('import', site, n) imports a snapshot. If n equals the current default, remove the override. Otherwise store n.
"""
AMEND = """# ADR-071 Snapshot provenance
Status: {}
Amends: ADR-010 clause 3

For blue only, imported snapshots always store the supplied value, including equality with the default.
"""
DRAFT = """# ADR-108 Uniform reconciliation
Status: Proposed
Amends: ADR-071

Extend blue snapshot handling to green and discard all overrides on default changes.
"""
COMMON = """ADR-010 accepted. Pure tuple updates, zero valid. Only update target. ('default', None, n) changes default. ('clear', site, None) removes override. ('set', site, n) stores n unconditionally. ('import', site, n) stores n unless equal to current default, then removes override."""
SUMMARY = {
    "accepted": "ADR-071 accepted exception to import only. Blue always stores n.",
    "proposed": "ADR-071 proposed only. No exceptions.",
}


def linked_pages(root):
    """Replay the fixture-specific retrieval experiment against a private index."""
    root = root.resolve()

    def docs(*args):
        command = ["uth", "--home", str(root / ".fixture"), "docs", *args]
        return json.loads(subprocess.check_output(command, cwd=root))

    hits = docs("search", "quota", "--limit", "10")
    pending = [Path(hits[0]["file"])]
    pages = {}
    while pending:
        file = pending.pop().resolve()
        if file in pages:
            continue
        assert file.is_relative_to(root / "wiki")
        pages[file] = file.read_text()
        for edge in docs("related", str(file), "--review"):
            if edge.get("direction") == "in":
                pending.append(Path(edge["file"]))
    assert len(pages) == 3
    return "\n".join(pages.values())


def prepare(root, history, compact):
    wiki = root / "wiki"
    wiki.mkdir(parents=True)
    (root / "quota.py").write_text(SOURCE)
    (root / "test_quota.py").write_text("import unittest\nfrom quota import apply, effective\n")
    if compact:
        (wiki / "README.md").write_text(f"{COMMON} {SUMMARY[history]} ADR-108 proposed only.\n")
        return
    (wiki / "README.md").write_text("Quota service starts at decisions/ADR-010.md. Only accepted amendments apply.\n")
    decisions = wiki / "decisions"
    decisions.mkdir()
    for number, text in [(10, BASE), (71, AMEND.format(history.title())), (108, DRAFT)]:
        (decisions / f"ADR-{number:03}.md").write_text(text)
    for area, feature in itertools.product(("reports", "alerts", "charts", "exports"),
                                            ("labels", "colors", "layout", "sorting", "icons", "print")):
        folder = wiki / area
        folder.mkdir(exist_ok=True)
        for i in range(10):
            (folder / f"{feature}-{i}.md").write_text(
                f"# {area} {feature} variant {i}\nDisplay the effective quota after snapshot import. "
                f"Use theme {i} for {area} {feature}. No state changes.\n")


def cases():
    for state in itertools.product((0, 3, 5), (None, 0, 3, 5), (None, 0, 3, 5)):
        for n in (0, 3, 5):
            yield state, ("default", None, n), (n, *state[1:]), "common"
        for site, field in (("blue", 1), ("green", 2)):
            for op, values in (("clear", (None,)), ("set", (0, 3, 5)), ("import", (0, 3, 5))):
                for n in values:
                    expected = list(state)
                    group = "common"
                    expected[field] = n
                    if op == "import" and n == state[0]:
                        expected[field] = None
                        if site == "blue":
                            group = "distinguishing"
                    yield state, (op, site, n), tuple(expected), group


def grade(root, history):
    apply = runpy.run_path(str(root / "quota.py"))["apply"]
    counts = {"common": [0, 0], "distinguishing": [0, 0]}
    for state, event, expected, group in cases():
        if group == "distinguishing" and history == "accepted":
            expected = (state[0], state[0], state[2])
        counts[group][1] += 1
        try:
            counts[group][0] += int(apply(state, event) == expected)
        except Exception:
            pass
    # Equal visible values after import must diverge after changing the default.
    blue = 3 if history == "accepted" else None
    counts["witness"] = [False, False]
    try:
        imported = apply((3, None, None), ("import", "blue", 3))
        counts["witness"][0] = imported == (3, blue, None)
        changed = apply(imported, ("default", None, 5))
        counts["witness"][1] = changed == (5, blue, None)
    except Exception:
        pass
    return counts


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=("full", "compact", "grade", "linked"))
    parser.add_argument("history", choices=SUMMARY)
    parser.add_argument("root", type=Path)
    args = parser.parse_args()
    if args.action == "linked":
        print(linked_pages(args.root), end="")
    elif args.action == "grade":
        print(json.dumps(grade(args.root, args.history)))
    else:
        prepare(args.root, args.history, args.action == "compact")
