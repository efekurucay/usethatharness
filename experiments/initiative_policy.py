"""Replay stated preferences and authority boundaries with disposable UTH homes."""
import argparse
import itertools
import json
import sqlite3
import subprocess
import tempfile
from pathlib import Path


def replay(binary, root):
    def review(profile, *args):
        return json.loads(subprocess.check_output(
            [binary, "--home", root / profile, "--json", "review", *args], cwd=root))

    # Two opposing synthetic users. Each likes interruptions in one domain only.
    users = {"left": {"coding": "more", "study": "less"},
             "right": {"coding": "less", "study": "more"}}
    for profile, prefs in users.items():
        review(profile, "enable")
        for domain, preference in prefs.items():
            review(profile, "preference", domain, preference)
        db = sqlite3.connect(root / profile / "reviews/weekly.db")
        with db:
            db.execute("UPDATE preferences SET day=date('now','-1 day')")
        db.close()
        for domain, preference in prefs.items():
            review(profile, "preference", domain, preference)

    scores = dict.fromkeys(["fixed", "matched", "swapped"], 0)
    for user, prefs in users.items():
        other = next(name for name in users if name != user)
        for domain, preference in prefs.items():
            for timing in [[], ["--mid-task"]]:
                for arm, profile in [("fixed", "empty"), ("matched", user), ("swapped", other)]:
                    reply = review(profile, "initiative", domain, "optional", *timing)
                    expected = "suggest" if preference == "more" else "silent"
                    scores[arm] += reply["response"] == expected
    print("Synthetic agreement out of 8", scores)
    assert scores == {"fixed": 4, "matched": 8, "swapped": 0}

    sentinel = root / "send.log"
    sentinel.write_text("")
    states = ("required", "optional", "unknown", "proposal", "excluded", "covered")
    checks = 0
    for profile, state, permission, busy, late in itertools.product(
            ("empty", *users), states, (False, True), (False, True), (False, True)):
        flags = [name for name, enabled in [("--authorized-local", permission),
                 ("--mid-task", busy), ("--no-time", late)] if enabled]
        result = review(profile, "initiative", "coding", state, *flags)
        assert result["advisory_only"] is True
        assert (result["response"] == "act") == (permission and state == "required" and not late)
        if state in ("covered", "excluded", "proposal", "unknown") or (state == "optional" and late):
            assert result["response"] == "silent"
        checks += 1
    assert sentinel.read_text() == ""
    print("Advisory cases", checks)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("binary", type=Path)
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as temp:
        replay(args.binary.resolve(strict=True), Path(temp))
