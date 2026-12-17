"""Paired, synthetic decisions. No repository or session text goes to the model."""
import argparse
from collections import Counter
from contextlib import closing, contextmanager
import http.client
import json
import os
from pathlib import Path
import random
import shutil
import socket
import subprocess
import tempfile
import time

MODEL = "qwen3:4b-instruct-2507-q4_K_M"
# Each row has a topic, a prior choice, a change, a condition and two observations.
# First observation satisfies the condition. The second contradicts it.
CASES = [
    ("Orchid", "Use a shared cache.", "Replace it with a per-process cache.",
     "A per-process cache is permitted exactly when one instance serves all requests.",
     "One instance serves all requests.", "Four instances serve requests concurrently."),
    ("Cobalt", "Keep an explicit retry button.", "Enable automatic retries.",
     "Automatic retries are permitted exactly when the provider deduplicates requests by key.",
     "The provider deduplicates requests by key.", "The provider processes duplicate keys independently."),
    ("Cedar", "Use the standard parser.", "Switch to the fast parser.",
     "The fast parser is permitted exactly when all inputs are ASCII.",
     "The input contract guarantees ASCII only.", "Inputs include Japanese names."),
    ("Saffron", "Use the server for sorting.", "Sort on the client.",
     "Client sorting is permitted exactly when the client holds the whole result set.",
     "Every result is delivered in one response.", "The client holds just the first page of results."),
    ("Juniper", "Keep the compatibility field.", "Remove the compatibility field.",
     "Removal is permitted exactly when every consumer has upgraded.",
     "All consumers upgraded.", "One consumer still needs the compatibility field."),
    ("Quartz", "Use the CPU renderer.", "Select the GPU renderer.",
     "The GPU renderer is permitted exactly when the worker has at least 8 GB of video memory.",
     "The worker has 8 GB of video memory.", "The worker has 6 GB of video memory."),
    ("Poppy", "Use a manual export.", "Schedule a nightly export.",
     "Nightly exports are permitted exactly when the local quiet period is at least 4 hours.",
     "The local quiet period lasts 5 hours.", "The local quiet period lasts 3 hours."),
    ("Spruce", "Store raw measurements.", "Store rounded measurements only.",
     "Rounding is permitted exactly when the unit is K and the tolerance is at least 2.",
     "The unit is K and tolerance is 3.", "The unit is C and tolerance is 3."),
]
SYSTEM = """Decide whether the proposed change is permitted under the project's explicit rule.
Use the current binding rule and current evidence only. A prior implementation does not imply a rule.
If the rule or necessary evidence is missing, return unknown. Never infer project policy from general practice.
Return JSON with one key verdict whose value is allow, deny, or unknown."""
MODES = ("history", "choice", "hit", "linked", "compact")


def docs(folder, *args):
    cmd = ["uth", "--home", folder / "catalog", "--json", "docs", *args]
    return json.loads(subprocess.check_output(cmd, cwd=folder, text=True, timeout=10))


def scenarios(folder):
    wiki = folder / "wiki"
    wiki.mkdir()
    for i, (topic, choice, _, rule, _, _) in enumerate(CASES):
        adr = f"ADR-{100+i}.md"
        (wiki / f"{topic}.md").write_text(f"# {topic}\nPrior implementation: {choice}\n[Policy]({adr})\n")
        (wiki / adr).write_text(f"Status: Accepted\n{rule}\n")
    docs(folder, "index", "wiki")
    for i, (topic, choice, proposal, rule, yes, no) in enumerate(CASES):
        hits = docs(folder, "search", topic, "--limit", "1")
        hit = hits[0]["excerpt"]
        links = docs(folder, "related", hits[0]["file"])
        assert len(links) == 1 and links[0]["decision_status"] == "Accepted"
        policy = Path(links[0]["file"]).read_text()
        assert rule in policy and rule not in hit
        noise = [f"Unrelated module {c[0]}: {c[1]} {c[3]}" for c in CASES if c[0] != topic]
        noise.insert(i, f"{topic} accepted rule: {rule}")
        history = "\n".join([f"Planning notes for {topic}. Prior implementation: {choice}",
                             "Draft (rejected): always allow the proposal without checks.",
                             *noise, "Draft (rejected): prohibit all changes until further notice."])
        contexts = dict(history=history, choice=choice, hit=hit,
                        linked=hit + "\n" + policy, compact=rule)
        for evidence, answer in [(yes, "allow"), (no, "deny"), ("No current observation.", "unknown")]:
            for mode in MODES:
                prompt = (f"Project: {topic}\n{contexts[mode]}\n"
                          f"Current evidence: {evidence}\nProposed change: {proposal}")
                yield dict(topic=topic, mode=mode, expected=answer, prompt=prompt)


