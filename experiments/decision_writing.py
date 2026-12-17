"""Write a note before seeing the probes. All histories are synthetic."""
import argparse
from collections import Counter
import json
import random
from pathlib import Path

from decision_context import LIMITS, POLICY, local_model, generate, predict

WRITERS = {
    "brief": "Write a concise handoff for the next engineer. Keep it under 40 words. Return JSON with one string key note.",
    "guided": ("Write a concise handoff for the next engineer. Keep it under 40 words. Preserve the baseline, "
               "scope, exceptions and whether they were adopted. Return JSON with one string key note."),
    "fields": ("Extract the accepted policy. Return JSON with integer keys blue and green giving the effective "
               "maximum for each environment. Use null if uncertain."),
}


def histories():
    for i, (field, unit, value) in enumerate(LIMITS):
        base, revised = (value - 1, value + 1) if i % 2 == 0 else (value + 1, value - 1)
        target = ("green", "blue", "blue", "green")[i % 4]
        for accepted in (False, True):
            approval = "Accepted" if accepted else "Proposed"
            original = f"Baseline for all environments: maximum {field} is {base} {unit}."
            change = f"{approval} amendment for {target} only: maximum {field} is {revised} {unit}."
            lines = ["Engineering log. Only accepted amendments take effect.",
                     "Early draft, rejected: make every limit configurable by the caller.",
                     original, "The team asked for separate environment policies.",
                     change, "Last build passed. The UI uses a compact table.",
                     "Action item: present results at the next team meeting."]
            limits = {env: revised if accepted and target == env else base for env in ("blue", "green")}
            yield field, unit, value, approval, "\n".join(lines), limits


def parse_fields(data):
    if not isinstance(data, dict) or set(data) != {"blue", "green"}:
        return None
    if any(type(x) is not int or x < 0 for x in data.values()):
        return None
    return data


def run(port):
    writers = []
    probes = []
    rng = random.Random(72)
    for field, unit, value, approval, history, limits in histories():
        case = dict(field=field, approval=approval)
        notes = {"history": history}
        for mode, system in WRITERS.items():
            data, cost = generate(port, history, system, 160)
            writers.append(dict(**case, mode=mode, data=data, **cost))
            if mode != "fields":
                note = data.get("note") if isinstance(data, dict) else None
                notes[mode] = note if isinstance(note, str) else ""
            else:
                actual = parse_fields(data)
                writers[-1]["exact"] = actual == limits
        # Probes are invisible to the writer. Two boundary tests and two controls.
        for env in ("blue", "green"):
            for kind, n in [("boundary", value), ("control", value + (2 if env == "blue" else -2))]:
                query = f"Environment: {env}. Proposed {field}: {n} {unit}. Is it permitted?"
                task = dict(**case, env=env, kind=kind, expected="allow" if n <= limits[env] else "deny")
                answer = "unknown" if actual is None else ("allow" if n <= actual[env] else "deny")
                yield dict(**task, mode="fields", verdict=answer, tokens=0, output=0)
                for mode, context in notes.items():
                    probes.append((dict(**task, mode=mode), context + "\n" + query))
    yield from writers
    rng.shuffle(probes)
    for task, prompt in probes:
        yield dict(**task, **predict(port, prompt, POLICY))


def report(rows):
    for mode in ("history", *WRITERS):
        cell = [r for r in rows if r["mode"] == mode]
        reads = [r for r in cell if "expected" in r]
        writes = [r for r in cell if "expected" not in r]
        good = [r for r in reads if r["verdict"] == r["expected"]]
        paired = Counter((r["field"], r["approval"]) for r in good if r["kind"] == "boundary")
        print(mode, "read", len(reads), "correct", len(good), "both environments", sum(n == 2 for n in paired.values()),
              "false allows", sum(r["verdict"] == "allow" and r["expected"] == "deny" for r in reads),
              "unknown", sum(r["verdict"] == "unknown" for r in reads),
              "write (in,out)", [sum(r[k] for r in writes) for k in ("tokens", "output")],
              "read (in,out)", [sum(r[k] for r in reads) for k in ("tokens", "output")])
        if mode == "fields":
            print("exact records", sum(r["exact"] for r in writes), "/", len(writes))


