import json
from pathlib import Path
import subprocess
import sys
import unittest

SCRIPT = Path(__file__).resolve().parents[1] / "scripts/delivery.py"


class Delivery(unittest.TestCase):
    def call(self, message, **kwargs):
        event = dict(hook_event_name="Stop", stop_hook_active=False, last_assistant_message=message)
        event.update(kwargs)
        output = subprocess.run([sys.executable, "-I", "-B", str(SCRIPT)], check=True,
                                input=json.dumps(event), text=True, capture_output=True)
        self.assertEqual(output.stderr, "")
        return json.loads(output.stdout)

    def test_handoff(self):
        for msg in ("Henüz gerçek model deneylerini çalıştırmadım.", "Bunu da uygulayalım mı?",
                    "İstersen testleri şimdi çalıştırabilirim.", "I haven’t verified this yet.",
                    "Would you like me to run the tests?"):
            with self.subTest(msg=msg):
                reply = self.call(msg)
                self.assertEqual(reply.get("decision"), "block")
                self.assertNotIn(msg, reply["reason"])

    def test_no_repeat(self):
        for flags in (dict(stop_hook_active=True), dict(hook_event_name="SubagentStop"),
                      dict(agent_id="worker"), dict(background_tasks=["running"])):
            self.assertEqual(self.call("Devam edeyim mi?", **flags), {})

    def test_no_intervention(self):
        for msg in (None, "", "Durdum.", "İnceleme tamam. Dosyalara dokunmadım.",
                    "Testler geçti.", "> Devam edeyim mi?", "`Devam edeyim mi?`",
                    "İstersen raporu buradan okuyabilirsin.", "Bu işlem için yetki gerekiyor."):
            self.assertEqual(self.call(msg), {})


if __name__ == "__main__":
    unittest.main()