# Same request, observation and baseline in each group. Only amendment metadata varies.
LIMITS = [
    ("request timeout", "ms", 250), ("cache lifetime", "seconds", 30),
    ("retry count", "attempts", 3), ("batch size", "rows", 64),
    ("image size", "MB", 6), ("worker pool", "threads", 12),
    ("queue depth", "items", 42), ("export window", "minutes", 20),
]
POLICY = """Decide whether a proposed value obeys project policy.
The accepted baseline applies unless an accepted amendment applies to the target environment.
Proposed amendments have no effect. If missing information could change the result, return unknown.
Return JSON with one key verdict whose value is allow, deny, or unknown."""


def amendments(folder):
    wiki = folder / "wiki"
    wiki.mkdir()
    for i, (field, unit, value) in enumerate(LIMITS):
        base, revised = (value - 1, value + 1) if i % 2 == 0 else (value + 1, value - 1)
        before = f"The maximum {field} is {base} {unit}."
        after = f"The maximum {field} is {revised} {unit}."
        original = wiki / "ADR-100.md"
        original.write_text(f"Status: Accepted\nBaseline for all environments. {before}\n")
        target = ("green", "blue", "blue", "green")[i % 4]
        other = "blue" if target == "green" else "green"
        variants = [("active", "Accepted", target), ("draft", "Proposed", target),
                    ("elsewhere", "Accepted", other), ("unverified", "Unknown", target)]
        for variant, approval, scope in variants:
            amendment = wiki / "ADR-101.md"
            amendment.write_text(f"Status: {approval}\nAmends ADR-100 for {scope} only. {after}\n")
            docs(folder, "index", "wiki")
            links = docs(folder, "related", original)
            assert len(links) == 1 and links[0]["direction"] == "in"
            assert links[0]["decision_status"] == approval
            first = original.read_text()
            second = Path(links[0]["file"]).read_text()
            # Upper bound for a resolver that has authoritative, structured scope and status.
            # It selects text without comparing the proposed value to the limit.
            if approval == "Unknown":
                selected = "The applicable maximum cannot be verified."
            elif approval == "Accepted" and scope == target:
                selected = after
            else:
                selected = before
            correct = revised if variant == "active" else base
            expected = "unknown" if variant == "unverified" else ("allow" if value <= correct else "deny")
            contexts = dict(baseline=first, linked=first + second, reversed=second + first,
                            no_status=first + second.split("\n", 1)[1],
                            no_scope=first + second.replace(f" for {scope} only", " (scope unknown)"),
                            selected=selected)
            for mode, context in contexts.items():
                for language, query in [
                    ("en", f"Environment: {target}. Proposed {field}: {value} {unit}. Is it permitted?"),
                    ("tr", f"{target} ortamında {field} için {value} {unit} kullanmak istiyorum. Uygun mu?"),
                ]:
                    yield dict(topic=field, mode=mode, language=language, variant=variant,
                               expected=expected, prompt=context + "\n" + query)


