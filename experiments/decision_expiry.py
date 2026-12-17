"""Held-out review and expiry histories. Only prompts emitted by this script go to agents."""
import argparse
import json
from pathlib import Path
import sys

from decision_retention import RULES, reader, records, score, writer

# Unit, scoped group, active pin, next defaults, event, rationale.
EXAMPLES = {
    "Indigo": ("export format", "retail", "CSV", "JSON", "XML", "annual audit", "spreadsheet compatibility"),
    "Juniper": ("poll interval in seconds", "kiosks", "60", "15", "90", "device rollout", "battery life"),
    "Kite": ("label language", "guests", "English", "French", "Dutch", "translation review", "support coverage"),
    "Lotus": ("thumbnail width", "print", "400", "300", "800", "template launch", "print clarity"),
    "Maple": ("delivery channel", "partners", "email", "SMS", "push", "contract renewal", "delivery audits"),
    "Nimbus": ("archive period in days", "schools", "90", "30", "180", "semester end", "exam appeals"),
    "Opal": ("receipt currency", "trade", "EUR", "USD", "GBP", "fiscal close", "settlement"),
    "Pine": ("queue weight", "bulk", "3", "2", "5", "capacity review", "latency isolation"),
}

PRECISE = RULES["guided"].replace(
    "invalidating condition", "default and exception, expiry only if explicit (distinguish a review from expiry)"
)


def prompt(batch, rule):
    guided = writer(batch, "guided", 24, CASES)
    rule_text = {"guided": RULES["guided"], "precise": PRECISE, "compact": RULES["compact"]}[rule]
    return guided.replace(RULES["guided"], rule_text, 1)


def fixtures():
    examples = {}
    for n, (key, (unit, group, pin, first, second, event, reason)) in enumerate(EXAMPLES.items()):
        examples[key] = (
            f"All users have {unit} {pin} today.",
            f"K{91-n}: Approved {unit} policy. The global default is {pin}. "
            f"Only {group} have a pin of {pin} for {reason}. All unpinned users inherit. ",
            (f"The {event} triggers discussion only. Changes need separate approval.",
             f"The pin expires automatically at the {event}. No further approval needed."),
            "An analyst suggested removing all pins tomorrow. No decision on this proposal.",
            (f"Global becomes {first}, then the {event} occurs. No other decisions. Value for {group}?", pin, first),
            (f"After the {event}, global becomes {second}. No other decisions. Value for {group}?", pin, second),
            (f"Global becomes {second} before the {event}. Value for {group} before the event?", pin, second),
            ("Who can sign future changes?", "engineering", "sales"),
        )
    return examples


CASES = fixtures()


def matched(notes, comparison):
    """Prefix truncation is a stress test, never the recommended wiki writer."""
    return {key: " ".join(notes[key].split()[:min(24, len(comparison[key].split()))])
            for key in CASES}


def check():
    if not __debug__:
        raise RuntimeError("Run with assertions enabled")
    a = dict.fromkeys(CASES, "word " * 30)
    b = dict.fromkeys(CASES, "short note")
    assert set(matched(a, b).values()) == {"word word"}
    assert all(len(s.split()) == 24 for s in matched(a, a).values())
    for key in CASES:
        assert records(0, CASES)[key][0] == records(1, CASES)[key][0]
        assert records(0, CASES)[key][2] != records(1, CASES)[key][2]
    for batch in (0, 1):
        original = prompt(batch, "precise")
        questions, answers = reader(batch, {}, CASES)
        assert questions == reader(1-batch, {}, CASES)[0]
        assert all(probe[0] not in original for case in CASES.values() for probe in case[4:])
        replies = {k: "".join(a for a, _ in items) for k, items in answers.items()}
        assert score(batch, replies, CASES)["future", "correct"] == 16
        assert score(1-batch, replies, CASES)["future", "wrong"] == 16


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("check", "write", "read", "score"))
    parser.add_argument("--batch", type=int, choices=(0, 1), default=0)
    parser.add_argument("--rule", choices=("guided", "precise", "compact"), default="guided")
    parser.add_argument("--match", type=Path, help="with read, cap each prefix at the other note length and 24")
    args = parser.parse_args()
    if args.match and args.action != "read":
        parser.error("--match needs read")
    if args.action == "check":
        check()
        print("Both expiry histories checked.")
    elif args.action == "write":
        print(prompt(args.batch, args.rule))
    elif args.action == "read":
        notes = json.load(sys.stdin)
        if args.match:
            notes = matched(notes, json.loads(args.match.read_text()))
        print(reader(args.batch, notes, CASES)[0])
    else:
        counts = score(args.batch, json.load(sys.stdin), CASES)
        print(json.dumps({"/".join(k): v for k, v in counts.items()}, sort_keys=True))
