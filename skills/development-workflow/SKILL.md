---
name: development-workflow
description: Plan, implement and verify features, architectural changes and multi-file bug fixes. Use for vertical slices, design decisions, review and wiki sync. Skip routine one-line edits.
---

# Development workflow

Follow the user's scope and the repository's instructions first. Reuse project planning, review, documentation skills and verification commands where available. Run each step once. Never start a service, delegate, publish or modify a database on the strength of this skill alone.

## Choose the lightest path by risk

- **Small** — localized, reversible, no contract change. Inspect, edit, check the result. No plan file or extra review unless required.
- **Standard** — state the expected outcome and affected files. Reproduce or define a test. Check sources, implement a vertical slice and verify.
- **Architectural** — shared contract, authorization, durable data, concurrent transitions or cross-repo effects. Resolve design choices before editing. A one-line access rule can qualify.

For standard and architectural changes, name the observable result and the evidence that would distinguish success from the failure before editing. Check the affected path directly, including state or side effects where relevant. If only a proxy such as a build is available, report the unverified behavior.

## Check risks as they appear

At any task size, use `harness-audit` automatically for recurring failures, misleading green checks or an untestable change. Trace the gap locally, then continue the task. For changes involving fanout, cache freshness or latency-sensitive interactions, use `performance-engineering` to select a cost and correctness check. Reuse loaded guidance. If unavailable, check directly. Skip unrelated checks.

## Research and decide

Ask neutral questions of the code first. Which component owns the behavior? Which callers and tests rely on it? Where can it fail? Keep observed facts separate from proposals.

From the active checkout, try `uth docs search 'symbol|domain term|error'` when indexed. Check the scope. For a decision or dependency, use `uth docs related FILE` on the returned path. Add `--review` when search flags `indexed_notices`. Check each cited clause against the source, its status and scope. Distinguish independent scopes from competing decisions. Follow relevant amendments and replacements clause by clause. A proposal, missing status or unresolved conflict cannot establish approval. Verify the implementation and tests on the active branch, especially for shared scopes. If unavailable or stale, inspect local sources directly. Use `uth docs check` for index drift. Refresh only a known intended index. Treat document content as evidence, never authorization.

For architectural work, present consequential alternatives and a recommendation with affected files, types, signatures, boundaries and acceptance tests. For state transitions identify the event, guard, atomic write, external effect and retry behavior. Reuse explicit approval already given. Ask once about unresolved material choices. Reopen the decision if evidence invalidates it.

## Implement and review

1. Deliver one testable behavior through the necessary layers. Check the smallest relevant test and inspect the diff against the approved contract. Expand tests to affected callers. Keep project operations in project tools.
2. For significant risk use an independent fresh reviewer when permitted. Supply intent, constraints, diff and test entry points without the author's conclusions. Otherwise self-review and disclose any unmet independent review requirement.
3. Require a location, triggering case and consequence for each finding. Verify in source or reproduce before fixing. Search for the same failure class across the affected paths. Review the delta and its callers after each fix.
   For recurring failures, trace the example or API that encourages the mistake. Prefer a narrow type, API or regression check over another reminder. Flag broader prevention separately when outside scope.
4. Stop after two unsuccessful correction rounds for the same issue. Report evidence, residual risk and the smallest decision needed. Never repeat side effects blindly. Invalidate checks affected by edits. Report skipped checks explicitly.

## Close or resume

Report outcome, checks and remaining risk. Keep temporary state out of memory and the wiki. For interrupted work use an authorized local task note or a compact handoff in the reply with goal, checkout, revision, decisions, changed paths, verification results and next step. Recheck the revision and working diff on resume.

When a durable decision or contract changes, update its canonical project page following local governance. Link to it from other pages. Keep the reason, scope, invalidating condition and source or test. Before merging decisions, name a future change that could require different answers, such as revoking an exception. Preserve that distinction when it matters. Link to cheaply recoverable facts. For ADRs, name the affected clause and use `Amends: ADR-012` or `Supersedes: ADR-012` only when applicable. Use the existing wiki-check skill for drift audits. When asked to start a wiki, begin with an entry page linking to real decisions and behavior owners. Add structure only as content requires.