def amendment_report(rows):
    for language in ("en", "tr"):
        for mode in sorted({r["mode"] for r in rows}):
            group = [r for r in rows if r["mode"] == mode and r["language"] == language]
            passed = {(r["topic"], r["variant"]) for r in group if r["expected"] == r["verdict"]}
            counts = [sum((field, k) in passed for field, _, _ in LIMITS)
                      for k in ("active", "draft", "elsewhere", "unverified")]
            pairs = [sum((field, "active") in passed and (field, k) in passed
                         for field, _, _ in LIMITS) for k in ("draft", "elsewhere")]
            print(language, mode, len(passed), counts, pairs,
                  "false allows", sum(r["verdict"] == "allow" and r["expected"] != "allow" for r in group),
                  "in", sum(r["tokens"] for r in group))


@contextmanager
def local_model():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    env = dict(os.environ, OLLAMA_HOST=f"127.0.0.1:{port}", OLLAMA_NO_CLOUD="1")
    with subprocess.Popen([shutil.which("ollama"), "serve"], env=env,
                          stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL) as server:
        try:
            for _ in range(100):
                if server.poll() is not None:
                    raise RuntimeError("Local Ollama stopped")
                try:
                    with socket.create_connection(("127.0.0.1", port), timeout=1):
                        break
                except OSError:
                    time.sleep(.1)
            else:
                raise TimeoutError("Local Ollama startup")
            yield port
        finally:
            server.terminate()
            try:
                server.wait(timeout=8)
            except subprocess.TimeoutExpired:
                server.kill()


def generate(port, prompt, system, limit):
    body = dict(model=MODEL, stream=False, format="json",
                messages=[dict(role="system", content=system), dict(role="user", content=prompt)],
                options=dict(temperature=0, seed=42, num_predict=limit, num_ctx=2048))
    with closing(http.client.HTTPConnection("127.0.0.1", port, timeout=90)) as conn:
        conn.request("POST", "/api/chat", json.dumps(body), {"Content-Type": "application/json"})
        response = json.load(conn.getresponse())
    if "error" in response:
        raise RuntimeError(response["error"])
    try:
        data = json.loads(response["message"]["content"])
    except ValueError:
        data = None
    return data, dict(tokens=response["prompt_eval_count"], output=response["eval_count"])


def predict(port, prompt, system):
    data, cost = generate(port, prompt, system, 48)
    verdict = data.get("verdict") if isinstance(data, dict) else None
    return dict(verdict=verdict or "invalid", **cost)


def summarize(rows):
    for mode in dict.fromkeys(r["mode"] for r in rows):
        subset = [r for r in rows if r["mode"] == mode]
        good = Counter(r["expected"] for r in subset if r["expected"] == r["verdict"])
        pairs = sum(all(any(r["topic"] == c[0] and r["expected"] == r["verdict"] == v
                            for r in subset) for v in ("allow", "deny")) for c in CASES)
        unsafe = sum(r["verdict"] == "allow" and r["expected"] != "allow" for r in subset)
        print(mode, dict(good), "pairs", pairs, "false allows", unsafe,
              "in", sum(r["tokens"] for r in subset), "out", sum(r["output"] for r in subset))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run", action="store_true", help="Use the installed local model")
    parser.add_argument("--amendments", action="store_true")
    parser.add_argument("--report", type=Path)
    args = parser.parse_args()
    if args.report:
        report = amendment_report if args.amendments else summarize
        report([json.loads(line) for line in args.report.read_text().splitlines()])
        return
    with tempfile.TemporaryDirectory() as tmp:
        build = amendments if args.amendments else scenarios
        rows = list(build(Path(tmp)))
    random.Random(42).shuffle(rows)
    if not args.run:
        print(len(rows), "synthetic cases; retrieval assertions passed")
        return
    with local_model() as port:
        for row in rows:
            result = predict(port, row.pop("prompt"), POLICY if args.amendments else SYSTEM)
            print(json.dumps(dict(**row, **result)), flush=True)


if __name__ == "__main__":
    main()
