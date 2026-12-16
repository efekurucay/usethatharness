---
name: performance-engineering
description: Check critical paths during feature work or latency investigations involving query fanout, N+1 queries, request waterfalls, caching, typing delay, repeated API requests or repeated model calls. Skip cosmetic edits.
---

# Performance engineering

Work within the active task and existing permissions. On an ordinary feature, inspect only the affected path and choose a cheap check. Expand profiling only when the risk or observed cost warrants it. Reuse project tooling and any existing browser trace.

## Pick a signal

Trace the user action to its first useful result and completion. Mark required dependencies and repeated work. Pick the signal that would expose the likely problem, such as calls per page, input-to-result time, payload size or time to first token. For new behavior, state a testable bound based on the contract. For optimization, record a baseline before editing.

## Inspect the relevant boundary

- **Lists and databases** — Compare one and many records. Count actual queries or remote calls, including lazy loads. Batch, project or paginate when justified. Check ordering, authorization and duplicates. Inspect query plans before proposing indexes.
- **Interactive search** — Keep typing responsive. Debounce expensive requests only if useful. Cancel obsolete work where possible and guard against out-of-order responses. Test rapid input, clearing and a slow first response.
- **Dependent requests** — Parallelize only independent safe reads within resource limits. Prefer deduplication to concurrent duplicates. Check partial failures and cancellation. Avoid speculative costly calls.
- **Rendering and navigation** — Measure the interaction and rendered work. Consider virtualization for expensive lists or bounded prefetch on strong intent. Use optimistic updates only for reversible actions with recovery. Require confirmation for consequential operations.
- **Cache** — Define scope, freshness, invalidation and stale-data behavior first. Isolate users and tenants. Serve stale data during revalidation only where acceptable. Verify cold, warm, changed and failed-refresh cases. Recheck volatile commitments at the point of action.
- **Model and tool loops** — Separate model latency from tool time. Inspect redundant calls, retry bounds, tokens and cost. Stream safe partial results where useful. Avoid replaying writes or sharing sensitive context.

## Verify

Compare equivalent inputs, environments and cache states. For latency distributions include sample size, median and p95 where meaningful. Label noisy or small samples. Prefer deterministic count or correctness assertions in CI over brittle time limits. Confirm the outcome and failure path still work. Report measurements, trade-offs and untested behavior briefly. Never infer a speedup from fewer lines, a passing build or an unexecuted plan.
