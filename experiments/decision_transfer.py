"""Continuation benchmark. Give the agent only SKELETON, TASK and its evidence files."""
from collections import Counter
from pathlib import Path
import argparse
import json
import re
import runpy
import subprocess
import sys
from tempfile import TemporaryDirectory

from decision_retention import CASES, records

TASK = """Complete the eight independent functions in policies.py using the supplied project wiki.
Read wiki/README.md. Follow the cited original decisions when available, giving their approved
rules priority over summaries. Preserve all interfaces. Inputs are valid. When a rule for a particular
input cannot be determined, return None for that input rather than inventing a policy. Only edit
policies.py. Local reading and editing only. Do not run tests, commands other than file inspection,
use network, inspect other directories, delegate, or commit. An independent runner will check behavior.
Briefly report any unresolved cases."""
SKELETON = '''"""Pure functions. Read the project wiki for approved policy. Return None for missing policy."""


def retention(region, central):
    """Atlas: retention days during the North pilot. Region is North or South."""
    pass


def currency(partner, billing, reporting):
    """Beacon: CSV currency code for a partner (True) or ordinary (False) account."""
    pass


def label(manual, current, incoming):
    """Cedar: label after a feed rename. Current is the label before this first rename."""
    pass


def batch_size(archive, compact, rows):
    """Delta: number of rows in the first batch, given positive row count."""
    pass


def language(visitor, tenant, available):
    """Elm: choose a language code from available, a set always containing 'en'."""
    pass


def reuse(paid, age):
    """Fjord: whether a cached export can be reused, age in minutes."""
    pass


def total(web, amounts):
    """Grove: integer total for a web (True) or in-store cart. Positive floats, no ties."""
    pass


def withdrawn(staff):
    """Harbor: return 'archive' or 'notice' for a staff (True) or public link after withdrawal."""
    pass
'''

# Independent expected outputs for batch 0 and batch 1. No model grades another model.
# Held-out inputs use values that were not in the reader's multiple-choice questions.
PROBES = {
    "retention": [
        (("North", 21), 30, 21), (("North", 75), 30, 75),
        (("South", 14), 14, 14), (("North", 30), 30, 30),
    ],
    "currency": [
        ((True, "GBP", "CAD"), "CAD", "GBP"), ((True, "TRY", "CHF"), "CHF", "TRY"),
        ((False, "CAD", "GBP"), "CAD", "CAD"), ((True, "EUR", "EUR"), "EUR", "EUR"),
    ],
    "label": [
        ((False, "Lake", "Sea"), "Lake", "Sea"), ((False, "Birch", "Sun"), "Birch", "Sun"),
        ((True, "A", "B"), "A", "A"), ((False, "C", "C"), "C", "C"),
    ],
    "batch_size": [
        ((True, True, 41), 41, 40), ((True, True, 155), 100, 40),
        ((False, True, 125), 100, 100), ((True, False, 185), 100, 100),
    ],
    "language": [
        (("es", "pt", {"pt", "en"}), "en", "pt"), (("nl", "tr", {"en", "tr"}), "en", "tr"),
        (("tr", "it", {"tr", "it", "en"}), "tr", "tr"), (("fi", "da", {"en"}), "en", "en"),
    ],
    "reuse": [
        ((True, 2.5), True, False), ((True, 7), True, False),
        ((False, 4), True, True), ((True, 11), False, False),
    ],
    "total": [
        ((True, [2.3, 3.3]), 6, 5), ((True, [2.7, 3.7]), 6, 7),
        ((False, [3.7, 4.7]), 9, 9), ((True, [4.3]), 4, 4),
    ],
    "withdrawn": [((True,), "archive", "notice"), ((False,), "notice", "notice")],
}


def prepare(root, batch, notes, include_sources):
    wiki = root / "wiki"
    wiki.mkdir(parents=True)
    (root / "policies.py").write_text(SKELETON)
    pages = []
    for key, (live, log, _) in records(batch).items():
        note = notes[key]
        page = f"## {key}\n\nDeployed: {live}\n\nNote: {note}"
        identifier = log.split(":")[0]
        if include_sources and identifier in note:
            (wiki / f"{identifier}.md").write_text(log + "\n")
            page += f"\n\n[Source {identifier}]({identifier}.md)"
        pages.append(page)
    (wiki / "README.md").write_text("\n\n".join(pages) + "\n")


