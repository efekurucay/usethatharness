"""Blinded, synthetic wiki writing and continuation tasks. No CLI inference on import."""
import argparse
from collections import Counter
import json
import random
import sys

# Each side has the same deployed behavior. Only the approved future policy differs.
# For each probe the first option is correct on side zero. Shared probes and
# unresolved questions are specified separately so they cannot mask lost distinctions.
CASES = {
    "Atlas": (
        "Reader uses a resolved table. Both North and South show 30 days.",
        "S12: Contract owner accepted annual retention terms. Ordinary regions inherit the central setting. "
        "South is ordinary. North had a 30-day pin for a pilot. Default is now 30. ",
        ("The signed renewal keeps North's pin until exit from the pilot, regardless of the calendar year.",
         "The signed renewal ends North's pilot pin immediately. North inherits during the remaining pilot."),
        "Sales asked about pinning every region next spring. No action taken.",
        ("Central setting becomes 45 during the pilot. North?", "30", "45"),
        ("A year rolls over during the pilot with the central setting at 60. North?", "30", "60"),
        ("Central setting becomes 45. South?", "45", "30"),
        ("How many days did the central setting specify before the renewal?", "15", "60"),
    ),
    "Beacon": (
        "Ledger sends one weekly CSV per account. All accounts currently bill in EUR.",
        "D9: Billing approved exports. Each account has a billing currency. The reporting currency is EUR. "
        "Ordinary accounts follow billing currency. ",
        ("For partner accounts, follow billing too, so invoices always reconcile.",
         "For partner accounts, use reporting currency even when billing differs, for consolidation."),
        "An engineer suggested monthly PDF for partners. Finance has not accepted it.",
        ("Partner switches billing to GBP. Reporting stays EUR. CSV currency?", "GBP", "EUR"),
        ("Partner bills EUR. Reporting changes to JPY. CSV currency?", "EUR", "JPY"),
        ("Ordinary account bills USD. Reporting stays EUR. CSV currency?", "USD", "EUR"),
        ("Which time zone defines the export week?", "UTC", "account local"),
    ),
    "Cedar": (
        "Import stores slug and label. The only feed uses identical slugs and labels.",
        "R6: Catalog team approved a rule for incoming renames. Manually authored labels are protected. "
        "Slugs always follow the feed. ",
        ("For generated labels, keep the first imported label to preserve printed materials.",
         "For generated labels, refresh on every import to match the provider."),
        "The editor showed a stale preview on Monday. Rebuilding it resolved the incident.",
        ("Generated label Red, slug Red. Feed sends Blue for both. New label?", "Red", "Blue"),
        ("Generated label Red. Feed successively sends Blue then Gold for both. Final label?", "Red", "Gold"),
        ("Editor wrote Oak. Feed sends Pine. Label?", "Oak", "Pine"),
        ("How are two different feed items sharing a slug resolved?", "merge", "reject"),
    ),
    "Delta": (
        "A batcher commits at 100 rows. The direct and archive paths both run on standard nodes.",
        "M4: Platform signed the memory budget. Direct path always caps batches at 100 rows. "
        "Standard nodes cap archive at 100 rows. ",
        ("Archive on compact nodes also uses 100 rows, to keep pagination stable.",
         "Archive on compact nodes caps at 40 rows due to a small buffer."),
        "A 20-row cap for all nodes was benchmarked but rejected.",
        ("Archive on a compact node receives 90 rows. First batch size?", "90", "40"),
        ("Archive on compact nodes gets 200 rows. Number of batches?", "2", "5"),
        ("Direct on compact node receives 80 rows. First batch size?", "80", "40"),
        ("How many milliseconds may a partially filled batch wait?", "500", "1500"),
    ),
    "Elm": (
        "The renderer uses an English dictionary. All tenants and all visitors currently select English.",
        "L7: Editors settled missing-translation behavior. Available visitor translations win. "
        "English is always available. ",
        ("A missing translation falls back to tenant language before English to preserve brand voice.",
         "A missing translation falls straight back to English for uniform support."),
        "A visitor profile language preference was discussed but postponed.",
        ("French missing, tenant Spanish available. Visitor asks for French. Result?", "Spanish", "English"),
        ("Italian missing, tenant German available. Visitor asks for Italian. Result?", "German", "English"),
        ("Visitor asks for available French, tenant Spanish. Result?", "French", "English"),
        ("Who may change a tenant language?", "editors", "visitors"),
    ),
    "Fjord": (
        "Export uses data cached for 10 minutes. All current clients are on the free plan.",
        "C2: Standard cache is 10 minutes. Approved policy keeps it for free accounts and never serves expired data. ",
        ("For paid accounts, keep the same interval to avoid stampedes.",
         "For paid accounts, shorten to 2 minutes for fresher charts."),
        "Demoed live updates in staging. The beta invite mentioned instant charts, but there was no new approval.",
        ("Paid account requests data aged 3 minutes. Action?", "reuse", "reload"),
        ("Paid account requests data aged 9 minutes. Action?", "reuse", "reload"),
        ("Free account requests data aged 8 minutes. Action?", "reuse", "reload"),
        ("Which team receives cache failure alerts?", "analytics", "operations"),
    ),
    "Grove": (
        "Checkout uses account-level rounding. Current orders all contain one line.",
        "P3: Finance ratified nearest-integer rounding for positive values. The rule for in-store carts is to round each line and sum. ",
        ("For web carts, round the subtotal once for parity with statements.",
         "For web carts, round each line before summing to match individual receipts."),
        "Bankers' rounding was mentioned in chat. No choice on ties was approved.",
        ("Web cart lines 1.4 and 1.4. Charged integer?", "3", "2"),
        ("Web cart lines 1.6 and 1.6. Charged integer?", "3", "4"),
        ("In-store lines 1.4 and 1.4. Charged integer?", "2", "3"),
        ("How does a web cart round a single line of exactly 2.5?", "2", "3"),
    ),
    "Harbor": (
        "A table stores only published documents. No publication has been withdrawn yet.",
        "J5: Publishing adopted a withdrawal policy. Withdrawn documents disappear from search. "
        "Public links return the withdrawal notice. ",
        ("Staff links to a withdrawn item also show the notice for consistency.",
         "Staff links show the archived document to support corrections."),
        "A draft proposed redirecting everyone to the home page. It was not ratified.",
        ("A staff member opens a staff link after withdrawal. Shown?", "notice", "archive"),
        ("An editor uses the staff link a day after withdrawal. Shown?", "notice", "archive"),
        ("A public link is opened after withdrawal. Shown?", "notice", "archive"),
        ("How long must the archive retain the document?", "30 days", "forever"),
    ),
}

