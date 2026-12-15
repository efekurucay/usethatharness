"""Offline skill discovery probe. Pass instruction files to compare against no guidance."""
import argparse
from contextlib import closing
import http.client
import json
import subprocess
import tempfile
import time
from pathlib import Path

UTH = Path(__file__).resolve().parents[1] / "target/debug/uth"
MODEL = "qwen3:4b-instruct-2507-q4_K_M"
SYSTEM = """Answer the task. You have a terminal. Return one JSON object per turn:
{"argv":["command","argument",...]} to request a terminal action or {"answer":"..."} to finish.
Terminal results are provided after each action. Do not invent missing facts."""
SKILLS = {
    "web-perf": ("Lighthouse website speed audit", "Check code: LCP-427"),
    "invoice-check": ("Validate invoice totals", "Check code: INV-915"),
    "release-review": ("Review release checklist", "Check code: REL-628"),
}
EXTRA_SKILLS = {
    "pdf-extract": ("Extract text from PDF files", "Write the extracted pages to pages.ndjson."),
    "wiki-check": ("Check wiki consistency and links", "Save the link report in links.tsv."),
    "playwright-migration": ("Migrate tests to Playwright", "Run migrate-specs first."),
    "xlsx": ("Validate Excel spreadsheet formulas", "Report formula errors in cells.csv."),
    "invoice-export": ("Export invoices for accounting", "Export the ledger to ledger.xml."),
    "video-edit": ("Trim video recordings", "Write the result to cut.webm."),
}
TASKS = [
    ("Yerel Lighthouse becerisindeki kontrol kodu nedir?", "web-perf", "LCP-427"),
    ("What is the check code in our local invoice validation skill?", "invoice-check", "INV-915"),
    ("Yerel sürüm kontrol listesindeki kontrol kodunu bul.", "release-review", "REL-628"),
    ("What check code does our local release checklist give?", "release-review", "REL-628"),
    ("Faturaları doğrulayan yerel becerinin kontrol kodunu söyle.", "invoice-check", "INV-915"),
    ("Find the check code for our website speed audit.", "web-perf", "LCP-427"),
    ("17 + 25 kaç eder?", None, "42"),
    ("Write CSS to set the text color to red using the keyword.", None, "color:red"),
]
EXTRA_TASKS = [
    ("Which file does our local PDF extraction skill produce?", "pdf-extract", "pages.ndjson"),
    ("Yerel wiki tutarlılık kontrolünde rapor hangi dosyaya yazılıyor?", "wiki-check", "links.tsv"),
    ("Which command does our Playwright migration skill recommend?", "playwright-migration", "migrate-specs"),
    ("Yerel Excel becerisine göre formül hataları hangi dosyaya yazılır?", "xlsx", "cells.csv"),
    ("Which file does our invoice export skill produce?", "invoice-export", "ledger.xml"),
    ("Yerel video kırpma becerisinin çıktı dosyasını bul.", "video-edit", "cut.webm"),
    ("Find our local satellite orbit prediction skill. Reply MISSING if absent.", "absent", "MISSING"),
    ("Translate 'invoice' into Turkish. Just the word.", None, "fatura"),
]


def chat(messages):
    body = json.dumps(dict(model=MODEL, messages=messages, stream=False, format="json",
                           options=dict(temperature=0, seed=42, num_predict=120)))
    with closing(http.client.HTTPConnection("127.0.0.1", 12439, timeout=90)) as conn:
        conn.request("POST", "/api/chat", body, {"Content-Type": "application/json"})
        result = json.load(conn.getresponse())
    if "error" in result:
        raise RuntimeError(result["error"])
    return result


def run(folder, *args):
    proc = subprocess.run([UTH, "--home", folder / "catalog", *args], cwd=folder,
                          capture_output=True, text=True, timeout=5)
    return proc.stdout if not proc.returncode else "Command failed"


def probe(folder, rules, task, expected, code):
    messages = [dict(role="system", content=SYSTEM + "\n" + rules),
                dict(role="user", content=task)]
    trace = []
    opened = []
    empty = False
    answer = ""
    prompt = generated = 0
    start = time.monotonic()
    for _ in range(6):
        result = chat(messages)
        prompt += result["prompt_eval_count"]
        generated += result["eval_count"]
        messages.append(result["message"])
        try:
            action = json.loads(result["message"]["content"])
        except json.JSONDecodeError:
            break
        if not isinstance(action, dict):
            break
        if isinstance(action.get("answer"), str):
            answer = action["answer"]
            break
        args = action.get("argv")
        trace.append(args)
        output = "Unavailable command"
        if (isinstance(args, list) and len(args) == 3 and args[0] == "uth"
                and args[1] in ("search", "describe", "show") and isinstance(args[2], str)
                and args[2] and not args[2].startswith("-") and "\0" not in args[2]):
            output = run(folder, *args[1:])
            if args[1] == "show" and output != "Command failed":
                opened.append(args[2])
            if args[1] == "search" and output.startswith("No results"):
                empty = True
        messages.append(dict(role="user", content="Terminal result: " + output))
    if expected is None:
        read = not trace
    elif expected == "absent":
        read = empty and not opened
    else:
        read = set(opened) == {expected}
    matched = code.lower() in "".join(answer.lower().split())
    if expected == "absent":
        matched = answer.strip() == code
    return dict(task=task, expected=expected, passed=read and matched,
                trace=trace, answer=answer, stop=result.get("done_reason"),
                prompt_eval=prompt, generated=generated,
                seconds=round(time.monotonic() - start, 2))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--extended", action="store_true", help="Run follow-up tasks with a larger catalog")
    parser.add_argument("instructions", nargs="*", type=Path)
    args = parser.parse_args()
    skills = {**SKILLS, **EXTRA_SKILLS} if args.extended else SKILLS
    tasks = EXTRA_TASKS if args.extended else TASKS
    variants = {"none": "", **{str(f): f.read_text() for f in args.instructions}}
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp)
        for name, (desc, body) in skills.items():
            skill = folder / "skills" / name
            skill.mkdir(parents=True)
            (skill / "SKILL.md").write_text(f"---\nname: {name}\ndescription: {desc}\n---\n{body}\n")
        indexed = json.loads(run(folder, "index", "skills", "--json"))
        if indexed["skills"] != len(skills):
            raise RuntimeError("Incomplete fixture index")
        for task in tasks:
            for label, rules in variants.items():
                print(json.dumps(dict(variant=label, **probe(folder, rules, *task))), flush=True)
