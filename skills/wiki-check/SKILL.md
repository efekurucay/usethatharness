---
name: wiki-check
description: Check wiki drift, wiki creation, decision amendments and ADR review against code and independent intent. Use for documented behavior, wiki consistency, source anchors, staleness, governance, audit the docs or /wiki-check. Read-only by default.
---

# wiki-check

## Focused check during development

For a documented change or review, check only the affected behavior. Respect local layout, language and governance. No extra service, model call or standalone report required. Only an explicit audit calls for the audit steps below.

1. Identify the active checkout and authoritative pages. Follow project instructions and canonical links, including sibling wikis and separate indexes. Read a known source directly. To locate missing evidence, try `uth docs search 'symbol|domain term'` with short literal alternatives. Verify shared scopes against the active branch. Fall back to relevant local Markdown. Check README, docs and project instructions before declaring a wiki missing. An empty index is inconclusive.
2. Establish intent from the requirement, an accepted decision or an independent contract. Read the source and check for new or conflicting decisions. For `indexed_notices`, run `uth docs related FILE --review` using the exact hit path. Inspect cited lines and account for omitted results. If `uth docs check` reports `review_candidates`, inspect task-relevant links before refresh. Treat indexed lines as leads, check current text and account for omitted links. Empty searches prove nothing. Resolve amendments and replacements clause by clause. Preserve the approved default outside each accepted exception. A proposal alone leaves the current rule in force. Missing status and unresolved contradictions cannot establish approval.
3. Compare intent with code and an independent acceptance test or a distinguishing boundary case. Code matching docs or tests that repeat the implementation cannot establish intent. Mark missing evidence VERIFY.
4. Before merging or deleting knowledge, name a future change that could distinguish the cases, such as revoking a site override. Preserve scope, conditions, exceptions, rationale and invalidation events. Link to recoverable facts. Omit transcripts and task progress.
5. Report material conflicts and gaps with source locations in the task response. Separate intent from observations. Leave uncertain authority unresolved and continue unrelated safe work. This check grants no edits. Follow project rules for separately authorized wiki sync.

## Missing wiki

When a durable decision, contract or architecture change has no documentation home, finish the work and include one concrete offer in the final reply, e.g. “I can start a wiki at `wiki/README.md` with this decision if you approve.” Adapt it to the actual decision, project and user language. Skip offers for read-only work, cosmetic edits, declined offers or projects that opt out. Reuse an existing README, docs tree or separate wiki that owns the topic.

Only create with user or project authorization. Follow local conventions, defaulting to `wiki/README.md`. Record the verified rule, its scope, rationale, exceptions and what would invalidate it. Link to actual code and tests. Avoid placeholders, secrets, session history and duplicate facts. Verify relative links and a distinguishing case. Do not replace an existing index or expand its roots without permission.

## Explicit wiki audit

Read-only unless the user explicitly requests edits.

1. Respect requested paths and project instructions. Include all relevant roots. Otherwise try `wiki/`, `docs/`, then Markdown collections with a README or index. Ask if ambiguous. Report roots.
2. Read applicable README, CLAUDE.md, context-quality.md, file-structure.md, WIKI-CREATOR.md, templates and CONTRIBUTING. Enforce only declared conventions.
3. Narrow to changed files with `git diff HEAD --name-only`, `git ls-files --others --exclude-standard` and `git diff --name-only @{u}...HEAD` or the requested base. Without Git, ask about scope or use recent edits as a proxy. Match modules, paths and source anchors to pages. If unclear, cover the requested docs root.
4. Apply the focused intent and test checks. Verify paths, API signatures, fields, routes, capabilities, defaults, stale dates, missing required metadata, missing or extra index/tree entries and governance violations.
5. Group findings in order. Give file and line where possible, issue and suggested fix. End with counts.
   - **CONFLICT** — behavior contradicts docs or both violate a verified requirement. Cite evidence and failing case.
   - **DRIFT** — stale anchors, dates, index or governance violations.
   - **VERIFY** — unresolved scope, intent or behavior. Identify missing evidence.
   - **OK** — consistent within scope. Behavioral claims require independent intent and a distinguishing check.
6. Offer mechanical fixes for approval. Never rewrite policy to match code without the user's decision.
