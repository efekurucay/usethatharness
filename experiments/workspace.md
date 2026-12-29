# Project workspace comparison

Keep the project-specific Windows pilot independent until both implementations can run the same workflow. Use the same Windows machine, checkout revision, dependencies, browser target and synthetic inputs. Record host, version and session mode. Compare direct PTYs separately from persistent sessions.

| Task | Observable result |
| --- | --- |
| Start from a clean checkout using only agent commands | Documented commands open the correct working directories and a reachable preview. Count manual steps. |
| Run a service beside tests | Input reaches only the selected pane. Test failures remain visible and the service stays responsive. |
| Occupy the service port and retry | Identify the conflict, preserve unrelated processes and recover without duplicate services. |
| Change a project command and split direction | Record which files the agent edits, whether a host rebuild is needed and whether unrelated projects change. |
| Close and reopen | Identify retained work, lost state and orphaned processes against the declared session policy. |

Record time to first usable prompt separately from preview readiness. Repeat cold launches and report sample count and median. Measure input-to-frame p50 and p95 over at least 100 keystrokes at idle and under continuous output. Record total process-tree working set after warmup and after closing the preview. Keep only anonymized timings, failures and intervention counts.

Keep reusable terminal, preview and isolation behavior in the shared host. Express command choices and placement in the manifest. Keep domain-specific checks in project scripts. Consider a shared extension only when a concrete workflow cannot be represented and a second project needs it. Replay the same tasks before replacing the independent pilot.

## Shared disposable project

Use Node 22 and run `node experiments/workspace.cjs create` from this checkout. The command prints a temporary project directory and a preview URL. It starts no services. The two ports are available at creation time only. If either is taken later, leave its owner alone and generate another fixture.

For UTH, enter the printed directory, inspect `uth --json workspace plan dev`, then launch `uth workspace desktop --layout dev --url <preview>` with the printed URL. Add `--native` for Rust. For the independent host, open that same directory, run `node ../fixture.cjs serve` from each of `api` and `web` in separate terminals and load the preview. Each URL returns its own marker and PID. Run `node fixture.cjs fail` from the root. Expect exit 7 and the same two PIDs on refresh. Stop only those fixture processes before switching hosts. In tmux mode use `uth workspace stop api` and `uth workspace stop web` from the fixture directory. Remove only the generated directory after the comparison.

Run `node experiments/workspace.cjs check` with UTH on PATH for a self-cleaning CLI baseline. It checks a conflicting listener, rejects a mismatched marker, starts both declared commands and checks the PIDs after a failing test. This does not exercise either desktop UI.

## Host comparison handoff

Start in this checkout with `uth workspace list`, review `uth --json workspace plan dev` and inspect [the manifest](../uth.workspace.json). Use the [desktop setup](../README.md#optional-desktop-workspace) and [smoke tests](ghostty.md#desktop-smoke-test). Run the five tasks above on each candidate. Keep the independent pilot in its own checkout. Compare the project manifest, action runner and verification separately from window rendering. A workflow specific to one project can stay in its scripts.

On macOS, compare direct mode with `UTH_DIRECT_PTY=1 uth workspace desktop` and `uth workspace desktop --native`. For persistence compare `uth workspace desktop` and `uth workspace desktop --native --persistent`. From desktop/native build with `cargo build --locked --release --features smoke` and run `node persistent.cjs` with tmux and the matching CLI installed. The fixture starts a single process in a disposable project, detaches and reconnects from another window. Rebuild without the smoke feature for normal use.

Inspect the actual preview below the toolbar, switch sessions via the palette and reopen a second project. Check the first working directory, service PID and terminal input after switching. Record a pass, failure or untested result per host. Identify the processes counted in each memory sample. Compare like-for-like metrics before recommending a default. The native host still shares the web renderer, so choosing Rust for the host and selecting a terminal engine are separate decisions.

## Local startup check

In a disposable package with a loopback Node dev script and a separate test script, preview with `uth --json workspace init`. Compare the proposal with `uth workspace init --write` and `uth --json workspace list`. No script should have run. Reserve the dev port with an independent listener and start `uth workspace open --hold dev`. Check for the address conflict in `uth workspace read dev` and close only the failed fixture session.

Set a free port in the fixture action and change the second pane to `down`. Configure a local `ready` URL and a service-specific response marker on the action. Start the service, require `uth --json workspace verify dev --wait 10` to pass and record its PID. Check that an unrelated HTTP 200 response fails with `marker_missing` and a stopped service fails with `unavailable`. On macOS with tmux, open `uth workspace desktop --layout dev --url http://127.0.0.1:PORT` using the chosen port. Confirm a preview request, two attached terminals and the same service PID after `uth workspace run test`. The reserved listener must still own its port. Clean up fixture sessions and processes. Direct PTYs start fresh, so launch their service through the layout and check for one instance. Record Windows observations separately.

## Session reuse

In a disposable project, open a shell named like a declared action with `uth workspace open --shell api`. Compare `uth --json workspace plan dev` and `uth --json workspace plan dev --persistent`. Expect the direct plan to describe the configured command and the persistent one to show only the attachment and placement for that pane. Confirm the action never ran and repeat after stopping the fixture session. Test an unrelated name sharing the prefix. The [Rust persistence test](../desktop/native/persistent.cjs) compares the predicted attachment to the actual process across two windows.

## Multi-package placement

Use two directories with the same command name and distinct local marker files. Follow the [two-package example](../README.md#preview-a-layout-without-running-it). Check the draft via stdin, verify no process started, then compare the saved plan with the draft. In each host check both markers, change one directory to a missing path and confirm that validation fails before either command starts. Compare fresh starts separately from tmux reattachment.

## Concurrent readiness

Use one tab per service in a disposable layout. Give each action a distinct loopback endpoint and a literal marker. Measure the elapsed time of consecutive `uth --json workspace verify NAME` processes and a single `uth --json workspace verify --layout dev` process. Include process startup in both measurements. Check request counts and failure reports separately from latency.

In one macOS run with eight HTTP fixtures each delaying its response by 250 ms, separate commands took 2.133 s and the layout command took 0.271 s. Both issued one request per fixture. A single 503 left seven successful results and a nonzero exit. Removing the failing action's probe reported it as unchecked without retrying the seven remaining checks. These timings describe this synthetic workload only.

The [CLI tests](../tests/cli.rs) hold both replies until two requests arrive and alternate the failing endpoint. Only the third round has two successes. This distinguishes concurrent checks from serial execution and catches stale results without setting a machine-dependent timing threshold.
