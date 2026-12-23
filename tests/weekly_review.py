import datetime as dt
import importlib.util
import json
import subprocess
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("review", Path(__file__).resolve().parents[1] / "scripts/weekly_review.py")
review = importlib.util.module_from_spec(spec)
spec.loader.exec_module(review)


def week(end, errors=1):
    return dict(start=str(dt.date.fromisoformat(end) - review.WEEK), end=end,
                codex=dict(source_available=True, tool_errors=errors, tool_calls=100,
                           tool_results=100, sessions=3, user_turns=4, token_samples=0,
                           compactions=0, repeated_tool_errors=0, malformed_lines=0),
                claude=dict(source_available=False), uth=dict(complete=False))


class Digest(unittest.TestCase):
    def test_optional_preferences_show_only_active_days(self):
        row = week("2025-02-09")
        self.assertNotIn("tercih bildirildi", review.report([row], row["end"]))
        row["uth"]["preference_days"] = 2
        self.assertIn("2 ayrı günde tercih bildirildi", review.report([row], row["end"]))

    def test_cannot_infer_change_from_missing_or_partial_data(self):
        row = week("2025-02-09", 22)
        previous = week("2025-02-02")
        for weeks in [[row], [row, week("2025-01-26")]]:
            self.assertNotIn("**codex-errors**", review.report(weeks, row["end"]))
        previous["codex"]["malformed_lines"] = 1
        self.assertNotIn("**codex-errors**", review.report([previous, row], row["end"]))

    def test_diagnose_only_rising_error_components(self):
        a, b = week("2025-02-02", 10), week("2025-02-09", 30)
        a["codex"]["repeated_tool_errors"] = 4
        b["codex"]["tool_results"] = 200
        for repeats, consecutive, other in [(0, False, True), (8, False, True),
                                            (12, True, True), (18, True, False)]:
            with self.subTest(repeats=repeats):
                b["codex"]["repeated_tool_errors"] = repeats
                text = review.report([a, b], b["end"])
                self.assertEqual("Ardışık hata payı" in text, consecutive)
                self.assertEqual("Diğer hata payı" in text, other)
                if consecutive:
                    self.assertIn(f"({repeats}/200)", text)
                else:
                    self.assertNotIn("tekrar deneme", text.lower())

    def test_follow_up_waits_for_enough_samples(self):
        a, b, c = week("2025-02-02"), week("2025-02-16"), week("2025-02-23", 3)
        a["decisions"] = {"codex-errors": dict(date="2025-02-03", state="applied")}
        b["codex"]["tool_results"] = 19
        self.assertIn("bekleniyor", review.report([a, b], b["end"]))
        self.assertIn("→ %3.00 (3/100)", review.report([a, b, c], c["end"]))

        a["codex"]["tool_results"] = 19
        self.assertIn("Başlangıç ölçümü yetersiz", review.report([a, c], c["end"]))
        a["codex"]["tool_results"] = c["codex"]["tool_results"] = 20
        self.assertIn("→ %15.00 (3/20)", review.report([a, c], c["end"]))

    def test_codex_receives_only_eligible_pairs(self):
        old, row = week("2025-02-02"), week("2025-02-09", 22)
        row["uth"]["transitions"] = {"stop": {"unfinished_signal": 2}}
        row["uth"]["mcp_servers"] = {"private-name": {"calls": 1, "errors": 0}}
        def respond(command, **kwargs):
            self.assertIn(review.MODEL, command)
            self.assertIn("--ephemeral", command)
            self.assertIn("read-only", command)
            self.assertNotIn("private-name", kwargs["input"])
            self.assertNotIn("unfinished_signal", kwargs["input"])
            self.assertEqual(json.loads(kwargs["input"].splitlines()[-1]),
                             {"codex-errors": {"before": [1, 100], "current": [22, 100], "repeated": [0, 0]}})
            result = dict.fromkeys(review.FIELDS, "Örnek değerlendirme.")
            result["first"] = "codex-errors"
            (kwargs["cwd"] / "result.json").write_text(json.dumps(result))
        with patch.object(review.subprocess, "run", side_effect=respond) as call:
            review.report([old, row], row["end"])
            review.report([row], row["end"], "codex")
            call.assert_not_called()
            text = review.report([old, row], row["end"], "codex")
            call.assert_called_once()
            self.assertIn("| stop | `unfinished_signal` | 2 |", text)
            self.assertIn("Geri alma koşulu · Örnek değerlendirme.", text)

    def test_untrusted_or_unavailable_review_preserves_report(self):
        old, row = week("2025-02-02"), week("2025-02-09", 22)
        valid = dict.fromkeys(review.FIELDS, "Örnek")
        for result in (dict(valid, first="invented"), dict(valid, first="codex-errors", reason="bad\n# heading"),
                       {}, None):
            def respond(command, **kwargs):
                if result is None:
                    raise subprocess.TimeoutExpired(command, 180)
                (kwargs["cwd"] / "result.json").write_text(json.dumps(result))
            with patch.object(review.subprocess, "run", side_effect=respond):
                text = review.report([old, row], row["end"], "codex")
                self.assertIn("alınamadı", text)
                self.assertIn("**codex-errors**", text)
                self.assertNotIn("heading", text)

    def test_fallback_and_decision(self):
        row, old = week("2025-02-09", 22), week("2025-02-02")
        with patch.object(review, "assess", side_effect=OSError):
            self.assertIn("**codex-errors**", review.report([old, row], row["end"], "missing"))
        old["decisions"] = {"codex-errors": dict(date="2025-02-03", state="applied")}
        text = review.report([old, row], row["end"])
        self.assertIn("bekleniyor", text)
        self.assertNotIn("**codex-errors**", text)
        text = review.report([old, row, week("2025-02-16", 4)], "2025-02-16")
        self.assertIn("%1.00 (1/100) → %4.00 (4/100)", text)

    def test_watch_does_not_hide_later_regressions(self):
        row, old = week("2025-02-16", 22), week("2025-02-09")
        old["decisions"] = {"codex-errors": dict(date="2025-02-08", state="watch")}
        self.assertIn("**codex-errors**", review.report([old, row], row["end"]))
        old["decisions"]["codex-errors"]["state"] = "dismissed"
        self.assertNotIn("**codex-errors**", review.report([old, row], row["end"]))

    def test_server_counts_with_partial_coverage(self):
        row = week("2025-02-09")
        row["uth"]["mcp_servers"] = {"demo__two": {"calls": 4, "errors": 1}}
        text = review.report([row], row["end"])
        self.assertIn("demo__two", text)
        self.assertIn("%25.0", text)

    def test_feedback_tracks_exact_revisions_and_adjacent_weeks(self):
        a, b = week("2025-02-02"), week("2025-02-09")
        self.assertNotIn("Beceri geri", review.report([a, b], b["end"]))
        item = dict(skill="wiki-check", revision="a"*64, result="unhelpful", basis="test", count=2)
        a["uth"]["outcomes"] = [item]
        b["uth"]["outcomes"] = [dict(item, revision="b"*64), dict(item, basis="judgment", result="unknown")]
        text = review.report([a, b], b["end"])
        self.assertNotIn("üst üste", text)
        self.assertIn("Test beyanı | 0 | 2 | 0", text)
        self.assertIn("Değerlendirme | 0 | 0 | 2", text)
        b["uth"]["outcomes"].append(item)
        self.assertIn("üst üste", review.report([a, b], b["end"]))
        self.assertNotIn("üst üste", review.report([b], b["end"]))

    def test_one_notification_per_week(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            (folder / "reviews").mkdir()
            args = SimpleNamespace(home=folder, end=dt.date(2025, 2, 9), scheduled=True,
                                   codex=None, uth="uth")
            with patch.object(review.subprocess, "check_output", return_value=b"[]"), \
                 patch.object(review, "report", return_value="ok"), \
                 patch.object(review.subprocess, "run") as notify:
                with patch.object(review.subprocess, "run", side_effect=OSError):
                    with self.assertRaises(OSError):
                        review.run(args)
                review.run(args)
                review.run(args)
                notify.assert_called_once()
            self.assertEqual((folder / "reviews/latest.md").read_text(), "ok")


if __name__ == "__main__":
    unittest.main()
