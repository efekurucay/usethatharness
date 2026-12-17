---
name: wiki-check
description: Checks a project's wiki or docs for drift against the actual code and reports conflicts grouped by severity. Use when the user says "check wiki", "wiki drift", "does the wiki match the code", "wiki consistency", "is the documentation up to date", "audit the docs", or invokes /wiki-check. Read-only by default; verifies source anchors, behavior/API contracts, staleness, index/tree drift, and the project's own doc governance rules.
---

# wiki-check

Verify that a project's wiki/docs still match the code after changes, and report conflicts. Generic: works in any repo. **Read-only by default — never edit docs unless the user explicitly asks.**

An optional argument may name the docs root, or a subtree/module to scope the check (e.g. `wiki-check domains/iam`).

## Focused check during development

Use this path automatically for a documented change or review. For an explicit wiki audit use the audit steps below. Respect the project's own wiki layout, language and governance. No extra service, model call, or Markdown report is required.

1. Identify the affected behavior and the active checkout. Follow project instructions and canonical links, including sibling wikis and separate indexes. Use `uth docs info` and `uth docs search 'symbol|domain term'` when indexed. Verify shared scopes against the active branch. Otherwise search the relevant local Markdown directly. Check only the relevant rules, pages and source anchors. Skip unrelated wikis. If no relevant documentation exists, do not create it or expand to a full audit.
2. Establish the expected outcome from the user's requirement, an accepted decision or an independently specified contract. Follow amendments and replacements at clause level. When `indexed_notices` is present, run `uth docs related FILE --review` with the exact `file` path from that search hit. Inspect the cited lines and account for any omitted results. Check the source for new or conflicting decisions. A missing index or an empty search proves nothing. Proposals, missing status and unresolved contradictions cannot establish approval.
3. Compare that expectation with the implementation and a focused test. Prefer an existing independent acceptance test. Otherwise exercise a boundary or counterexample that would fail if the rule were wrong. A passing test that repeats the implementation, or agreement between code and wiki alone, cannot establish intent. If no independent evidence is available, mark VERIFY and say what remains unknown.
4. Before consolidating or removing information, ask which future request or update could distinguish two apparently identical cases. For example, removing a per-site override can expose a different default. Preserve relevant conditions, scope, exceptions, rationale and invalidation events. Link to facts recoverable from a verified source. Keep task progress and transcripts out of durable knowledge.
5. Report material conflicts or verification gaps in the normal task response with source locations. Separate intended behavior from observed behavior. If authority is unclear, do not silently choose a winner. Continue unrelated safe work. A separately authorized wiki sync may update the canonical page under project rules. This check alone grants no edit permission.

## 1. Locate the docs root

Follow explicit scope and project instructions first. Include each relevant root when the project uses multiple wikis. For an undeclared layout try these locations:
1. The path named in the argument, if given.
2. A `wiki/` directory.
3. A `docs/` directory.
4. Any directory with many `.md` files plus a `README.md` / index-like file.

If still ambiguous (multiple candidates, none clearly canonical), ask the user which to check. Note the root path in the report.

## 2. Learn the project's own doc rules first

Before judging anything, read the wiki's governance/meta files if they exist (any of): `README.md`, `CLAUDE.md`, `context-quality.md`, `file-structure.md`, `WIKI-CREATOR.md`, `_templates/*`, `CONTRIBUTING`. Extract the project's declared rules, for example: language policy ("English only"), required sections ("every doc needs `Last updated`"), "no placeholder docs", naming conventions, index/tree-must-list-every-doc, source-anchor requirement. Enforce *these* rules — do not invent your own.

## 3. Determine what changed (scope)

Prefer narrowing to changed code; fall back gracefully:
- **Git repo** (`git rev-parse` succeeds via Bash): use `git diff HEAD --name-only` (tracked), `git ls-files --others --exclude-standard` (untracked) and `git diff --name-only @{u}...HEAD` (or against a base branch the user names) to list changed code files.
- **Not a git repo** (git fails — some projects are not under git): ask the user which module/area changed, or use recently-modified files (e.g. `find <root> -name '*.md' -mtime -14` and the same for code dirs) as a proxy.

Map changed code files → the doc(s) that cover them, via: matching module/folder name, path mentioned inside a doc, or source-anchor references the docs cite. If scope can't be narrowed, check the whole docs root.

## 4. Cross-check each candidate doc against code

Use Grep/Glob/Read (and Bash/git when available). For every relevant doc, apply the independent intent and distinguishing-case checks above, then check the following.

- **Source anchors:** confirm every file path the doc cites still exists. Flag dead paths.
- **Behavior / API / contract:** compare what the doc claims vs the actual code — renamed fields, changed function/method signatures, removed or renamed endpoints/routes, changed capability codes, changed config keys, altered defaults. Flag semantic contradictions.
- **Staleness:** flag a `Last updated` (or equivalent) date that is far older than the code it documents, or missing entirely if the project requires it.
- **Structural drift:** flag docs present on disk but missing from the index/canonical tree (README index, a `file-structure.md` tree, a context `overview.md`); and index/tree entries pointing to files that do not exist.
- **Governance violations:** flag breaches of the rules learned in step 2 (e.g. non-English content where English-only is mandated, missing required sections, placeholder/empty docs, naming-convention breaks, missing source anchors).

## 5. Report — grouped by severity

Output findings in descending severity. Use this order and meaning:

- **CONFLICT** — documented and observed behavior disagree, or both violate a verified requirement. Cite the independent requirement and failing case when available. Highest priority.
- **DRIFT** — stale date, dead source anchor, doc missing from index/tree, or tree entry pointing to a missing file.
- **VERIFY** — intent, scope or behavior lacks independent evidence. Name the missing evidence or unresolved conflict.
- **OK** — checked and consistent within the stated scope. For behavior, require independent intent and a distinguishing check. Summarize briefly.

Each finding: `docs/path.md` (line if locatable) — what is wrong — suggested fix. End with a one-line summary count, e.g. `2 CONFLICT, 3 DRIFT, 1 VERIFY`.

## 6. Offer fixes — do not apply unless asked

After the report, offer to apply the mechanical/low-risk drift fixes: sync the index/canonical tree, update `Last updated` dates, translate to the mandated language, add missing required sections. Apply only on explicit user confirmation. **Never** auto-rewrite documented behavior to match code without the user deciding which side is correct.
