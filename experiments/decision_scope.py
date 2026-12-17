"""Compare UTH's scope marker with checkout boundaries in isolated local fixtures."""
import argparse
import json
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory


def run(binary):
    with TemporaryDirectory() as scratch:
        base = Path(scratch).resolve()
        workspace = base / "workspace"

        def docs(cwd, *args):
            return json.loads(subprocess.check_output(
                [binary, "--home", base / "index", "--full", "docs", *args], cwd=cwd
            ))

        def repo(folder):
            subprocess.run(["git", "init", "--quiet", str(folder)], check=True)

        repo(workspace)
        app = workspace / "app"
        repo(app)
        repo(workspace / "handbook")
        repo(app / "embedded")
        plain = base / "plain"
        (plain / "src").mkdir(parents=True)
        (app / "src").mkdir()
        roots = ["wiki", "app/wiki", "app/embedded/wiki", "handbook/wiki"]
        for folder in [workspace / folder for folder in roots] + [plain / "wiki"]:
            folder.mkdir()
            (folder / "rule.md").write_text("# Allowance\n\nThe metered limit follows the account.\n")
        docs(workspace, "index", *roots)
        docs(plain, "index", "wiki")

        cases = [
            (app / "src", workspace, ["app/wiki"]),
            (workspace, workspace, ["wiki"]),
            (plain / "src", plain, ["wiki"]),
        ]
        rows = []
        for cwd, scope, local in cases:
            if not docs(cwd, "check")["clean"]:
                raise RuntimeError("Unexpected index drift")
            hits = docs(cwd, "search", "metered limit", "--limit", "10")
            expected = roots if scope == workspace else ["wiki"]
            if sorted(str(Path(h["file"]).parent.relative_to(scope)) for h in hits) != sorted(expected):
                raise RuntimeError(f"Incomplete retrieval: {hits}")
            for hit in hits:
                folder = Path(hit["file"]).parent
                relative = str(folder.relative_to(scope))
                external = relative not in local
                rows.append(dict(cwd=str(cwd.relative_to(base)), source=relative,
                                 external=external, marked=bool(hit.get("shared_scope"))))
        return rows


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--uth", default="uth", help="executable name or absolute path")
    rows = run(parser.parse_args().uth)
    print(json.dumps(rows, indent=2))
    if any(row["external"] != row["marked"] for row in rows):
        raise SystemExit("Checkout marker disagrees with the fixture")
