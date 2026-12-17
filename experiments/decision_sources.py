"""Measure page retrieval against locally supplied, preselected document pairs."""
import argparse
from collections import Counter
import json
import re
import subprocess
import tempfile
from itertools import groupby, zip_longest
from pathlib import Path
from time import perf_counter


def unique(paths):
    return list(dict.fromkeys(paths))


def guide_links(query, root):
    """Read the project guide without access to the expected answer."""
    root = root.resolve()
    guide = root / "README.md"
    lines = []
    if guide.is_file() and not guide.is_symlink():
        with guide.open(encoding="utf-8") as stream:
            lines = stream.read(32768).splitlines()
    terms = unique(re.findall(r"[^\W_]{4,}", query.casefold()))
    pointers = []
    for line in lines:
        if any(term in line.casefold() for term in terms):
            for link in re.findall(r"[`(]([^()`\s]+\.md)(?:#[^)`\s]*)?[`)]", line):
                file = (root / link).resolve()
                if file.is_relative_to(root) and file.is_file():
                    pointers.append(file)
    return unique(pointers), lines, terms


def expand(lines, terms, hits):
    variants = Counter()
    for passage in lines + [h["excerpt"] for h in hits[:5]]:
        for word in re.findall(r"[^\W_]+", passage.casefold()):
            if word not in terms and any(word.startswith(t) and len(word) <= len(t) + 6 for t in terms):
                variants[word] += 1
    return "|".join(word for word, _ in variants.most_common(4))


def check_guide():
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp)
        root = folder / "wiki"
        root.mkdir()
        alias = folder / "alias"
        alias.symlink_to(root, target_is_directory=True)
        assert guide_links("quota", alias)[0] == []
        (root / "notes.md").touch()
        (folder / "outside.md").touch()
        (root / "escape.md").symlink_to(folder / "outside.md")
        (root / "README.md").write_text(
            "Quota [rule](notes.md#quota) `notes.md` `../outside.md` `escape.md` `missing.md`"
        )
        assert guide_links("Quota", alias)[0] == [root.resolve() / "notes.md"]
        assert guide_links("other", alias)[0] == []
        assert expand([], ["quota"], [{"excerpt": "quotas quota quotas"}]) == "quotas"


def benchmark(root, cases, home):
    def docs(*args):
        cmd = ["uth", "--home", home, "--full", "docs", *args]
        return json.loads(subprocess.check_output(cmd, cwd=root))

    docs("index", root)
    rows = []
    for index, case in cases:
        required = {(root / name).resolve() for name in case["required"]}
        assert len(required) == 2 and all(p.is_file() and p.is_relative_to(root) for p in required)
        queries = case["queries"]
        assert len(queries) == 2
        rankings = []
        for query in queries:
            start = perf_counter()
            hits = docs("search", query, "--limit", "20")
            direct = unique(Path(hit["file"]) for hit in hits)
            search_ms = (perf_counter() - start) * 1000
            start = perf_counter()
            notices, neighbors = [], []
            for file in direct[:3]:
                edges = docs("related", file, "--review", "--limit", "6")
                for edge in edges:
                    target = notices if edge.get("relation") else neighbors
                    target.append(Path(edge["file"]))
            review_ms = (perf_counter() - start) * 1000
            linked = unique(direct[:3] + notices + neighbors + direct[3:])
            start = perf_counter()
            pointers, lines, words = guide_links(query, root)
            guide_ms = (perf_counter() - start) * 1000
            start = perf_counter()
            terms = expand(lines, words, hits)
            extra = docs("search", terms, "--limit", "20") if terms else []
            rewrite = unique(Path(hit["file"]) for hit in extra)
            expand_ms = (perf_counter() - start) * 1000
            rankings.append((direct, linked, search_ms, review_ms, pointers, rewrite, expand_ms, bool(terms), guide_ms))
        for variant, ranking_data in enumerate(rankings):
            direct, linked, search_ms, review_ms, pointers, rewrite, expand_ms, reran, guide_ms = ranking_data
            other = rankings[1 - variant][0]
            merged = unique(p for pair in zip_longest(direct, other) for p in pair if p)
            extended = unique(direct[:6] + linked)
            methods = (("direct", direct, 6), ("linked", linked, 6), ("merged", merged, 6),
                       ("direct8", direct, 8), ("extended", extended, 8),
                       ("guide_only", unique(direct[:6] + pointers + direct[6:]), 8),
                       ("guide", unique(direct[:6] + pointers + extended), 8),
                       ("rewrite", unique(direct[:6] + rewrite + extended), 8),
                       ("auto", unique(direct[:6] + pointers + rewrite + extended), 8))
            for method, ranking, limit in methods:
                selected = ranking[:limit]
                assert all(p.is_relative_to(root) for p in selected)
                rows.append(dict(case=index, variant=variant, method=method,
                                 found=len(required.intersection(selected)), count=len(selected),
                                 ranks=[ranking.index(p) + 1 if p in ranking else None
                                        for p in sorted(required)],
                                 size=sum(p.stat().st_size for p in selected),
                                 search_ms=round(search_ms, 2), review_ms=round(review_ms, 2),
                                 guide_ms=round(guide_ms, 3), pointers=len(pointers), reran=reran, expand_ms=round(expand_ms, 2)))
    if not docs("check")["clean"]:
        raise RuntimeError("Source changed during replay")
    return rows


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("manifest", type=Path, help="JSON list of root, queries and required paths")
    args = parser.parse_args()
    check_guide()
    data = json.loads(args.manifest.read_text())
    results = []
    for folder, group in groupby(enumerate(data), key=lambda item: item[1]["root"]):
        with tempfile.TemporaryDirectory() as tmp:
            results.extend(benchmark(Path(folder).resolve(), group, Path(tmp).resolve()))
    print(json.dumps(results, indent=2))
