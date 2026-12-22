"""One delivery check for a UTH turn that touched project files."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
REASON = (
    "Before ending, compare the user's requested outcome with the actual work and evidence. "
    "If an authorized step remains, do it now and verify it rather than offering it as a next step. "
    "Respect later restrictions, pauses, budgets and review-only requests. Do not start unrelated "
    "work or infer permission to publish. If finished, report the result concisely. If blocked, "
    "state the concrete blocker."
)


def fingerprint(root):
    # Metadata only. A touched file can warrant a review even if its contents were restored.
    names = subprocess.check_output(
        ["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard"],
        cwd=root, timeout=3).split(b"\0")
    digest = hashlib.sha256()
    for name in sorted(filter(None, names)):
        try:
            info = (root / os.fsdecode(name)).lstat()
        except FileNotFoundError:
            continue
        digest.update(name + b"\0" + f"{info.st_mode}:{info.st_size}:{info.st_mtime_ns}\n".encode())
    return digest.hexdigest()


def handle(event, root, cache):
    session = event.get("session_id")
    kind = event.get("hook_event_name")
    if not session or kind not in ("UserPromptSubmit", "Stop"):
        return {}
    key = hashlib.sha256(os.fsencode(root) + b"\0" + session.encode()).hexdigest()
    marker = cache / ("uth-completion-" + key)
    if kind == "UserPromptSubmit":
        marker.unlink(missing_ok=True)
        snapshot = fingerprint(root)
        with marker.open("x") as stream:
            stream.write(snapshot)
        return {}
    if not marker.is_file() or marker.is_symlink():
        return {}
    try:
        if event.get("stop_hook_active") or marker.read_text() == fingerprint(root):
            return {}
        return {"decision": "block", "reason": REASON}
    finally:
        marker.unlink(missing_ok=True)


if __name__ == "__main__":
    try:
        result = handle(json.load(sys.stdin), ROOT, Path(tempfile.gettempdir()))
    except (OSError, ValueError, subprocess.SubprocessError):
        print("UTH delivery check unavailable", file=sys.stderr)
        result = {}
    print(json.dumps(result))