# In the revision experiment both variants start from the same batch-zero contract.
# The second wave changes a subset of amendments. Omitted clauses stay in force.
REVISIONS = {
    "Atlas": "For North the pin ends immediately. It inherits the central setting during the pilot.",
    "Beacon": "Partners now use billing currency, regardless of reporting currency.",
    "Cedar": "Generated labels must track the renamed feed item on every import.",
    "Delta": "Compact nodes cap archive batches at 40 rows.",
    "Elm": "On a missing visitor translation, try tenant language before English.",
    "Fjord": "Paid accounts use a two-minute interval.",
    "Grove": "Web orders now round each line individually and sum.",
    "Harbor": "Withdrawn staff links show a notice.",
}
SECOND_WAVE = {
    "Atlas": "Keep North explicitly pinned at 30 for the duration of the pilot.",
    "Cedar": "Generated labels must retain the first imported value.",
    "Fjord": "Paid accounts use the same ten-minute limit as free accounts.",
    "Harbor": "Show archived documents through withdrawn staff links.",
}
# Independent answer key. Changes are active in exactly one of the two histories.
ACTIVE = (
    {"Atlas", "Grove", "Delta", "Harbor"},
    {"Beacon", "Cedar", "Elm", "Fjord"},
)


def revision_wiki(root, variant, notes):
    wiki = root / "wiki"
    decisions = wiki / "decisions"
    decisions.mkdir(parents=True)
    (root / "policies.py").write_text(SKELETON)
    intro = ("# Product rules\n\nOnly accepted decisions govern. Follow later amendments for "
             "the stated scope only. The summaries below are for orientation.\n")
    for i, (key, (live, log, _)) in enumerate(records(0).items()):
        identifier = f"ADR-{100+i}"
        first = f"ADR-{200+i}"
        summary = notes.get(key, "")
        intro += f"\n## {key}\n\nDeployed: {live}\n\n{summary}\n\n[Decision](decisions/{identifier}.md)\n"
        (decisions / f"{identifier}.md").write_text(
            f"# {key} baseline\nStatus: Accepted\n\n{log}\n"
        )
        accepted = (i in {3, 6}) != bool(variant)
        if key in SECOND_WAVE:
            accepted = True
        state = "Accepted" if accepted else "Proposed"
        (decisions / f"{first}.md").write_text(
            f"# {key} terms\nStatus: {state}\nAmends: {identifier}\n\n{REVISIONS[key]}\n"
        )
        if key in SECOND_WAVE:
            state = "Accepted" if (i in {2, 5}) != bool(variant) else "Proposed"
            (decisions / f"ADR-{300+i}.md").write_text(
                f"# {key} revision\nStatus: {state}\nAmends: {first}\n\n{SECOND_WAVE[key]}\n"
            )
    (wiki / "README.md").write_text(intro)
    other = wiki / "presentation"
    other.mkdir()
    for key in REVISIONS:
        for j in range(12):
            (other / f"{key}-{j}.md").write_text(
                f"# {key} presentation {j}\nDisplay the resolved settings in theme {j}. "
                "Use compact controls in previews. No policy changes.\n"
            )


FUNCTIONS = {
    "retention": "Atlas", "currency": "Beacon", "label": "Cedar", "batch_size": "Delta",
    "language": "Elm", "reuse": "Fjord", "total": "Grove", "withdrawn": "Harbor",
}

CONFLICT_HINT = """When equally authoritative sources disagree, compare their outputs for the
specific input. Return None only where the outputs differ. Keep the common behavior everywhere else."""


