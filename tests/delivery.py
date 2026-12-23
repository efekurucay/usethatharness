import json
import os
import sqlite3
import tempfile
from pathlib import Path
import subprocess
import sys
import unittest

SCRIPT = Path(__file__).resolve().parents[1] / "scripts/delivery.py"


class Delivery(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.home = Path(temp.name)

    def call(self, message, **kwargs):
        event = dict(hook_event_name="Stop", stop_hook_active=False, last_assistant_message=message)
        event.update(kwargs)
        output = subprocess.run([sys.executable, "-I", "-B", str(SCRIPT)], check=True,
                                env=dict(os.environ, UTH_HOME=str(self.home)),
                                input=json.dumps(event), text=True, capture_output=True)
        self.assertEqual(output.stderr, "")
        return json.loads(output.stdout)

    def test_suggestions_are_not_unfinished_work(self):
        for msg in ("İstersen şunları yapabilirim.",
                    "Bu bir Stop hook. İstersen bunu `update-config` ile yapabilirim.",
                    "Bunu da uygulayalım mı?", "Devam edeyim mi?",
                    "İstersen testleri şimdi çalıştırabilirim.",
                    "Would you like me to run the tests?", "If you want, I can clean up.",
                    "Henüz dosyaları silmedim. Onay bekliyorum.",
                    "İzin gerektiği için henüz testleri çalıştırmadım.",
                    "Henüz testleri çalıştırmadım. Onayını bekliyorum.",
                    'Örnek: “Henüz testleri çalıştırmadım.”',
                    'The hook matches "I have not tested this yet."',
                    "I have not run the tests because access is denied.",
                    "Henüz testleri çalıştırmadım ama şimdi hepsi geçti."):
            with self.subTest(msg=msg):
                self.assertEqual(self.call(msg), {})

    def test_unfinished_check(self):
        for msg in ("Henüz gerçek model deneylerini çalıştırmadım.",
                    "Düzeltmeyi yaptım. Testleri henüz çalıştırmadım.",
                    "Henüz doğrulamadım. İstersen şimdi doğrulayabilirim.",
                    "I haven’t verified this yet.", "I have not run the tests."):
            with self.subTest(msg=msg):
                reply = self.call(msg)
                self.assertEqual(reply.get("decision"), "block")
                self.assertNotIn(msg, reply["reason"])

    def test_stop_trace_is_private_and_best_effort(self):
        self.call("PRIVATE")
        folder = self.home / "reviews"
        self.assertFalse(folder.exists())
        folder.mkdir()
        db = sqlite3.connect(folder / "weekly.db")
        self.addCleanup(db.close)
        db.executescript("CREATE TABLE trace_enabled(id); CREATE TABLE decision_events(id INTEGER PRIMARY KEY,day DEFAULT (date('now')),source,response,reason,turn_key,parent);")
        msg = "PRIVATE. Henüz testleri çalıştırmadım."
        self.assertEqual(self.call(msg)["decision"], "block")
        db.executescript("INSERT INTO trace_enabled VALUES(1);")
        ids = dict(session_id="PRIVATE", turn_id="PRIVATE-TURN")
        self.call(msg, **ids)
        self.call(msg, stop_hook_active=True)
        self.call("Onay bekliyorum.")
        self.call("İstersen yapabilirim.")
        self.call(msg, agent_id="worker")
        self.assertEqual(db.execute("SELECT source,response,reason FROM decision_events ORDER BY rowid").fetchall(), [
            ("stop", "block", "unfinished_signal"), ("stop", "pass", "host_continuation"),
            ("stop", "pass", "blocker_signal"), ("stop", "pass", "no_signal")])
        self.call(msg, session_id="OTHER", turn_id="PRIVATE-TURN", stop_hook_active=True)
        self.call(msg, stop_hook_active=True, **ids)
        self.call(msg, stop_hook_active=True, **ids)
        self.assertEqual(db.execute("SELECT id,parent FROM decision_events WHERE parent IS NOT NULL").fetchall(),
                         [(6, 1)])
        self.assertNotIn("PRIVATE", (folder / "weekly.db").read_bytes().decode(errors="ignore"))
        db.execute("BEGIN EXCLUSIVE")
        self.assertEqual(self.call(msg)["decision"], "block")
        db.rollback()

    def test_no_repeat(self):
        for flags in (dict(stop_hook_active=True), dict(hook_event_name="SubagentStop"),
                      dict(agent_id="worker"), dict(background_tasks=["running"])):
            self.assertEqual(self.call("Henüz testleri çalıştırmadım.", **flags), {})

    def test_no_intervention(self):
        for msg in (None, "", "Durdum.", "> Henüz testleri çalıştırmadım.",
                    "`Henüz testleri çalıştırmadım.`", "```text\nHenüz testleri çalıştırmadım.\n```", "İnceleme tamam. Dosyalara dokunmadım.",
                    "Testler geçti.", "> Devam edeyim mi?", "`Devam edeyim mi?`",
                    "İstersen raporu buradan okuyabilirsin.", "Bu işlem için yetki gerekiyor."):
            self.assertEqual(self.call(msg), {})

    def test_reminder_uses_no_session_data(self):
        reply = self.call("Henüz testleri çalıştırmadım.", transcript_path="/unavailable",
                          session_id="private-id", prompt="private request")
        self.assertEqual(reply, self.call("I have not run the tests."))
        self.assertEqual(reply["decision"], "block")
        self.assertNotIn("private", reply["reason"])
        self.assertIn("no authority", reply["reason"])


if __name__ == "__main__":
    unittest.main()
