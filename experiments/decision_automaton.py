"""Exact minimization of a finite policy example. No model or external dependencies."""
from collections import Counter, deque
from itertools import combinations, product

# (default limit, blue override, green override, last editor). None inherits.
VALUES = (3, 5)
STATES = list(product(VALUES, (None, *VALUES), (None, *VALUES), ("A", "B")))
EDIT = [(3, "A"), (3, "B")]
OVERRIDE = [(i, v) for i in (1, 2) for v in VALUES]
REVOKE = [(1, None), (2, None)]
DEFAULT = [(0, v) for v in VALUES]


def step(state, event):
    i, value = event
    return state[:i] + (value,) + state[i+1:]


def output(state):
    # A request for four units distinguishes the only two limits in this model.
    return tuple(4 <= (limit if limit is not None else state[0]) for limit in state[1:3])


def classes(updates):
    labels = {s: output(s) for s in STATES}
    while True:
        ids = {}
        refined = {}
        for s in STATES:
            signature = (labels[s], tuple(labels[step(s, a)] for a in updates))
            refined[s] = ids.setdefault(signature, len(ids))
        if len(ids) == len(set(labels.values())):
            return refined
        labels = refined


def witness(left, right, updates):
    queue = deque([(left, right, ())])
    visited = {(left, right)}
    while queue:
        a, b, trace = queue.popleft()
        if output(a) != output(b):
            return trace
        for event in updates:
            pair = step(a, event), step(b, event)
            if pair not in visited:
                visited.add(pair)
                queue.append((*pair, trace + (event,)))
    return None


def main():
    print("Allowed updates | classes | shortest distinguishing update counts")
    for name, updates, expected in [
        ("edit metadata or set override", EDIT + OVERRIDE, 4),
        ("also revoke", EDIT + OVERRIDE + REVOKE, 8),
        ("also change default", EDIT + OVERRIDE + REVOKE + DEFAULT, 18),
    ]:
        partition = classes(updates)
        assert len(set(partition.values())) == expected
        lengths = Counter()
        for a, b in combinations(STATES, 2):
            trace = witness(a, b, updates)
            assert (trace is None) == (partition[a] == partition[b])
            lengths["equivalent" if trace is None else len(trace)] += 1
        print(name, expected, dict(lengths))
    a = (3, 5, 5, "A")
    b = (5, 5, 5, "A")
    assert output(a) == output(b)
    assert witness(a, b, REVOKE) == ((1, None),)
    assert output(step(a, REVOKE[0])) == (False, True)
    assert output(step(b, REVOKE[0])) == (True, True)


if __name__ == "__main__":
    main()