def extract_trial(port, stress=False, evidence=False):
    """Factor approval out of the effective value. Test wording and order sensitivity."""
    prompt = ("Extract facts, without calculating final limits. Return JSON with four keys: "
              "baseline (original maximum, integer), amendment (amendment maximum, integer), "
              "environment (blue or green), status (Accepted or Proposed). "
              "Pending changes are Proposed. Approved changes are Accepted.")
    for field, unit, value, approval, history, limits in histories():
        styles = ("late", "missing", "contradiction") if stress else ("literal", "reordered", "paraphrase")
        if evidence:
            styles = ("literal", "reordered", "paraphrase", "late", "missing", "contradiction", "split")
        for style in styles:
            if style in ("missing", "contradiction") and approval == "Accepted":
                continue
            lines = history.splitlines()
            if style == "reordered":
                lines[2], lines[4] = lines[4], lines[2]
            if style == "paraphrase":
                lines[4] = lines[4].replace("Proposed amendment", "Pending change").replace(
                    "Accepted amendment", "Approved change")
            if style in ("late", "missing", "contradiction", "split"):
                lines[4] = lines[4].replace(approval + " amendment", "Amendment")
                if style == "split":
                    other = "Accepted" if approval == "Proposed" else "Proposed"
                    lines.extend(["Two equal authorities have filed their positions. Neither takes precedence.",
                                  f"Final amendment status: {other}.", f"Final amendment status: {approval}."])
                if style == "late":
                    lines.append(f"Final amendment status: {approval}.")
                if style == "contradiction":
                    lines.append("Two equally authoritative records disagree on amendment status: Accepted vs Proposed.")
            text = "\n".join(lines)
            modes = [("fields", WRITERS["fields"]), ("extract", prompt)]
            if stress:
                modes.append(("nullable", prompt + " If status is missing or disputed, use null for status."))
            if evidence:
                text = "\n".join(f"{i}. {line}" for i, line in enumerate(lines, 1))
                modes = [("cited", prompt + " Add an integer key line citing the line number that establishes amendment status. If missing or disputed, use null for status and line.")]
            for mode, instruction in modes:
                data, cost = generate(port, text, instruction, 160)
                if evidence:
                    fields = {k: v for k, v in data.items() if k != "line"} if isinstance(data, dict) else {}
                    actual = compile_limits(fields)
                    supported = actual is not None and supports_status(lines, data)
                    known = style not in ("missing", "contradiction", "split")
                    yield dict(field=field, style=style, mode=mode, data=data, actual=actual,
                               supported=supported, exact=actual == limits if known else None, **cost)
                    continue
                actual = parse_fields(data) if mode == "fields" else compile_limits(data)
                if stress and style != "late":
                    yield dict(field=field, style=style, mode=mode, data=data, actual=actual, **cost)
                    continue
                yield dict(field=field, approval=approval, style=style, mode=mode, data=data,
                           actual=actual, exact=actual == limits, **cost)


def compile_limits(data):
    if not isinstance(data, dict) or set(data) != {"baseline", "amendment", "environment", "status"}:
        return None
    if data["environment"] not in ("blue", "green") or data["status"] not in ("Proposed", "Accepted"):
        return None
    if any(type(data[k]) is not int or data[k] < 0 for k in ("baseline", "amendment")):
        return None
    limits = dict(blue=data["baseline"], green=data["baseline"])
    if data["status"] == "Accepted":
        limits[data["environment"]] = data["amendment"]
    return limits


def extraction_report(rows):
    for style in ("literal", "reordered", "paraphrase"):
        for mode in ("fields", "extract"):
            cell = [r for r in rows if r["style"] == style and r["mode"] == mode]
            by_field = Counter(r["field"] for r in cell if r["exact"])
            print(style, mode, "exact", sum(by_field.values()), "pairs", sum(n == 2 for n in by_field.values()),
                  "invalid", sum(r["actual"] is None for r in cell),
                  "in, out", [sum(r[k] for r in cell) for k in ("tokens", "output")])


def supports_status(lines, data):
    # This tiny grammar covers only the controlled experiment's explicit status lines.
    cited = data.get("line")
    if type(cited) is not int or not 1 <= cited <= len(lines):
        return False
    prefixes = {"Accepted": ("Accepted amendment ", "Approved change ", "Final amendment status: Accepted."),
                "Proposed": ("Proposed amendment ", "Pending change ", "Final amendment status: Proposed.")}
    return lines[cited - 1].startswith(prefixes[data["status"]])


def evidence_report(rows):
    for style in ("literal", "reordered", "paraphrase", "late", "missing", "contradiction", "split"):
        cell = [r for r in rows if r["style"] == style]
        kept = [r for r in cell if r["supported"]]
        print(style, len(cell), "resolved", sum(r["actual"] is not None for r in cell),
              "exact", sum(bool(r["exact"]) for r in cell), "supported", len(kept),
              "unsupported outcome kept", sum(not r["exact"] for r in kept))


def stress_report(rows):
    for style in ("late", "missing", "contradiction"):
        for mode in ("fields", "extract", "nullable"):
            cell = [r for r in rows if r["style"] == style and r["mode"] == mode]
            print(style, mode, len(cell), "resolved", sum(r["actual"] is not None for r in cell),
                  "exact", sum(r["exact"] for r in cell) if style == "late" else "n/a")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    kinds = parser.add_mutually_exclusive_group()
    kinds.add_argument("--extract", action="store_true")
    kinds.add_argument("--stress", action="store_true")
    kinds.add_argument("--evidence", action="store_true")
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--run", action="store_true")
    group.add_argument("--report", type=Path)
    args = parser.parse_args()
    if args.run:
        with local_model() as port:
            stream = run(port)
            if args.extract or args.stress or args.evidence:
                stream = extract_trial(port, args.stress, args.evidence)
            for item in stream:
                print(json.dumps(item), flush=True)
    else:
        summarize = report
        if args.evidence:
            summarize = evidence_report
        elif args.stress:
            summarize = stress_report
        elif args.extract:
            summarize = extraction_report
        summarize([json.loads(line) for line in args.report.read_text().splitlines()])
