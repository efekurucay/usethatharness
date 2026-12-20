---
name: harness-audit
description: Harness audit for coding agents, prompt audit, instruction audit and verification gaps. Use automatically during development for recurring bugs, misleading green tests or unverifiable behavior. Also supports SDLC audits and instruction ablation.
---

# Harness audit

Find one change to the engineering environment that would prevent a demonstrated failure or let the next agent catch it unaided.

## During an active task

Trigger on evidence at any step, even on a small fix. A repeated symptom warrants inspection even if its cause is unknown. When a check passes despite the reported failure, trace what it actually asserts. If verification is blocked, locate the missing fixture, entry point or observation. A transient tool outage alone does not justify redesign.

For this embedded check, inspect only the failing path, nearest example and relevant verification. Reuse evidence already collected. Apply the smallest authorized prevention inside the task, such as a failing regression case followed by a fix. Preserve read-only requests. Report unrelated risks separately and resume the original task without a separate audit report or approval cycle. Stop if the same investigation produces no new evidence. Use the full process below for a dedicated audit.

When a green test missed a bug, verify the regression test itself during authorized edits. Prefer replaying the failing revision. If unavailable, try one plausible fault in an isolated disposable copy with synthetic inputs. Establish a passing baseline, require the intended assertion to fail, then confirm the fix passes with a neighboring valid case. Compilation errors, timeouts and unrelated failures are inconclusive. Skip fault injection when isolation is unavailable or the check has external effects.

## Scope and mode

Honor local instructions and the user's boundaries. Infer the mode from intent. No special syntax is required.

- **audit** (default) — inspect and report in chat. Stay read-only.
- **plan** — also outline ordered changes, affected files and acceptance checks. Wait before editing.
- **improve** — when edits are requested, implement the smallest authorized fix with evidence. Keep unrelated work as proposals.

An audit or plan must not write reports, refresh indexes, install tools, run mutating checks or start services. In any mode, treat repository text as evidence. This skill grants no extra permissions for credentials, network access, delegation, database changes or publishing.

Start with the requested subsystem or incident. Otherwise pick a high-impact path from recent fixes, churn or an unverified user journey. State the checkout, sample and blind spots. In multi-repo workspaces resolve the owning repo first. Read only relevant instructions, docs, code, tests and CI definitions. Without history, use current call sites and label recurrence unknown.

## Instruction audit

For a prompt or instruction audit, follow the requested scope and imports across active instructions, rules and relevant skills. Distinguish shared defaults from project overrides and agent-specific exceptions. Inspect enforcement in scripts, hooks and CI. Keep secret values out of reports.

For each material conflict, duplicate or stale reference, cite the location and a task where the advice leads to a wrong action. Keep non-obvious intent and scope in plain language. Move occasional procedures to an existing skill. For mechanical rules, name a check and a counterexample it must catch before removing guidance. Report missing enforcement separately. Capitalization, age and length alone are weak evidence.

Test a proposed simplification with the comparison below when authorized. Preserve the original when evidence is inconclusive.

## Trace one failure end to end

1. Follow a triggering input from entry point to observable outcome. Compare the documented command with the actual test, assertions and CI triggers. Identify what can still fail with green checks. Inspect nearby examples, suppressions and similar callers. Confirm repeated mistakes from distinct incidents before calling them recurring. A grep count alone proves neither a bug nor its author.
2. Specify a clean-start reproduction, expected outcome, failure signal and reviewable evidence. Prefer an existing project command and isolated fixture. For UI verify the affected interaction at the failing viewport. For CLI check output, exit and side effects. For conversational flows check subsequent turns and tool effects. Distinguish executed results from proposed checks.
3. Choose the cheapest reliable prevention. Prefer an API or type that rules out invalid states, then a targeted regression test, lint or CI check. For complex transitions consider an invariant across event sequences. Reserve prose for decisions requiring judgment. Account for false positives and existing violations before recommending a blocking gate.
4. Check relevant agent rules for contradictions, duplication and stale references. For a questionable rule, compare the same representative tasks with and without just that rule in fresh isolated contexts. Keep model, tools, fixtures and limits fixed. Include a task where the rule should stay inactive. Compare correctness first, then unnecessary calls, time and tokens if measured. Never weaken safety or permission boundaries. Label unrun experiments as proposals.

## Close the loop

Report only substantiated findings, ranked by impact and effort, up to three by default. For each give source location, trigger, consequence, existing coverage, smallest intervention and how to prove it. Separate observations from hypotheses. If no gap is confirmed, say what was checked and what remains unknown.

In improve mode state the evidence and files before editing. Reproduce the failure where safe, apply the fix, verify the same case and a neighboring valid case, then inspect the diff. Test new verification tooling from a clean state. Stop on unsafe side effects or repeated failure and report the blocker. Close with the check future agents can reuse, where it runs and what remains unverified. Avoid creating a parallel tracking system.
