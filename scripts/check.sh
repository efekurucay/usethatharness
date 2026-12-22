#!/bin/sh
set -eu
cd "$(dirname "$0")/.."

case "${1:-}" in
    ''|--scripts-only) ;;
    *) echo 'Usage: sh scripts/check.sh [--scripts-only]' >&2; exit 2 ;;
esac

failed=''
check() {
    label=$1
    shift
    if ! "$@"; then
        failed="$failed $label"
    fi
}

check installer sh -n scripts/install-weekly-review.sh
check delivery python3 -B tests/delivery.py
check completion python3 -B tests/completion.py
check weekly-review python3 -B tests/weekly_review.py
check initiative-action python3 -B experiments/initiative_action.py check
check weekly-replay python3 -B experiments/weekly_replay.py
if [ "${1:-}" != --scripts-only ]; then
    check rust cargo test --locked --no-fail-fast
fi

if [ -n "$failed" ]; then
    echo "Failed checks:$failed" >&2
    exit 1
fi
