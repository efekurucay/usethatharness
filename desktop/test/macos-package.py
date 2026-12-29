"""Exercise the distributed ZIP with only macOS tools and a private tmux on PATH."""
import json
import os
from pathlib import Path
import shutil
import signal
import subprocess
import sys
import tempfile
import time


def wait_for(condition, label, seconds=20):
    for _ in range(seconds * 10):
        if condition():
            return
        time.sleep(0.1)
    raise RuntimeError(f"Timed out waiting for {label}")


def check(root, archive):
    extracted = root / "Unpacked app"
    subprocess.run(["ditto", "-x", "-k", archive, extracted], check=True)
    app = extracted / "UTH Workspace.app"
    assert (app / "Contents/Resources/app/ask.js").is_file()
    cli = extracted / "uth"
    for item in [app, cli.resolve()]:
        subprocess.run(["codesign", "--verify", "--deep", "--strict", item], check=True)
    folder = root / "Test project"
    folder.mkdir()
    (folder / "uth.workspace.json").write_text(json.dumps({
        "$app": {"title": "Packaging check"},
        "echo": {"description": "Check inputs", "argv": ["/usr/bin/printf", "<%s>", "{key}"],
                 "inputs": [{"name": "key", "title": "Key"}]},
        "probe": {"description": "Check persistence", "argv": [
            "/bin/sh", "-c", "command -v node >/dev/null && exit 1; echo $$ >> runs; exec sleep 120"
        ]},
        "$layouts": {"test": [{"place": "tab", "action": "probe"}]},
    }))
    tools = root / "bin"
    tools.mkdir()
    env = dict(HOME=str(root), UTH_HOME=str(root / ".uth"), TMUX_TMPDIR=str(root),
               PATH=f"{tools}:/usr/bin:/bin:/usr/sbin:/sbin", SHELL="/bin/sh")
    assert not shutil.which("node", path=env["PATH"])
    assert not shutil.which("tmux", path=env["PATH"])
    answer = subprocess.check_output([cli, "workspace", "run", "echo", "--input", "key=A B & $HOME"],
                                     env=env, cwd=folder)
    assert answer == b"<A B & $HOME>", answer
    print("Action form asset and literal CLI input PASS", flush=True)
    missing = subprocess.run([cli, "workspace", "desktop"], env=env, cwd=folder, capture_output=True)
    assert missing.returncode and b"brew install tmux" in missing.stderr, missing
    print("Missing tmux guidance PASS", flush=True)
    (tools / "tmux").symlink_to(shutil.which("tmux"))

    def attached(count):
        sockets = list(root.glob("tmux-*/uth-*"))
        if not sockets:
            return False
        result = subprocess.run(["tmux", "-S", sockets[0], "display-message", "-p", "-t", "probe",
                                 "#{session_attached}"], env=env, capture_output=True, text=True)
        return result.returncode == 0 and result.stdout.strip() == str(count)

    def workspace(*args):
        return subprocess.check_output([cli, "--json", "workspace", *args], cwd=folder, env=env)

    try:
        for args in [("--layout", "test"), ("--session", "probe")]:
            pid = json.loads(workspace("desktop", *args))["pid"]
            try:
                def connected():
                    os.kill(pid, 0)
                    return attached(1) and (folder / "runs").exists()

                # Allow for a cold Intel launch through Rosetta.
                wait_for(connected, "packaged PTY attachment", seconds=90)
                assert len((folder / "runs").read_text().splitlines()) == 1
            finally:
                try:
                    os.kill(pid, signal.SIGTERM)
                except ProcessLookupError:
                    pass
            wait_for(lambda: attached(0), "detach without ending the session")
        print("Signed ZIP, no Node.js, PTY attachment and reconnect without replay PASS")
    finally:
        if "probe" in json.loads(workspace("status"))["terminals"]:
            workspace("stop", "probe")


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(prefix="uth-", dir="/tmp") as temp:
        check(Path(temp).resolve(), Path(sys.argv[1]).resolve())
