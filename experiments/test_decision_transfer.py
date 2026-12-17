"""Run with python3 -B experiments/test_decision_transfer.py and uth on PATH."""
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from decision_transfer import (
    ACTIVE, CASES, FUNCTIONS, PROBES, SKELETON, append_packet, grade,
    detected_failures, prepare, records, review_packet, revision_wiki, stage,
)


class TransferTests(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name).resolve() / "project"
        self.wiki = self.root / "wiki"
        self.notes = {k: log.split(":")[0] for k, (_, log, _) in records(0).items()}

    def test_opposite_contract_passes_controls_but_fails_every_distinguishing_probe(self):
        # Derive results from policy semantics independently of the literal probe table.
        self.root.mkdir()
        file = self.root / "reference.py"
        for batch in (0, 1):
            file.write_text(f"second = {bool(batch)}\n" + """
from decimal import Decimal

def retention(region, central):
    return central if region == 'South' or second else 30

def currency(partner, billing, reporting):
    return billing if not partner or second else reporting

def label(manual, current, incoming):
    return incoming if second and not manual else current

def batch_size(archive, compact, rows):
    return min(rows, 40 if archive and compact and second else 100)

def language(visitor, tenant, available):
    order = [visitor, tenant, 'en'] if second else [visitor, 'en']
    return next(x for x in order if x in available)

def reuse(paid, age):
    return age < (2 if paid and second else 10)

def total(web, amounts):
    numbers = [Decimal(str(x)) for x in amounts]
    if web and not second:
        return round(sum(numbers))
    return sum(round(x) for x in numbers)

def withdrawn(staff):
    return 'archive' if staff and not second else 'notice'
""")
            self.assertEqual(grade(file, batch)["scores"], {"future/correct": 15, "common/correct": 15})
            opposite = grade(file, 1 - batch)
            self.assertEqual(opposite["scores"], {"future/wrong": 15, "common/correct": 15})
            self.assertEqual(opposite["complete"], [])
            self.assertEqual(opposite["detected"]["different"], 8)
            self.assertEqual(opposite["detected"]["common"], 0)

    def test_same_evidence_except_cited_sources(self):
        self.notes["Atlas"] = "No citation"
        prepare(self.root, 0, self.notes, True)
        self.assertEqual(len(list(self.wiki.glob("*.md"))), 8)
        self.assertFalse((self.wiki / "S12.md").exists())
        self.assertEqual((self.root / "policies.py").read_text(), SKELETON)
        with self.assertRaises(FileExistsError):
            stage(self.root, 0, self.notes, "packet")

    def test_revision_answer_key_matches_accepted_chains(self):
        self.assertEqual(set(PROBES), set(FUNCTIONS))
        self.assertEqual(set(FUNCTIONS.values()), set(CASES))
        for variant in (0, 1):
            root = self.root / str(variant)
            stage(root, variant, self.notes, "packet")
            wiki = root / "wiki"
            text = (wiki / "README.md").read_text()
            self.assertEqual(text.count("## ADR-"), 20)
            self.assertNotIn("presentation 0", text)
            changed = set()
            for i, key in enumerate(CASES):
                first = wiki / "decisions" / f"ADR-{200+i}.md"
                second = wiki / "decisions" / f"ADR-{300+i}.md"
                if "Status: Accepted" in first.read_text() and not (
                    second.exists() and "Status: Accepted" in second.read_text()
                ):
                    changed.add(key)
            self.assertEqual(changed, ACTIVE[variant])

    def test_clean_index_does_not_imply_complete_retrieval(self):
        revision_wiki(self.root, 0, self.notes)
        amendment = self.wiki / "decisions/ADR-302.md"
        amendment.write_text(amendment.read_text().replace("Amends: ADR-202", ""))
        with self.assertRaisesRegex(ValueError, "Incomplete decision inventory"):
            append_packet(self.root, 20)
        self.assertNotIn("Indexed source excerpts", (self.wiki / "README.md").read_text())

    def test_stale_or_truncated_packet_cannot_pass(self):
        revision_wiki(self.root, 1, self.notes)
        for size, error in ((0, "Source changed"), (20, "Review may be incomplete")):
            def docs(command, *args):
                return {"clean": False} if command == "check" else [{}] * size
            with self.assertRaisesRegex(ValueError, error):
                review_packet(self.root, docs)

    def test_link_may_not_escape_wiki(self):
        revision_wiki(self.root, 1, self.notes)
        (self.wiki / "README.md").write_text("[Decision](../policies.py)")
        with self.assertRaisesRegex(ValueError, "scope"):
            review_packet(self.root, lambda *args: self.fail("unexpected read"))

    def test_probe_subsets_count_functions_once(self):
        errors = [("retention", 0, "wrong"), ("retention", 1, "wrong"),
                  ("reuse", 3, "abstain"), ("currency", 1, "wrong")]
        self.assertEqual(detected_failures(errors), {
            "common": 1, "different": 2, "first_each": 1,
            "controls_and_one": 2, "all": 3,
        })

    def test_grader_checks_untouched_inputs_and_exact_types(self):
        self.root.mkdir()
        file = self.root / "policies.py"
        file.write_text(SKELETON + """
def retention(region, central):
    if region == 'South' or central == 30:
        return central
    return None

def reuse(paid, age):
    return int(age < 10)
""")
        result = grade(file, 0, conflict=True)
        self.assertEqual(result["complete"], ["retention"])
        self.assertIn(("reuse", 0, "wrong"), result["errors"])
        self.assertEqual(grade(file, 1, conflict=True)["complete"], [])

    def test_grouping_changes_only_order(self):
        original, grouped = self.root / "one", self.root / "two"
        self.assertEqual(stage(original, 1, self.notes, "hint"), stage(grouped, 1, self.notes, "grouped"))
        def blocks(root):
            return (root / "wiki/README.md").read_text().strip().split("\n## ADR-")
        a, b = blocks(original), blocks(grouped)
        self.assertEqual(a[0], b[0])
        self.assertCountEqual([x.strip() for x in a[1:]], [x.strip() for x in b[1:]])
        self.assertEqual([x[:3] for x in b[1:4]], ["100", "200", "300"])
        self.assertIn("Status: Accepted", (original / "wiki/decisions/ADR-205.md").read_text())

    def test_conflict_abstention_only_on_divergent_inputs(self):
        for variant in (0, 1):
            root = self.root / str(variant)
            stage(root, variant, self.notes, "plain")
            decisions = root / "wiki/decisions"
            questions = 0
            for i, key in enumerate(CASES):
                accepted = []
                for wave in (200, 300):
                    text = (decisions / f"ADR-{wave+i}.md").read_text()
                    if "Status: Accepted" in text:
                        accepted.append(text.strip().splitlines()[-1])
                self.assertEqual(len(accepted), 2 if key in ACTIVE[variant] else 1)
                if len(accepted) == 2:
                    self.assertEqual(set(accepted), set(CASES[key][2]))
                    name = next(n for n, k in FUNCTIONS.items() if k == key)
                    questions += sum(a != b for _, a, b in PROBES[name])
                else:
                    expected = int(key in {"Cedar", "Delta", "Grove", "Harbor"})
                    self.assertIn(accepted[0], records(expected)[key][1])
            result = grade(root / "policies.py", variant, conflict=True)
            self.assertEqual(result["complete"], [])
            self.assertEqual(result["scores"], {
                "conflict/correct": questions, "future/abstain": 15 - questions,
                "common/abstain": 15,
            })


if __name__ == "__main__":
    unittest.main()
