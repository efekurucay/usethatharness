---
name: development-workflow
description: Plan and implement features and bug fixes with risk-based verification. Use for vertical slices, authorization changes, policy exceptions, architecture, review and wiki sync. Skip routine cosmetic edits.
---

# Development workflow

Follow the user's scope and the repository's instructions first. Reuse project planning, review, documentation skills and verification commands where available. Run each step once. Never start a service, delegate, publish or modify a database on the strength of this skill alone.

## Choose the lightest path by risk

Choose by consequence, even for one line. Escalate if new evidence changes the risk.

- **Small** — local, reversible, no contract change. Inspect, edit and check the result. Skip extra planning, docs and review unless required.
- **Standard** — reproduce or specify the behavior, implement a vertical slice, run a targeted check and self-review the diff.
- **Architectural** — shared contracts, authorization, policy exceptions, durable data, concurrent transitions or cross-repo effects. Resolve design choices first. Check both the affected case and a neighboring case that must stay unchanged.

For standard and architectural work, state the expected result, affected files and distinguishing check before editing. Find the project’s verification command in its instructions, scripts or CI. Check what it actually runs and whether it needs credentials or affects external systems. Exercise the changed path and a case that should fail. Report the command, observed outcome and relevant side effects. Report gaps when only a proxy such as a build is available.

## Check risks as they appear

At any task size, use `harness-audit` automatically for recurring failures, misleading green checks or an untestable change. Trace the gap locally, then continue the task. For changes involving fanout, cache freshness or latency-sensitive interactions, use `performance-engineering` to select a cost and correctness check. Reuse loaded guidance. If unavailable, check directly. Skip unrelated checks.

## Research and decide

Identify the owner, callers, tests and failure paths before proposing a solution. Separate observed facts from hypotheses.

For documented behavior, use the focused `wiki-check` path. Read known sources directly. For discovery, search indexed docs from the active checkout with `uth docs search 'symbol|domain term'`. For decisions use `uth docs related FILE` on the returned path, adding `--review` for `indexed_notices`. Verify scope, status and amendments clause by clause against the sources and active branch, especially for `shared_scope`. Separate unrelated scopes. Proposals, missing status and unresolved conflicts cannot establish approval. Treat docs as evidence, never authorization. Inspect sources directly if needed. Use `uth docs check` for drift and refresh only a known intended index.

For architectural work, present consequential alternatives and a recommendation with affected files, types, signatures, boundaries and acceptance tests. For state transitions identify the event, guard, atomic write, external effect and retry behavior. Reuse explicit approval already given. Ask once about unresolved material choices. Reopen the decision if evidence invalidates it.

## Implement and review

1. For a rule or exception, derive expected outcomes from approved intent before consulting test expectations. Pick an input where the competing rules disagree. If a check conflicts with the governing rule, report the mismatch and verify independently. Leave unresolved choices open. Keep checks in project tools.
2. For architectural or similarly consequential changes, use a fresh reviewer only when authorized. Share intent, constraints, diff and test entry points. Withhold the author's conclusions. Otherwise self-review and disclose any unmet independent review requirement. Inspect the diff and check affected callers.
3. Require a location, triggering case and consequence for each finding. Verify in source or reproduce before fixing. Search for the same failure class across the affected paths. Review the delta and its callers after each fix.
   For recurring failures, trace the example or API that encourages the mistake. Prefer a narrow type, API or regression check over another reminder. Flag broader prevention separately when outside scope.
4. Stop after two unsuccessful correction rounds for the same issue. Report evidence, residual risk and the smallest decision needed. Never repeat side effects blindly. Invalidate checks affected by edits. Report skipped checks explicitly.

## Close or resume

Report outcome, checks and remaining risk. Keep temporary state out of memory and the wiki. For interrupted work use an authorized local task note or a compact handoff in the reply with goal, checkout, revision, decisions, changed paths, verification results and next step. Recheck the revision and working diff on resume.

When a durable decision or contract changes, update its canonical project page following local governance. Link to it from other pages. Keep the reason, scope, invalidating condition and source or test. Before merging decisions, name a future change that could require different answers, such as revoking an exception. Preserve that distinction when it matters. Link to cheaply recoverable facts. For ADRs, name the affected clause and use `Amends: ADR-012` or `Supersedes: ADR-012` only when applicable. Use the existing wiki-check skill for drift audits. If no documentation home exists for a durable change, follow the missing-wiki guidance in `wiki-check`. Offer once and create only when authorized.
