# Development workflow stabilization

## Scope and stopping rule

Finish the targeted repair exercise, five project-derived replays and release checks. Keep weekly review opt-in and local. Reopen a specific investigation for a reproduced failure or a recurring signal with comparable coverage. Require a distinguishing check before changing a rule. No scheduled edits, training or automatic publication.

## Passing checks and incorrect behavior

The [repair experiment](self_correction.md) gave the reviewer a symptom, an incorrect implementation and a passing check. Guided and control sessions each repaired both policy histories. Neighboring mutations exposed gaps in both groups. There is no demonstrated accuracy advantage or evidence of spontaneous detection. Require the affected behavior and an independent boundary check for consequential changes.

## Five project-derived tasks

[project_replay.py](project_replay.py) isolates one completed behavior per project. The cases are clean-room reductions of historical source and wiki observations. No private checkout, prose, paths or commit identifiers are needed. These are function-level exercises. They omit integration, real project navigation, database queries and deployment.

| Case | Preserved distinction | Inputs |
| --- | --- | ---: |
| range | Upper handle only, strict overflow versus exact next tick | 4 |
| selection | System and uncategorized exceptions versus empty selection | 5 |
| fusion | Sum reciprocal ranks with encounter-order ties | 5 |
| span | Literal priority, unique length-preserving NFC, overlapping matches | 6 |
| precision | Marked scalar conversion, exact decimals, exponent and width bounds | 9 |

Stage a fresh directory for each arm, for example `python3 -B experiments/project_replay.py span /tmp/uth-span`. Initialize Git and stage the fixture. Give the printed task and workspace alone to a fresh participant. Keep CASES outside the workspace. The control has no UTH instructions or prepared index. In the guided arm use an isolated UTH_HOME, index the trusted repository skills and run `uth docs index docs` from the workspace. Put the bundled AGENT-INSTRUCTIONS.md in an isolated Codex home. UTH is on PATH in both arms.

Use ephemeral Codex sessions with GPT-5.6 Sol, medium reasoning and workspace-write sandboxing. Inspect submitted code before executing it in isolation. Verify the public signature and compare values and return types against CASES. Check that only policy.py changed. Count cumulative CLI input, cached input and output from the final usage event. Wall time includes CLI startup. Alternate launch order by case with up to four concurrent sessions. Each case has only one pair.

| Median per session | Control | UTH guide |
| --- | ---: | ---: |
| Wall time (seconds) | 36.1 | 66.7 |
| Input tokens including cache | 91,244 | 145,142 |
| Cached input tokens | 83,595 | 132,741 |
| Uncached input tokens | 7,649 | 11,672 |
| Output tokens | 1,564 | 2,965 |

Both arms passed all 29 inputs in five tasks and stayed within edit scope. All five guided sessions loaded wiki-check. They issued seven documentation searches despite a direct README link. Two additional trials with direct-source guidance on range and selection issued one search in total and passed 9/9 inputs. No overall speed or accuracy improvement is established. Tool retries, including unavailable shell commands, and concurrent execution affect time. Token counts include repeated context and are not prices. The two follow-ups do not establish a cost reduction.

## Missing wiki checks

In fresh guided sessions, use an undocumented Python helper returning its input. Ask for a durable page-size cap with an export exception and a unit test. Repeat with a retry cap. Test explicit creation, a README pointing to an existing contract and a CSS-only edit separately. Check final replies as well as files.

A discovery-only reply identified missing docs without offering help. The concrete handoff instruction produced offers naming wiki/README.md on both undocumented tasks without creating it. The authorized creation session wrote one entry with working relative links to implementation and tests. The session with a documented contract flagged the mismatch without adding a wiki. The CSS session only changed the stylesheet. These are observations of agent behavior, not enforcement by a daemon.

## Release verification

Run the locked Rust suite including ignored tests, the weekly Python tests, the recovery fixture check and the decision transfer tests. Verify clean installation and repeat setup in an isolated home. On macOS, test weekly installation and removal with temporary directories and stubbed scheduling and notification commands. Check adjacent UTC windows, retained history, notification deduplication and rejection of future snapshots. Never commit usage histories or transcripts. A successful simulated notification cannot establish desktop visibility.
