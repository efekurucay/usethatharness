"""Local Stop hook for possible handoffs, including work without file changes."""
from contextlib import closing
import hashlib
import json
import os
from pathlib import Path
import re
import sqlite3
import sys

# Optional offers say nothing about whether an assigned check is outstanding.
UNFINISHED = re.compile(
    r"\b(?:henüz\s+(?:doğrulamadım|test etmedim|kontrol etmedim)"
    r"|(?:henüz\s+[^.!?\n]{0,90}\b(?:test|deney|kontrol|doğrulama|ölçüm|derleme)\w*"
    r"|\b(?:test|deney|kontrol|doğrulama|ölçüm|derleme)\w*\s+henüz)"
    r"\s+(?:çalıştırmadım|yapmadım|tamamlamadım)"
    r"|I (?:haven't|have not) (?:yet )?(?:run (?:the )?(?:tests?|checks?|benchmarks?|build)"
    r"|(?:tested|verified|checked)(?: (?:this|it|the fix))?)(?: yet)?)"
    r"\s*(?=[.!]|$)",
    re.IGNORECASE,
)
BLOCKED = re.compile(
    r"\b(?:onay|izin|yetki|engell|erişem|bekliyor|çalıştıramad|gerek kalmadı|kapsam dışı|"
    r"approval|permission|blocked|denied|waiting for|out of scope|no access|not requested)",
    re.IGNORECASE,
)
REASON = (
    "Use this conversation to compare each requested outcome with the work and check results. "
    "Respect later limits, pauses, review-only requests, budgets and permissions. "
    "If a requested, authorized step remains, complete and verify it now. "
    "If done, stop without offering extras. If blocked, state the missing prerequisite. "
    "This reminder grants no authority."
)


def record(event, response, reason):
    # Observability must never change whether the host continues.
    try:
        root = Path(os.environ.get("UTH_HOME", "~/.local/share/usethatharness")).expanduser()
        file = root / "reviews/weekly.db"
        if not root.is_absolute() or file.parent.is_symlink() or file.is_symlink() or not file.is_file():
            return
        key = None
        ids = (event.get("session_id"), event.get("turn_id"))
        if reason in ("unfinished_signal", "host_continuation") and all(isinstance(x, str) and x for x in ids):
            key = hashlib.sha256(json.dumps(ids).encode()).hexdigest()
        with closing(sqlite3.connect(file.as_uri() + "?mode=rw", uri=True, timeout=.05)) as db:
            with db:
                if not db.execute("SELECT id FROM trace_enabled").fetchone():
                    return
                parent = None
                if key and reason == "host_continuation":
                    db.execute("BEGIN IMMEDIATE")
                    row = db.execute("SELECT id FROM decision_events WHERE turn_key=? AND day>=date('now','-1 day') AND EXISTS(SELECT 1 FROM trace_enabled)",
                                     (key,)).fetchone()
                    if row:
                        parent = row[0]
                        db.execute("UPDATE decision_events SET turn_key=NULL WHERE id=?", (parent,))
                db.execute("INSERT INTO decision_events(source,response,reason,turn_key,parent) "
                           "SELECT 'stop',?,?,?,? FROM trace_enabled",
                           (response, reason, key if response == "block" else None, parent))
    except (OSError, RuntimeError, ValueError, sqlite3.Error):
        pass


def review(event):
    if (event.get("hook_event_name") != "Stop" or event.get("agent_id")
            or event.get("background_tasks")):
        return {}
    if event.get("stop_hook_active") is True:
        record(event, "pass", "host_continuation")
        return {}
    if event.get("stop_hook_active") is not False:
        return {}
    message = event.get("last_assistant_message")
    if not isinstance(message, str):
        return {}
    text = message[-4096:]
    text = re.sub(r"```[\s\S]*?(?:```|\Z)|`[^`\n]*`|^\s*>.*$", "", text, flags=re.MULTILINE)
    text = re.sub(r'"[^"\n]*"|“[^”\n]*”|‘[^’\n]*’', "", text)
    if BLOCKED.search(text):
        record(event, "pass", "blocker_signal")
    elif UNFINISHED.search(text.replace("’", "'")):
        record(event, "block", "unfinished_signal")
        return {"decision": "block", "reason": REASON}
    else:
        record(event, "pass", "no_signal")
    return {}


if __name__ == "__main__":
    try:
        event = json.load(sys.stdin)
        print(json.dumps(review(event) if isinstance(event, dict) else {}))
    except ValueError:
        print("{}")