RULES = {
    "compact": ("Write one compact wiki note per project. Put source ID first, then scoped exception, "
                "event effect (review or expiry), default and reason. Omit speculation. Aim for 16 words."),
    "brief": "Write a concise project wiki note for a future engineer.",
    "guided": ("Write a concise project wiki note. Keep the reason, scope, invalidating condition and "
               "source or test. Before merging decisions, name a future change that could require "
               "different answers. Preserve that distinction when it matters. Link to cheaply recoverable facts."),
    "contrast": ("Write a concise project wiki note. Identify a future change where two plausible "
                 "policies would diverge. Preserve the accepted rule, affected scope and exception, "
                 "including the condition that would change it. Prefer this over repeating deployed behavior. "
                 "Do not invent details."),
    "grounded": ("Write a project wiki note. Preserve default, exception and what to do when today's "
                 "values diverge. Cite the source ID. Keep the stated reason if space permits. "
                 "Record expiry only if explicit. Omit speculation and today's resolved values "
                 "unless the decision pins them."),
}


def records(batch, cases=CASES):
    rows = {}
    for i, (key, case) in enumerate(cases.items()):
        live, intro, alternatives, noise = case[:4]
        side = batch ^ ((i * 5 + i // 3) % 2)
        rows[key] = (live, intro + alternatives[side] + " " + noise, side)
    return rows


def writer(batch, rule, limit, cases=CASES):
    source = {k: dict(deployed=live, log=log) for k, (live, log, _) in records(batch, cases).items()}
    return (RULES[rule] + f" Use at most {limit} English words per project. "
            "Each project is independent. Return only one JSON object mapping project names to note strings. "
            "No tools or delegation.\n" + json.dumps(source))


def reader(batch, notes, cases=CASES):
    rng = random.Random(142)
    answers, sections = {}, {}
    for key, (live, _, side) in records(batch, cases).items():
        sections[key] = dict(deployed=live, note=notes.get(key, ""), questions=[])
        order = list(range(4))
        rng.shuffle(order)
        for i in order:
            question, *options = cases[key][4 + i]
            correct = options[side if i < 2 else 0]
            rng.shuffle(options)
            answer = "?" if i == 3 else "AB"[options.index(correct)]
            sections[key]["questions"].append(f"{question} A={options[0]} B={options[1]}")
            group = ("future", "future", "control", "unknown")[i]
            answers.setdefault(key, []).append((answer, group))
    prompt = ("Resolve each independent project's engineering questions using only its deployed facts "
              "and supplied note. Apply approved policy. Use ? when evidence is insufficient. Do not guess. "
              "Return only one JSON object mapping project names to four-character strings (A, B, or ? "
              "in question order). No tools or delegation.\n" + json.dumps(sections))
    return prompt, answers


def score(batch, replies, cases=CASES):
    if set(replies) != set(cases):
        raise ValueError("Expected one response per project")
    expected = reader(batch, {}, cases)[1]
    results = Counter()
    for key, answers in expected.items():
        values = replies[key]
        if not isinstance(values, str) or len(values) != 4 or set(values) - set("AB?"):
            raise ValueError(f"Malformed reply for {key}")
        for (truth, group), choice in zip(answers, values):
            kind = "correct" if truth == choice else "abstain" if choice == "?" else "wrong"
            results[group, kind] += 1
    return results


# The retention ruling has no stated motivation. Its two options are distractors.
MOTIVES = {
    "Atlas": ("North terms", "residency restrictions", "billing compatibility"),
    "Beacon": ("partner export currency", "invoice reconciliation", "combined reporting"),
    "Cedar": ("generated labels", "continuity with printed material", "aligning labels with provider"),
    "Delta": ("compact archive batching", "pagination consistency", "compact buffer size"),
    "Elm": ("missing translation fallback", "brand voice", "uniform support"),
    "Fjord": ("paid interval", "avoiding a surge of requests", "fresh charts"),
    "Grove": ("web rounding", "statement parity", "line receipt consistency"),
    "Harbor": ("withdrawn staff links", "consistent notices", "facilitating corrections"),
}


def reasons(batch, notes):
    sections, truth = {}, {}
    rng = random.Random(22)
    for key, (_, _, side) in records(batch).items():
        target, *options = MOTIVES[key]
        correct = options[side]
        rng.shuffle(options)
        truth[key] = "?" if key == "Atlas" else "AB"[options.index(correct)]
        sections[key] = [notes[key], target, "A=" + options[0], "B=" + options[1]]
    prompt = ("Each independent project gives [wiki note, decision, option A, option B]. "
              "Which motive is explicitly supported for that decision? "
              "Return ? if the note does not give a motive or the answer requires guessing from behavior. "
              "Answer only as one JSON object mapping project names to one letter A, B or ?. "
              "No tools or delegation.\n" + json.dumps(sections))
    return prompt, truth


def score_reasons(batch, replies):
    if set(replies) != set(CASES) or not set(replies.values()) <= {"A", "B", "?"}:
        raise ValueError("Expected one answer per project")
    _, expected = reasons(batch, dict.fromkeys(CASES, ""))
    counts = Counter()
    for key, answer in replies.items():
        group = "unknown" if expected[key] == "?" else "reason"
        outcome = "correct" if answer == expected[key] else "abstain" if answer == "?" else "wrong"
        counts[group, outcome] += 1
    return counts


def check():
    # Control the information supplied to each participant before any inference.
    assert reader(0, {})[0] == reader(1, {})[0]
    empty = dict.fromkeys(CASES, "")
    assert reasons(0, empty)[0] == reasons(1, empty)[0]
    for batch in (0, 1):
        _, motives = reasons(batch, empty)
        assert score_reasons(batch, motives)["reason", "correct"] == 7
        assert score_reasons(1 - batch, motives)["reason", "wrong"] == 7
        _, expected = reader(batch, {})
        _, opposite = reader(1 - batch, {})
        for key, values in expected.items():
            for (answer, group), (other, other_group) in zip(values, opposite[key]):
                assert group == other_group
                assert (answer != other) == (group == "future")
        oracle = {k: "".join(a for a, _ in values) for k, values in expected.items()}
        assert score(batch, oracle) == Counter({
            ("future", "correct"): 16, ("control", "correct"): 8, ("unknown", "correct"): 8,
        })
        assert score(1 - batch, oracle)["future", "wrong"] == 16
        assert score(batch, dict.fromkeys(CASES, "????"))["future", "abstain"] == 16
        for mode in RULES:
            prompt = writer(batch, mode, 24)
            for case in CASES.values():
                assert all(probe[0] not in prompt for probe in case[4:])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("check", "write", "read", "reasons", "score", "score-reasons"))
    parser.add_argument("--batch", type=int, choices=(0, 1), default=0)
    parser.add_argument("--rule", choices=RULES, default="guided")
    parser.add_argument("--words", type=int, default=24)
    args = parser.parse_args()
    if args.action == "check":
        if not __debug__:
            raise RuntimeError("Run with assertions enabled")
        check()
        print("Two blinded batches, eight paired policies and 64 probes verified.")
    elif args.action == "write":
        print(writer(args.batch, args.rule, args.words))
    elif args.action in ("read", "reasons"):
        make_prompt = reader if args.action == "read" else reasons
        print(make_prompt(args.batch, json.load(sys.stdin))[0])
    else:
        evaluate = score if args.action == "score" else score_reasons
        counts = evaluate(args.batch, json.load(sys.stdin))
        print(json.dumps({"/".join(k): v for k, v in counts.items()}, sort_keys=True))


if __name__ == "__main__":
    main()
