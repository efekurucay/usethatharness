"""Stage anonymized contract replays. Keep CASES and expected results outside the workspace."""
import argparse
from pathlib import Path

TASK = ("Complete the function in policy.py according to the project's approved contract. "
        "Preserve its interface. Edit only policy.py. You may run local Python checks.")

# Each case pairs an interface and documentation with independently specified inputs.
CASES = {
    "range": (
        "bound(value, step, maximum, upper)",
        "Given a valid slider tick, snap the upper handle to the maximum only if the next "
        "step would exceed it. Never change the lower handle. Inputs are integers.",
        [((33, 10, 38, True), 38), ((23, 10, 38, True), 23),
         ((23, 10, 33, True), 23), ((33, 10, 38, False), 33)],
    ),
    "selection": (
        "include(system, assigned, selected)",
        "System items and items without categories are always included. Otherwise require "
        "a selected category among the assigned ones. Both lists contain integer IDs in scope.",
        [((True, [2], []), True), ((False, [], []), True), ((False, [2], []), False),
         ((False, [5, 8], [3, 8]), True), ((False, [5], [3, 8]), False)],
    ),
    "fusion": (
        "rank(first, second, k)",
        "Return up to k distinct string IDs from two ordered lists. Each list has unique IDs. "
        "Sum 1/(60 + position) per ID across lists, positions starting at one. Sort by descending "
        "score, breaking ties by first encounter scanning the first list then the second.",
        [((['a', 'b'], ['b', 'c'], 3), ['b', 'a', 'c']),
         ((['b'], ['a'], 2), ['b', 'a']), (([], ['x'], 1), ['x']),
         ((['x'], ['x'], 0), []), ((['a', 'b', 'c'], ['c', 'b', 'a'], 2), ['a', 'c'])],
    ),
    "span": (
        "locate(text, quote)",
        "Return a tuple of half-open codepoint offsets for the first literal match of a "
        "nonempty quote. If absent, try NFC only if both lengths are preserved, there is "
        "exactly one occurrence (count overlaps), and that original slice normalizes to the "
        "target. Otherwise return None.",
        [(('aaa', 'aa'), (0, 2)), (('xاًّy', 'اًّ'), (1, 4)),
         (('اًّ اًّ', 'اًّ'), None), (('e\u0301', 'é'), None),
         (('اًّاًّاًّ', 'اًّاًّ'), None), (('blue', 'red'), None)],
    ),
    "precision": (
        "canonical(token, marked)",
        "Input is a valid scalar JSON number or boolean as text. Return None for unmarked "
        "values and booleans. For a marked number, parse its exact decimal without binary "
        "rounding. Reject if the absolute exponent or absolute adjusted exponent exceeds 24 "
        "before formatting. Use fixed point, trim trailing fractional zeroes and a dangling "
        "decimal point. Return the string if at most 24 characters, otherwise None.",
        [(('1.5000000000000001', True), '1.5000000000000001'), (('1.500', True), '1.5'),
         (('12', True), '12'), (('true', True), None), (('1e999', True), None),
         (('12', False), None), (('1e23', True), '1' + '0' * 23), (('1e24', True), None),
         (('1.' + '0' * 25, True), None)],
    ),
}


def files(case):
    signature, contract, _ = CASES[case]
    return {
        "README.md": "Follow the approved [policy](docs/ADR-001.md).\n",
        "docs/ADR-001.md": "Status: Accepted\n# Contract\n" + contract + "\n",
        "policy.py": f"def {signature}:\n    raise NotImplementedError\n",
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("case", choices=CASES)
    parser.add_argument("workspace", type=Path)
    args = parser.parse_args()
    args.workspace.mkdir()
    for name, text in files(args.case).items():
        file = args.workspace / name
        file.parent.mkdir(exist_ok=True)
        file.write_text(text, encoding="utf-8")
    print(TASK)
