"""Probe passage isolation and repeated-document search cost in a temporary wiki."""
import argparse
import json
from pathlib import Path
from statistics import median
import subprocess
from tempfile import TemporaryDirectory
from time import perf_counter


def run(uth, repeats):
    with TemporaryDirectory() as tmp:
        root = Path(tmp).resolve()
        wiki = root / "wiki"
        wiki.mkdir()

        def docs(*args):
            command = [uth, "--home", root / "state", "--full", "docs", *args]
            return json.loads(subprocess.check_output(command, cwd=root))

        policy = wiki / "policy.md"
        policy.write_text("# Quota\n" + "x" * 2800 + "\nApproved limit 5\n# Proposal\nQuota limit 9\n")
        docs("index", "wiki")
        rows = docs("search", "quota")
        assert sorted(row["line"] for row in rows) == [1, 3, 5], rows
        assert next(row["excerpt"] for row in rows if row["line"] == 3) == "Approved limit 5"
        policy.write_text("x" * 2798 + "\nApproved quota:\n22 per account.\n# Future\nProposed limit 26.")
        docs("refresh")
        row, = docs("search", "quota")
        assert row["line"] == 2 and row["excerpt"] == "Approved quota:\n22 per account."
        policy.unlink()

        results = []
        for count in (1, 2, 20):
            for j in range(count):
                chapters = []
                for i in range(j, 20, count):
                    chapters.append(f"# chapter {i}\n" + "Line of ordinary text in this section.\n" * 1700
                                    + f"Reference word anchorcode {i} " + "word " * i + "\n")
                (wiki / f"ADR-{j}.md").write_text("".join(chapters))
            docs("index", "wiki")
            ranked = docs("search", "anchorcode", "--limit", "20")
            assert len(ranked) == 20
            seen = set()
            for hit in ranked:
                text = hit["excerpt"]
                assert "\n" not in text and text.startswith("Reference word anchorcode "), hit
                chapter = int(text.split()[3])
                assert Path(hit["file"]).name == f"ADR-{chapter % count}.md"
                assert hit["line"] == (chapter // count + 1) * 1702
                seen.add(chapter)
            assert seen == set(range(20))
            for limit in (1, 3, 20):
                times = []
                for _ in range(repeats):
                    start = perf_counter()
                    hits = docs("search", "anchorcode", "--limit", str(limit))
                    times.append(1000 * (perf_counter() - start))
                    assert hits == ranked[:limit]
                results.append(dict(files=count, limit=limit, median_ms=round(median(times), 2)))
        return results


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--uth", default="uth", help="executable name or absolute path")
    parser.add_argument("--repeats", type=int, default=5)
    args = parser.parse_args()
    if args.repeats < 1:
        parser.error("repeats must be positive")
    print(json.dumps(run(args.uth, args.repeats), indent=2))
