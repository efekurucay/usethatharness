#!/bin/sh
# User-only macOS schedule. Install a private copy independent of the checkout.
set -eu
umask 077
label=dev.usethatharness.weekly-review
domain="gui/$(id -u)"
plist="$HOME/Library/LaunchAgents/$label.plist"
root="${UTH_HOME:-$HOME/.local/share/usethatharness}"
bin="$(command -v uth || true)"
case "$root" in /*) ;; *) echo "Use an absolute UTH_HOME" >&2; exit 1;; esac
case "${1:-install}" in
    remove)
        if launchctl print "$domain/$label" >/dev/null 2>&1; then launchctl bootout "$domain/$label"; fi
        rm -f "$plist"
        if [ -n "$bin" ]; then "$bin" --home "$root" review disable; fi
        exit 0 ;;
    install|install-codex) test -n "$bin" || exit 1 ;;
    *) echo "Expected install, install-codex or remove" >&2; exit 1 ;;
esac
codex_bin=""
if [ "${1:-install}" = install-codex ]; then
    codex_bin="$(command -v codex || true)"
    case "$codex_bin" in /*) ;; *) echo "Install Codex on PATH first" >&2; exit 1;; esac
fi
"$bin" --home "$root" review enable
mkdir -p "$HOME/Library/LaunchAgents"
runner="$root/reviews/weekly_review.py"
install -m 600 "$(dirname "$0")/weekly_review.py" "$runner"
/usr/bin/python3 - "$label" "$runner" "$bin" "$root" "$plist" "$codex_bin" <<'PY'
import os, plistlib, sys
label, runner, binary, root, plist, codex = sys.argv[1:]
args = ["/usr/bin/python3", "-I", runner, "--scheduled", "--uth", binary, "--home", root]
if codex:
    args.extend(["--codex", codex])
config = dict(Label=label, ProgramArguments=args, ProcessType="Background",
              RunAtLoad=True, StartCalendarInterval=dict(Weekday=0, Hour=20, Minute=0),
              EnvironmentVariables={k: os.environ[k] for k in ("CODEX_HOME", "CLAUDE_CONFIG_DIR") if os.environ.get(k)})
with open(plist + ".tmp", "wb") as f:
    plistlib.dump(config, f)
os.replace(plist + ".tmp", plist)
PY
plutil -lint "$plist"
if launchctl print "$domain/$label" >/dev/null 2>&1; then launchctl bootout "$domain/$label"; fi
launchctl bootstrap "$domain" "$plist"
