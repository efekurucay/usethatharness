"""Exercise both project hook commands without touching live session markers."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]


class Completion(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.cache = Path(tmp.name)
        self.repo = self.cache / "test repo"
        self.cwd = self.repo / "scripts"
        self.cwd.mkdir(parents=True)
        shutil.copy(ROOT / "scripts/completion.py", self.cwd)
        subprocess.run(["git", "init", "-q"], cwd=self.repo, check=True)
        (self.repo / ".gitignore").write_text("target/\n")
        self.file = self.repo / "sample.py"
        self.file.write_text("start")
        subprocess.run(["git", "add", "sample.py"], cwd=self.repo, check=True)

    def event(self, name, session="one", active=False, config=".codex/hooks.json"):
        hook = json.loads((ROOT / config).read_text())["hooks"][name][0]["hooks"][0]
        payload = dict(session_id=session, hook_event_name=name, stop_hook_active=active,
                       prompt="not stored", last_assistant_message="not stored")
        result = subprocess.run(["sh", "-c", hook["command"]], check=True, cwd=self.cwd,
                                env=dict(os.environ, CLAUDE_PROJECT_DIR=str(self.repo), TMPDIR=str(self.cache)),
                                input=json.dumps(payload), text=True, capture_output=True)
        self.assertEqual(result.stderr, "")
        return json.loads(result.stdout)

    def test_changed_turn_continues_once(self):
        for config in (".codex/hooks.json", ".claude/settings.json"):
            self.event("UserPromptSubmit", config=config)
            marker, = self.cache.glob("uth-completion-*")
            self.assertRegex(marker.read_text(), "^[0-9a-f]{64}$")
            self.file.write_text(config)
            self.assertEqual(self.event("Stop", config=config)["decision"], "block")
            self.assertEqual(self.event("Stop", config=config), {})

    def test_existing_dirt_and_ignored_build_are_quiet(self):
        self.file.write_text("existing")
        self.event("UserPromptSubmit")
        (self.repo / "target").mkdir()
        (self.repo / "target/output").write_text("build")
        self.assertEqual(self.event("Stop"), {})

    def test_new_file_and_distinct_sessions(self):
        self.event("UserPromptSubmit")
        (self.repo / "result.csv").write_text("result")
        self.event("UserPromptSubmit", "two")
        self.assertEqual(self.event("Stop", "two"), {})
        self.assertEqual(self.event("Stop")["decision"], "block")

    def test_continuation_and_interrupted_turn(self):
        self.event("UserPromptSubmit")
        self.file.unlink()
        self.assertEqual(self.event("Stop", active=True), {})
        self.event("UserPromptSubmit")
        self.file.write_text("resumed")
        self.event("UserPromptSubmit")
        self.assertEqual(self.event("Stop"), {})


if __name__ == "__main__":
    unittest.main()
