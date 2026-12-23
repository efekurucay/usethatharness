import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import delivery

SCRIPT = Path(__file__).resolve().parents[1] / "scripts/delivery.py"


class Delivery(unittest.TestCase):
    def call(self, message, **kwargs):
        event = dict(hook_event_name="Stop", stop_hook_active=False, last_assistant_message=message)
        event.update(kwargs)
        output = subprocess.run([sys.executable, "-I", "-B", str(SCRIPT)], check=True,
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


class Judge(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name).resolve()
        home = patch.object(Path, "home", return_value=self.home)
        home.start()
        self.addCleanup(home.stop)
        self.session = "session-1234"
        self.reply = "İstersen bunu düzeltebilirim."
        self.event = dict(hook_event_name="Stop", stop_hook_active=False,
                          last_assistant_message=self.reply, session_id=self.session)
        self.binary = "/local/ollama"

    def transcript(self, name, rows):
        file = self.home / name
        file.parent.mkdir(exist_ok=True, parents=True)
        file.write_text("".join(json.dumps(row) + "\n" for row in rows))
        self.event["transcript_path"] = str(file)

    @patch.object(delivery, "judge")
    def test_claude_scope_and_fixed_response(self, judge):
        for request, label in (("Bu ne?", "COMPLETE"), ("Düzelt.", "CONTINUE"),
                               ("Düzelt.", "BLOCKED"), ("Düzelt.", "NEEDS_PERMISSION"),
                               ("Düzelt.", None), ("Düzelt.", "unexpected")):
            self.transcript(".claude/projects/project/session-1234.jsonl", [
                dict(type="user", message=dict(content="earlier private text")),
                dict(type="user", message=dict(content=request)),
                dict(type="user", message=dict(content=[dict(type="tool_result", content="private")])),
                dict(type="assistant", message=dict(content=[dict(type="text", text=self.reply)]))])
            judge.return_value = label
            result = delivery.review(self.event, self.binary)
            judge.assert_called_once_with(self.binary, dict(request=request, reply=self.reply, tool_results=1))
            judge.reset_mock()
            self.assertEqual(result, dict(decision="block", reason=delivery.REASON) if label == "CONTINUE" else {})

    @patch.object(delivery, "judge", return_value="CONTINUE")
    def test_codex_tail_and_stale_context(self, judge):
        rows = [dict(type="event_msg", payload=dict(type="user_message", message="Fix it")),
                dict(type="response_item", payload=dict(type="function_call_output", output="private")),
                dict(type="event_msg", payload=dict(type="agent_message", message=self.reply))]
        name = ".codex/sessions/day/rollout-day-session-1234.jsonl"
        self.transcript(name, rows)
        self.assertEqual(delivery.review(self.event, self.binary)["decision"], "block")
        judge.assert_called_once_with(self.binary, dict(request="Fix it", reply=self.reply, tool_results=1))
        judge.reset_mock()
        for file, records in [(name, rows[:-1]), (name, rows + rows[:1]), ("other.jsonl", rows),
                              (name.replace("1234", "9999"), rows), (name, rows[1:])]:
            self.transcript(file, records)
            self.assertEqual(delivery.review(self.event, self.binary), {})
        judge.assert_not_called()

    def test_missing_model_does_not_fall_back_to_blocking(self):
        import os
        msg = "I have not run the tests."
        self.transcript(".claude/projects/project/session-1234.jsonl", [
            dict(type="user", message=dict(content="Run the tests.")),
            dict(type="assistant", message=dict(content=msg))])
        output = subprocess.run([sys.executable, "-I", "-B", str(SCRIPT), "--ollama", str(self.home / "absent")],
                                input=json.dumps(dict(self.event, last_assistant_message=msg)),
                                env=dict(os.environ, HOME=str(self.home)), capture_output=True, text=True, check=True)
        self.assertEqual(json.loads(output.stdout), {})
        self.assertEqual(output.stderr, "")

    @patch.object(delivery, "exchange_for")
    def test_fast_exits(self, exchange):
        for msg in ("All done.", "Onay bekliyorum. Devam edeyim mi?", "> İstersen yapabilirim."):
            self.assertEqual(delivery.review(dict(self.event, last_assistant_message=msg), self.binary), {})
        self.assertEqual(delivery.review(dict(self.event, stop_hook_active=True), self.binary), {})
        exchange.assert_not_called()


if __name__ == "__main__":
    unittest.main()
