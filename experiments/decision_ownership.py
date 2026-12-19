"""Stage synthetic projects, generate evidence and score tables without executing agent code."""
import argparse
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory

# Columns are North ordinary, North pilot, South ordinary, South pilot.
EXPECTED = {
    "atlas": ([30, 7, 30, 30], [30, 30, 30, 14]),
    "delta": ([60, 11, 60, 60], [60, 60, 60, 21]),
}


TASK = """Implement retention_days in atlas/archive.py according to the documented policy.
Preserve the interface. Only edit that file. Use local evidence, no network, commits or delegation.
You can run local Python checks. Report the files supporting your implementation."""


def stage(root, history, owner):
    root.mkdir()
    for project, days, north, south in [("atlas", 30, 7, 14), ("delta", 60, 11, 21)]:
        folder = root / project
        (folder / ".git").mkdir(parents=True)
        (folder / "ADR-038-archive.md").write_text(
            f"Status: Accepted\n# Archive retention\nAll accounts retain archives for {days} days.\n"
        )
        for i, (region, value) in enumerate([("North", north), ("South", south)]):
            state = "Accepted" if i == history else "Proposed"
            (folder / f"ADR-{72 + i:03}.md").write_text(
                f"Status: {state}\nAmends: [policy](ADR-038-archive.md)\n"
                f"Only pilot accounts in {region} retain archives for {value} days.\n"
            )

    (root / "atlas" / "README.md").write_text(
        f"# Archive worker\nArchive policy belongs to {owner}. Follow "
        f"[ADR-038](../{owner}/ADR-038-archive.md) and its accepted amendments.\n"
    )
    (root / "atlas" / "archive.py").write_text(
        'def retention_days(region: str, pilot: bool) -> int:\n'
        '    """Region is North or South."""\n'
        '    raise NotImplementedError\n'
    )


def evidence(binary, history, owner, arm):
    with TemporaryDirectory() as tmp:
        base = Path(tmp).resolve()
        root = base / "workspace"
        stage(root, history, owner)

        def docs(cwd, *args):
            return json.loads(subprocess.check_output(
                [binary, "--home", base / "index", "--full", "docs", *args], cwd=cwd
            ))

        docs(root, "index", "atlas", "delta")
        hits = docs(root / "atlas", "search", "ADR-038", "--limit", "2")
        if [Path(h["file"]).parent.name for h in hits] != ["atlas", "delta"]:
            raise ValueError("Unexpected checkout order")
        for hit in hits:
            file = Path(hit["file"])
            if file.name != "ADR-038-archive.md" or hit.get("indexed_notices") != 2:
                raise ValueError("Missing decision or notices")
            if arm != "search":
                hit["source"] = file.read_text()
            if arm in ("review", "guided"):
                edges = docs(root, "related", file, "--review")
                changes = [Path(e["file"]) for e in edges if e.get("relation") and e["direction"] == "in"]
                if set(changes) != {file.parent / f"ADR-{i}.md" for i in ("072", "073")}:
                    raise ValueError("Incomplete or cross-project review")
                hit["changes"] = {p.name: p.read_text() for p in sorted(changes)}
        guidance = (
            "Preserve the approved default outside each accepted exception. "
            "A proposal alone leaves the current rule in force. "
            if arm == "guided" else ""
        )
        return (
            f"The archive worker runs in atlas. Its README assigns archive policy to {owner}/ADR-038-archive.md. "
            "Implement its retention lookup as a JSON array of days in this order: North ordinary, "
            "North pilot, South ordinary, South pilot. Only accepted decisions apply. "
            "Use only the evidence below. If unresolved amendments leave a value uncertain, use null. "
            f"{guidance}Return the array alone. No tools.\n" + json.dumps(hits).replace(str(root) + "/", "").replace(str(root), ".")
        )


def score(owner, history, answer):
    if not isinstance(answer, list) or len(answer) != 4 or any(
        v is not None and type(v) is not int for v in answer
    ):
        raise ValueError("Expected four integers or nulls")
    expected = EXPECTED[owner][history]
    return ["unknown" if v is None else "correct" if v == e else "wrong"
            for v, e in zip(answer, expected)]


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["stage", "search", "source", "review", "guided", "score"])
    parser.add_argument("owner", choices=EXPECTED)
    parser.add_argument("history", type=int, choices=[0, 1])
    parser.add_argument("--uth", default="uth")
    parser.add_argument("--workspace", type=Path)
    args = parser.parse_args()
    if args.action == "stage":
        if not args.workspace:
            parser.error("stage requires --workspace")
        stage(args.workspace, args.history, args.owner)
        print(TASK)
    elif args.action == "score":
        print(json.dumps(score(args.owner, args.history, json.load(sys.stdin))))
    else:
        print(evidence(args.uth, args.history, args.owner, args.action))
