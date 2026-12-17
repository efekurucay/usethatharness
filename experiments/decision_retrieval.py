"""Stress the three-page quota replay using isolated UTH indexes."""
import json
import re
import subprocess
import tempfile
from pathlib import Path
from time import perf_counter

from decision_histories import AMEND, linked_pages, prepare

REPLACEMENT = """# ADR-109 Snapshot reconciliation
Status: Accepted
Supersedes: ADR-071

The exception for blue is withdrawn. Apply ADR-010 clause 3 unchanged to both sites.
"""
SCENARIOS = (
    "clean", "decoy", "unlinked", "changed", "added", "deleted", "overflow",
    "substitution", "oversize", "empty", "nested",
)


def docs(root, *args):
    cmd = ["uth", "--home", str(root / ".fixture"), "--full", "docs", *args]
    return json.loads(subprocess.check_output(cmd, cwd=root, stderr=subprocess.PIPE))


def fixture(root, case):
    prepare(root, "accepted", False)
    folder = root / "wiki/decisions"
    amendment = folder / "ADR-071.md"
    if case == "decoy":
        (root / "wiki/quota.md").write_text("# Quota quota quota\nQuota display. Quota labels.\n")
    if case in ("unlinked", "substitution"):
        amendment.write_text(AMEND.format("Accepted").replace("Amends: ADR-010 clause 3", ""))
    if case == "substitution":
        for i in (81, 82):
            (folder / f"ADR-{i}.md").write_text(
                "# Display\nStatus: Proposed\nAmends: ADR-010 clause 1\n\nRename labels.\n")
    if case == "overflow":
        for i in range(120, 128):
            (folder / f"ADR-{i}.md").write_text(
                "# Export\nStatus: Proposed\nAmends: ADR-010 clause 2\n\nExport labels.\n")
    if case == "oversize":
        amendment.write_text(amendment.read_text() + "Detail. " * 3000)
    if case == "nested":
        (folder / "imports").mkdir()
        amendment.rename(folder / "imports" / amendment.name)
    docs(root, "index", "wiki")
    if case == "added":
        (folder / "ADR-109.md").write_text(REPLACEMENT)
    elif case == "changed":
        amendment.write_text(AMEND.format("Proposed"))
    elif case == "deleted":
        amendment.unlink()
    elif case == "empty":
        for file in folder.glob("*.md"):
            file.unlink()


def select(root, budget=6, max_bytes=16384):
    """The fixture's decision directory is a small, known authority boundary."""
    folder = root / "wiki/decisions"
    inventory = sorted(folder.rglob("*.md"))
    if not inventory or len(inventory) > budget:
        return "expand", []
    if sum(p.stat().st_size for p in inventory) > max_bytes:
        return "expand", []
    pages = [p.read_text() for p in inventory]
    references = set(re.findall(r"\bADR-\d+\b", "\n".join(pages)))
    if references - {p.stem for p in inventory}:
        return "expand", []
    return "source", pages


def run(root, case):
    fixture(root, case)

    try:
        pages = linked_pages(root)
    except subprocess.CalledProcessError:
        if case not in {"changed", "deleted", "empty"}:
            raise
        baseline = "blocked"
    except (AssertionError, IndexError):
        baseline = "blocked"
    else:
        baseline = "complete" if complete(root, pages) else "silent miss"
    started = perf_counter()
    drift = docs(root, "check")
    check_ms = (perf_counter() - started) * 1000
    started = perf_counter()
    mode, selected = select(root)
    read_ms = (perf_counter() - started) * 1000
    assert drift["clean"] == (case not in {"changed", "added", "deleted", "empty"})
    assert mode == ("expand" if case in {"overflow", "oversize", "deleted", "empty"} else "source")
    if mode == "source":
        assert complete(root, "\n".join(selected))
    if case == "decoy":
        hit = docs(root, "search", "quota", "--limit", "1")[0]
        assert Path(hit["file"]).name == "quota.md"
    expected = "blocked"
    if case in {"added", "substitution"}:
        expected = "silent miss"
    elif case in {"clean", "nested", "oversize"}:
        expected = "complete"
    assert baseline == expected, (case, baseline)
    return dict(case=case, baseline=baseline, clean=drift["clean"],
                mode=mode, pages=len(selected), check_ms=round(check_ms, 3), read_ms=round(read_ms, 3))


def complete(root, text):
    # Check exact current evidence, including the proposal. Extra pages are allowed.
    folder = root / "wiki/decisions"
    required = {"ADR-010", "ADR-071", "ADR-108", "ADR-109"}
    sources = [p for p in folder.rglob("*.md") if p.stem in required]
    return bool(sources) and all(p.read_text() in text for p in sources)


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("This experiment requires Python assertions")
    for scenario in SCENARIOS:
        with tempfile.TemporaryDirectory() as tmp:
            print(json.dumps(run(Path(tmp).resolve(), scenario)))
