"""Offline paired context experiment using discovery.py's loopback Ollama endpoint."""
import json
from pathlib import Path
import tempfile

from discovery import chat, run


def expected(i):
    return dict(file=f"f{i * 883 % 91}.rs", timeout=i * 311 % 255 + 100, retries=i * 7 % 5)


def reference(i):
    fields = expected(i)
    return (f"Module M{i:02d}: Entry file {fields['file']}, timeout {fields['timeout']} ms, "
            f"retry limit {fields['retries']}.")


def main():
    rows = [reference(i) for i in range(50)]
    scores = {mode: dict(correct=0, prompt_tokens=0) for mode in ("full", "retrieved")}
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp)
        (folder / "wiki").mkdir()
        (folder / "wiki/guide.md").write_text("\n".join(rows), encoding="utf-8")
        assert json.loads(run(folder, "docs", "index", "wiki", "--json"))["files"] == 1
        for i in [37, 8, 19, 44]:
            hits = json.loads(run(folder, "docs", "search", f"M{i:02d}", "--json"))
            snippets = "\n".join(hit["excerpt"] for hit in hits)
            for mode in (list(scores) if i % 2 else list(reversed(scores))):
                docs = "\n".join(rows) if mode == "full" else snippets
                result = chat([
                    dict(role="system", content="Use the supplied module reference. Return only JSON with file, timeout (integer ms) and retries (integer)."),
                    dict(role="user", content=docs + f"\nWhat are the entry file, timeout and retry limit for M{i:02d}?"),
                ])
                try:
                    correct = json.loads(result["message"]["content"]) == expected(i)
                except json.JSONDecodeError:
                    correct = False
                scores[mode]["correct"] += int(correct)
                scores[mode]["prompt_tokens"] += result["prompt_eval_count"]
    print(json.dumps(dict(tasks=4, scores=scores)))


if __name__ == "__main__":
    main()
