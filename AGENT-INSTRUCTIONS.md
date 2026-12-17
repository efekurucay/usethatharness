## Local discovery (uth)

- During coding, if a bug recurs, checks pass despite a failure or a change cannot be verified, automatically read `uth show harness-audit` and apply its focused check. Inspect the affected path, prevent recurrence within scope and resume the task. No separate request or repo-wide audit needed.
- When a feature risks per-row queries, repeated API requests, stale results, typing delays or slow interactions, automatically read `uth show performance-engineering` and check cost and correctness. Skip cosmetic edits. If a skill is unavailable, apply the same checks directly.
- For a local skill or missing integration, search by product name or task domain: `uth search 'keyword|synonym'`. Keep named tools. Translate concepts to short English terms. Skip routine tasks and weak matches.
- Read the selected skill with `uth show ID`. Use `uth describe ID` for full metadata and MCP schemas. Call MCP tools (including Grod) via `uth call ID -` with JSON on stdin. Respect disabled integrations and existing permissions.
- When changing or reviewing documented behavior, contracts, architecture or wiki decisions, automatically read `uth show wiki-check` and run its focused check on affected pages. Verify intent independently of the implementation, test a distinguishing case and preserve scope and exceptions. If unavailable, apply these checks directly. Skip cosmetic changes. No full audit or automatic wiki rewrite.
- For indexed project docs, use `uth docs search 'phrase|alternative'` from the project and verify the source. Inspect large results with `uth output search ID 'error|failed'`.
- Use `uth memory` only on explicit request for personal preferences. Project facts belong in the wiki.
- For vault references, use `uth vault which NAME` and `uth vault run NAME -- COMMAND` with trusted commands. Keep values out of chat, arguments and logs.
