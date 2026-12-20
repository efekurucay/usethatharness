#!/bin/sh
set -eu
cd "$(dirname "$0")/.."

failed=''
check() {
    label=$1
    shift
    if ! "$@"; then
        failed="$failed $label"
    fi
}

check installer sh -n scripts/install-weekly-review.sh
check weekly-review python3 -B tests/weekly_review.py
check rust cargo test --locked --no-fail-fast

if [ -n "$failed" ]; then
    echo "Failed checks:$failed" >&2
    exit 1
fi