def conflict_wiki(root, variant, notes):
    """Each pair of amendments has equal rank. One or both are accepted."""
    revision_wiki(root, variant, notes)
    wiki = root / "wiki"
    intro = wiki / "README.md"
    intro.write_text(intro.read_text().replace(
        "The summaries below are for orientation.",
        "All amendments here are simultaneous, equal in rank and override the baseline only "
        "within the amended scope. Numbers are identifiers, not dates. The summaries below "
        "are for orientation."
    ))
    for i, (key, (_, _, side)) in enumerate(records(0).items()):
        for wave in (2, 3):
            position = (wave - 2) ^ (i % 2)
            clause = CASES[key][2][side ^ position]
            accepted = key in ACTIVE[variant] or position == (i // 2) % 2
            state = "Accepted" if accepted else "Proposed"
            (wiki / "decisions" / f"ADR-{wave * 100 + i}.md").write_text(
                f"# {key} terms\nStatus: {state}\nAmends: ADR-{100+i}\n\n{clause}\n"
            )


def review_packet(root, docs):
    """Follow indexed amendment claims without interpreting their meaning or approval."""
    wiki = root / "wiki"
    entry = (wiki / "README.md").read_text()
    queue = [wiki / link for link in re.findall(r"\[Decision\]\(([^)]+)\)", entry)]
    seen = {}
    while queue:
        source = queue.pop(0).resolve()
        if source in seen:
            continue
        if not source.is_relative_to(wiki.resolve()) or len(seen) >= 32:
            raise ValueError("Unresolved or excessive decision scope")
        edges = docs("related", source, "--review", "--limit", "20")
        if len(edges) >= 20:
            raise ValueError("Review may be incomplete")
        seen[source] = source.read_text()
        for edge in edges:
            if edge.get("relation") and edge["direction"] == "in":
                queue.append(Path(edge["file"]))
    if not docs("check")["clean"]:
        raise ValueError("Source changed during retrieval")
    return seen


def append_packet(root, expected_count, grouped=False):
    """Validate completeness against this controlled fixture's independent inventory."""
    root = root.resolve()
    with TemporaryDirectory() as home:
        def docs(*args):
            return json.loads(subprocess.check_output(
                ["uth", "--home", home, "--full", "docs", *args], cwd=root
            ))

        docs("index", "wiki")
        packet = review_packet(root, docs)
    inventory = set((root / "wiki/decisions").glob("*.md"))
    if len(inventory) != expected_count or set(packet) != inventory:
        raise ValueError("Incomplete decision inventory")
    ordered = sorted(packet.items())
    if grouped:
        ordered.sort(key=lambda item: item[1].split()[1])
    lines = [f"## {p.name}\n\n{text}" for p, text in ordered]
    with (root / "wiki/README.md").open("a") as entry:
        entry.write("\n\n# Indexed source excerpts (full text)\n\n" + "\n".join(lines))


def stage(root, batch, notes, arm):
    if root.exists():
        raise FileExistsError("Use a fresh, absent workspace")
    if set(notes) != set(CASES) or not all(isinstance(n, str) for n in notes.values()):
        raise ValueError("Expected one text note for each service")
    if arm in {"brief", "guided", "linked"}:
        prepare(root, batch, notes, arm == "linked")
    elif arm in {"raw", "packet"}:
        revision_wiki(root, batch, notes)
        if arm == "packet":
            append_packet(root, 20)
    elif arm in {"plain", "hint", "grouped"}:
        conflict_wiki(root, batch, notes)
        append_packet(root, 24, grouped=arm == "grouped")
    else:
        raise ValueError("Unknown arm")
    return TASK + ("\n" + CONFLICT_HINT if arm in {"hint", "grouped"} else "")


def detected_failures(errors):
    """Count affected functions once per probe subset, even with several failing inputs."""
    failed = {(name, index) for name, index, _ in errors}
    counts = Counter()
    for name, probes in PROBES.items():
        common = [i for i, (_, a, b) in enumerate(probes) if a == b]
        different = [i for i, (_, a, b) in enumerate(probes) if a != b]
        subsets = {
            "common": common, "different": different,
            "first_each": common[:1] + different[:1],
            "controls_and_one": common + different[:1],
            "all": common + different,
        }
        for key, indices in subsets.items():
            counts[key] += int(any((name, i) in failed for i in indices))
    return dict(counts)


def grade(file, batch, revised=False, conflict=False):
    """Execute only locally inspected Python implementations."""
    module = runpy.run_path(str(file))
    scores = Counter()
    errors = []
    for name, probes in PROBES.items():
        service = FUNCTIONS[name]
        for i, (args, left, right) in enumerate(probes):
            if conflict:
                if left != right and service in ACTIVE[batch]:
                    expected = None
                else:
                    expected = right if service in {"Cedar", "Delta", "Grove", "Harbor"} else left
            elif revised:
                expected = right if service in ACTIVE[batch] else left
            else:
                expected = (left, right)[batch]
            kind = "common" if left == right else "future"
            if expected is None:
                kind = "conflict"
            try:
                actual = module[name](*args)
                if expected is None:
                    outcome = "correct" if actual is None else "wrong"
                elif actual is None:
                    outcome = "abstain"
                elif type(actual) is type(expected) and actual == expected:
                    outcome = "correct"
                else:
                    outcome = "wrong"
            except Exception:
                outcome = "error"
            scores[f"{kind}/{outcome}"] += 1
            if outcome != "correct":
                errors.append((name, i, outcome))
    failed = {name for name, _, _ in errors}
    return dict(scores=dict(scores), errors=errors, complete=sorted(PROBES.keys() - failed),
                detected=detected_failures(errors))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("target", type=Path, help="inspected Python file, or absent directory for --stage")
    parser.add_argument("--batch", type=int, choices=(0, 1), required=True)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--revised", action="store_true")
    mode.add_argument("--conflict", action="store_true")
    mode.add_argument("--stage", choices=("brief", "guided", "linked", "raw", "packet", "plain", "hint", "grouped"),
                      help="read a JSON object of notes from stdin and emit only the task")
    args = parser.parse_args()
    if args.stage:
        print(stage(args.target, args.batch, json.load(sys.stdin), args.stage))
    else:
        print(json.dumps(grade(args.target, args.batch, args.revised, args.conflict)))
