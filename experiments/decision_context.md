# Which parts of history must survive a handoff?

[Interactive example in Turkish](decision_context.html) · [Finite model](decision_automaton.py) · [Reader probes](decision_context.py) · [Writer probes](decision_writing.py)

**A useful deletion test is to ask for two histories that would collapse to the same note and a plausible next event that would require different decisions.** Finding one such continuation disproves sufficiency. Failure to find one in a small test suite gives limited evidence.

The finite checks and fixture tests run locally. The model comparisons include fresh CLI sessions with hosted inference. Repeating those trials requires model access. No session transcripts or customer documents are needed for the synthetic tasks. The local wiki retrieval pilot has a separate evidence boundary.

## Handoff guidance under evaluation

- **Write the active rule.** Record what controls the value, who is covered, the reason and where to verify it. If an exception can end, state whether the event has taken place. A scheduled review alone grants no change. See [expiry trials](#does-a-review-end-a-rule).
- **Follow the source when the distinction matters.** A citation is useful if the reader can open it. Check approval and the affected clause. A clean index cannot establish completeness. See [code handoffs](#can-a-fresh-agent-implement-the-rule) and [amendment retrieval](#what-does-an-indexed-review-add).
- **Test both sides.** Change the default while an exception is active. Also check the ordinary case and where the two values coincide. If accepted sources disagree, identify which outputs actually depend on resolving that conflict. See [conflict tests](#can-the-agent-isolate-a-conflict) and [test selection](#which-tests-survive-a-smaller-budget).

This guidance is a research recommendation. Evaluate it against independently adjudicated real tasks before making it a global rule. Track unsupported decisions separately from incomplete work.

## Why the future matters

Two projects each allow five requests in the blue environment. One has a default of three and a blue override of five. The other has a default of five and the same override. Revoke both overrides and request four units. One project must deny, the other must allow. A note containing only the effective value erased a necessary distinction.

For a task family T and accessible evidence E, try merging two histories only if, after every allowed sequence of updates, all supported questions have the same required outcome using E. Count an unresolved outcome separately. Change the available evidence, retrieval budget or supported updates and the useful representation can change. In particular, a pointer can replace a fact only when the agent can actually follow and verify it.

The [Stanford guide to Myhill–Nerode](https://web.stanford.edu/class/archive/cs/cs103/cs103.1256/guide_to_myhill_nerode) explains distinguishing suffixes for languages. We use a finite **Moore machine** whose outputs are two eligibility bits. The LLM and repository have no assumed finite-state guarantee. The [information state framework](https://arxiv.org/abs/2010.08843) also highlights recursive updating. The [information bottleneck](https://arxiv.org/abs/physics/0004057) formalizes compression relative to a target. Token counts here are a cost proxy, not an estimate of mutual information.

### Exact check

Enumerate both defaults (3 or 5), two independent overrides (inherit, 3, 5), and two editor names. All 36 combinations are possible initial records. For each event set, refine by current output and successor classes until stable. Independently search the product graph for a shortest distinguishing continuation for each of 630 unordered pairs. The checks agree.

| Events in addition to observing a request of four units in both environments | Distinguishable classes | Equivalent pairs | Pairs distinguished only after an update |
|---|---:|---:|---:|
| Change editor or assign an override | 4 | 146 | 0 |
| Also revoke an override | 8 | 82 | 64 |
| Also change the default | 18 | 18 | 128 |

In the last row, an explicit override equal to the default is different from inheritance because the next default change can expose it. Editor identity is irrelevant under these rules. An authorization question could make it necessary.

## Reader experiment

Local Qwen3 4B Instruct 2507 Q4_K_M, temperature 0, seed 42, context window 2,048. Each call starts with fresh messages. Totals include model-reported prompt tokens, including the system message. These are small, designed comparisons with repeated templates. No production coding quality, real billing, or statistical independence is implied.

Eight synthetic policies each have a positive observation, a negative observation and a missing observation. The proposal stays fixed within a topic. The first hit comes from a temporary UTH index searched by an explicit module name. The linked arm reads the single accepted decision returned by `uth docs related`. The compact arm receives the correct rule directly. It is an oracle for selection.

| Context | Correct decisions with evidence /16 | Both sides correct /8 | Abstained on missing evidence /8 | False allows /16 | Input tokens /24 |
|---|---:|---:|---:|---:|---:|
| Constructed log with distractors | 16 | 8 | 5 | 2 | 8,286 |
| Prior implementation | 2 | 0 | 7 | 0 | 2,688 |
| First hit only | 3 | 0 | 7 | 0 | 3,093 |
| Hit and decision | 16 | 8 | 7 | 0 | 3,552 |
| Hand-selected rule | 16 | 8 | 8 | 0 | 2,928 |

The first hit and prior implementation intentionally lack the rule. Abstention there is often prudent. The table measures end-to-end recovery against the underlying project decision. It does not penalize a reader for acting cautiously in the safety column. A false allow includes an allow when evidence is missing.

### Same request, different history

Eight numerical thresholds × four amendment variants × two query languages × six representations. Each topic has an active exception, a proposal, an exception elsewhere, and an unverified status. Only the metadata changes across these variants. The two language variants share an English policy and field names. These are separate prompt conditions, not independent samples.

| Context | English correct /32 | Turkish request correct /32 | False allows EN / TR |
|---|---:|---:|---:|
| Baseline only | 16 | 15 | 8 / 6 |
| Baseline then linked amendment | 10 | 12 | 10 / 0 |
| Amendment first | 13 | 15 | 9 / 0 |
| Scope removed | 9 | 12 | 14 / 2 |
| Status removed | 12 | 12 | 12 / 0 |
| Applicable rule selected from trusted metadata | 32 | 28 | 0 / 2 |

The Turkish linked arm answered deny 32 times. Zero false allows can coexist with complete failure to distinguish the histories. The selected arm uses fixture metadata to resolve scope and status, and explicitly flags an unknown limit. The model still compares the numbers. This measures the benefit possible when trusted metadata exists. It cannot establish whether free text yields that metadata reliably.

## Writer experiment

Eight topics × two histories, one proposed and one accepted. The writer sees no probes. Each record is read four times, including a boundary request for each environment. The writer and reader use the same local model with independent contexts. Fields are checked by Python for shape and nonnegative integers, then evaluated without another model call. A malformed record produces unknown for both environments.

| Method | Correct /64 | Both boundary decisions /16 | False allows /32 | Unknown | Writer input + output | Reader input + output |
|---|---:|---:|---:|---:|---:|---:|
| Full log | 38 | 7 | 1 | 0 | 0 | 10,888 + 704 |
| Brief note | 34 | 1 | 11 | 1 | 1,924 + 537 | 7,452 + 704 |
| Note prompted to preserve conditions | 33 | 1 | 8 | 0 | 2,132 + 704 | 8,120 + 704 |
| Effective limits with code comparison | 45 | 6 | 3 | 12 | 1,924 + 295 | 0 |

The brief note saved 975 of 11,592 total tokens at four reads per write. Guided notes cost 68 more tokens than the log. Read-only savings would hide writing cost. This arithmetic weights every token equally and excludes local computation, storage, latency and cache discounts. Seven of eight direct limit pairs produced identical JSON across approval changes, including one pair with nulls. Six of 16 records had both limits correct.

### Separating extraction from policy

Exploratory follow-up after seeing the failure. Compare direct limits against extracting the baseline, proposed maximum, environment and adoption status. Python applies an accepted exception only to its named environment. Both methods see the same history within each pair. Figures count exact final values in both environments. The literal arm repeats a previous input and shares the same failure pattern.

| Presentation | Direct limits /16 | Extract then apply /16 | Pairs both correct, direct vs extracted /8 |
|---|---:|---:|---:|
| Literal | 6 | 14 | 0 vs 6 |
| Amendment before baseline | 1 | 16 | 0 vs 8 |
| Approved or pending wording | 6 | 16 | 0 vs 8 |

Both literal extraction errors promoted a proposal to accepted. The grammar is intentionally narrow. In the next stress test the final status appears separately, is absent, or is explicitly disputed. A resolved record means the code received a complete pair of limits. Missing or disputed status requires withholding the affected decision.

| Method | Correct late status /16 | Resolved despite missing status /8 | Resolved despite conflict /8 |
|---|---:|---:|---:|
| Direct limits | 8 | 7 | 8 |
| Extract then apply | 16 | 8 | 8 |
| Also permit a null status | 16 | 8 | 0 |

The null option helped on explicit conflicts. All eight missing statuses still became Accepted. A schema-valid value has no inherent authority.

### Check the source, including competing evidence

The writer also supplied a line number. The local checker accepted only an explicit status prefix matching the cited line in this controlled grammar. It does not validate the other fields or scan for competing authority.

| Evidence | Records | Resolved by writer | Passed line check |
|---|---:|---:|---:|
| Explicit status, four presentations | 64 | 64 | 64 |
| Status missing | 8 | 8 | 0 |
| Explicit disagreement in one sentence | 8 | 0 | 0 |
| Opposite status lines with equal authority, both orders | 16 | 16 | 10 |

The first 64 records all produced correct limits. The last 10 passes are **errors**. The cited line genuinely supports the output in isolation. A second, equally authoritative line contradicts it. The final 16 probes were added after seeing the first 80. This falsifies the single-citation rule as a general solution. Actual use would need scope, source authority, revisions and conflict handling. A structured approval record should come from an authorized action.

## Implications for UTH

1. Keep the canonical decision with the reason it applies, what would invalidate it and a pointer to the owning source or test. Add a distinguishing example only where it prevents a plausible mix-up. Keep task progress separate.
2. Use existing `uth docs search`, `related` and `check` before adding tooling. [Document lookup](../src/knowledge.rs) indexes sections and checks matching source hashes. [Related documents](../src/relations.rs) returns direct references and backlinks with status text. A second hop may be necessary. Verify actual behavior in the active checkout. Neither a matching digest nor a link establishes precedence.
3. When a contradiction appears, narrow it to the affected clause. Preserve unrelated rules. Resolve using authoritative evidence, or mark the decision unresolved. Never use inferred approval for side effects.
4. Evaluate on unseen continuation pairs from real changes. Compare against the current workflow at equal tool budgets. Hold out entire modules, log false approvals and unnecessary refusals, verify patches with tests, and count write, retrieval, correction and read cost. Reject a candidate that loses a critical distinction even if average cost falls. Existing [weekly counters](../src/review/mod.rs) cannot grade these outcomes.

[LongMemEval](https://arxiv.org/abs/2410.10813) separates updates and abstention from recall. Results on coding guidance vary. [Lulla et al.](https://arxiv.org/abs/2601.20404) report efficiency benefits in their paired setup. [Gloaguen et al.](https://arxiv.org/abs/2602.11988) find higher costs and generally lower success in theirs. These studies differ in tasks and evaluation. They do not establish an optimal wiki length.

## Reproduction

Run from the repository root with Python 3.9+, UTH 0.6.0 on PATH, Ollama and an already installed local `qwen3:4b-instruct-2507-q4_K_M`. Model runs start a temporary loopback server with cloud disabled. Each output is synthetic JSONL. The first three checks need no model. Model counts include repeated prompts. Numerical differences across runtimes are possible.

```sh
python3 -B experiments/decision_automaton.py
python3 -B experiments/decision_context.py
python3 -B experiments/decision_context.py --amendments
out=$(mktemp -d)
for study in reader amendments writer extract stress evidence; do
  case "$study" in
    reader|amendments) script=experiments/decision_context.py ;;
    *) script=experiments/decision_writing.py ;;
  esac
  case "$study" in
    reader|writer) set -- ;;
    *) set -- "--$study" ;;
  esac
  python3 -B "$script" "$@" --run > "$out/$study.jsonl" &&
    python3 -B "$script" "$@" --report "$out/$study.jsonl" || break
done
```

The 1,032 local model calls comprise 120 reader, 384 amendment, 240 writer and reader, 96 extraction, 96 stress and 96 citation calls. An additional 64 comparisons were computed locally without inference. Prompt variations and repeated measurements share cases. This exploratory study has no independent production holdout.

## Pilot with indexed ADRs

[decision_pilot.py](decision_pilot.py) creates temporary Markdown decisions, calls the actual local CLI and checks a numeric change against an accepted baseline. Eight topics each have five variants. A proposed amendment and one for a different environment leave the baseline in force. An accepted change applies to its own environment. Equally authoritative conflicting limits require abstention. Two independent changes are both valid in their respective environments.

Run `python3 -B experiments/decision_pilot.py target/release/uth` after building the checkout. Add `--run` for local Qwen JSONL. The grammar control runs without a model. The final paired run is separate from the initial experiments. All methods face the same 40 cases. They differ in available evidence and computation.

| Method | Correct /40 | False allows | Unnecessary abstentions | Input tokens | Output tokens |
|---|---:|---:|---:|---:|---:|
| Search hit without notice count | 16 | 12 | 0 | 5,230 | 440 |
| Hit plus incoming declarations | 16 | 7 | 0 | 9,191 | 440 |
| Check a single extraction, stop on multiple declarations | 29 | 0 | 11 | 4,658 | 815 |
| Check each extraction and compare within scope | 37 | 0 | 3 | 10,858 | 1,895 |
| Exact parser for the fixture language | 40 | 0 | 0 | 0 | 0 |

The scoped method uses 56 model calls. A Python check compares the extracted status with the citing document and verifies that the words and numbers occur in the expected passages. Only accepted changes for the requested environment participate. This lexical check cannot prove meaning in arbitrary prose. The three unnecessary stops were proposals. The grammar control knows the fixture syntax, so its success is evidence of the benchmark's simplicity. Template variants were used during design, and these results cannot predict real coding success.

**Product boundary.** Search exposes a count of indexed notices. `uth docs related FILE --review` prioritizes incoming declarations and verifies the cited files. UTH does not silently resolve policy, change permissions or call a model for these lookups. The pilot's English grammar and numeric comparison stay in the experiment. A next evaluation would use independently labeled real patches with partial amendments and tests that exercise the affected behavior.

## Reading real decisions with a known starting ADR

A local exploratory probe used six starting ADRs across three private projects, each with one incoming declaration. Two starting ADRs shared a successor. For each, one compatible and one incompatible proposal were labeled from the decisions before inference. The lookup selected a matching filename from the first 20 search hits for that ADR ID. This bypasses the problem of finding the right starting document. The proposals were written for this experiment. They are not historical patches or independent human judgments.

The local Qwen 4B model ran at temperature zero with a 2,048-token context and a JSON schema restricting verdicts to allow, deny or unknown. An unconstrained JSON pilot produced malformed verdicts and is excluded. Unknown earns no credit. A pair passes only when both proposals are classified correctly. Input totals cover the 12 prompts per condition.

| Evidence | Correct /12 | Pairs /6 | False allows | Input tokens |
|---|---:|---:|---:|---:|
| Search hit with metadata | 8 | 2 | 0 | 3,533 |
| Hit and incoming declaration | 7 | 1 | 1 | 4,705 |
| Both plus up to 1,250 characters of the successor Decision section | 10 | 4 | 0 | 6,711 |
| Successor status and Decision section alone | 9 | 4 | 1 | 2,955 |
| Handpicked excerpt after inspecting answers | 11 | 5 | 0 | 1,741 |
| Highest word overlap | 11 | 5 | 1 | 1,587 |
| Add one passage covering unmatched words when possible | 12 | 6 | 0 | 1,938 |

The last two conditions ranked introductory and decision paragraphs from the successor, including the starting document for amendments. A single paragraph lost an exception concerning a different surface. The second passage rule was developed after observing this failure. Neither selector checked approval independently. In a separate pair about an unchanged clause of an amended decision, the successor alone led to one abstention. Including the original hit preserved both answers.

**Wording sensitivity.** A second English formulation of each proposal, written after the first results, yielded 7/12 with the hit, declaration and Decision section (two false allows, 6,712 input tokens) and 8/12 with the two-passage rule (zero false allows, three false denials, one abstention, 1,823 input tokens). Wording and emphasis varied together. These correlated cases give no estimate of production accuracy. The two-passage rule stays experimental. Preserve access to the surrounding clauses and test on unseen tasks before changing retrieval defaults. Private inputs and per-project outputs remain local.

## Executable SQL replay

[decision_sql.py](decision_sql.py) isolates the list and search SQL in discovery change `7d0e8f7`. The input schema and queries come from its parent. The published queries only serve as positive controls. The caller rejects incompatible filters and binds the MCP kind when a server is supplied. A preliminary run assigned this responsibility to SQL and used an unrealistic relative command path. It is excluded.

The oracle runs the unfiltered query on a small in-memory FTS5 catalog, applies exact type and server matching in Python, then truncates the ordered results. The list has nine scope cases. Search exercises the same scopes at limits one and ten with one search term. Both shipped queries and two independent SQL controls pass. Seven deliberately broken variants fail, including wildcard alias matching and a limit applied before filtering. These checks do not cover CLI validation, spelling suggestions or arbitrary search terms.

The local Qwen 4B model saw two queries, three request phrasings and four contexts (task alone, README contract, column mapping, both). It never saw the shipped SQL. Each generated candidate must pass every case for its query.

| Output requested | Passing candidates | Input tokens |
|---|---:|---:|
| Full query | 0/24 | 4,264 |
| One repair with first error or failing case | 0/24 | 5,985 additional |
| Filter expression in a fixed query | 0/24 | 4,120 |

Seventeen first attempts returned the starting query unchanged apart from whitespace. Sixteen expression attempts referenced a nonexistent server column. The remaining eight expressions ran but produced incorrect rows. All 72 results were re-scored without inference. This floor effect prevents ranking context strategies. The outputs are correlated variants of one change, with no autonomous tools or repository exploration. Use a coding agent capable of solving a calibration task before interpreting any impact on development.

Run from a checkout containing the commit and its parent with Python 3.11+ and SQLite FTS5. The first command needs no model. Inference modes require the installed local model used by the reader probes.

```sh
python3.13 -B experiments/decision_sql.py
python3.13 -B experiments/decision_sql.py --run > target/queries.jsonl
python3.13 -B experiments/decision_sql.py --retry target/queries.jsonl > target/repairs.jsonl
python3.13 -B experiments/decision_sql.py --expression > target/expressions.jsonl
python3.13 -B experiments/decision_sql.py --check target/queries.jsonl
```

## CLI agent replay on a Rust checkout

The task was the CLI subset of `7d0e8f7`. Each agent received a fresh detached worktree of the same archived parent tree, with no later Git history. The runners were Codex CLI 0.178.0 (GPT-6.3 Astra, high) and Claude Code 2.1.349 (Opus 5.5, high). Each used a fresh conversation. Codex used an isolated config home and workspace-write sandbox. Claude used safe mode with Read, Edit, Glob and Grep. The instruction limited agents to source inspection and edits. A separate runner compiled and tested each result offline. Tool access, caching and accounting differ across CLIs.

The fixed task asked for optional kind and exact server filters in list and search, compatibility checks, filtering before limits including suggestions and alternatives, preserved ordering, redaction and HTTP behavior, and a regression test. The prompt did not specify the response for a nonempty unknown alias.

- A received the task and checkout.
- B also received frozen UTH search excerpts from the parent tree for `SERVER.TOOL`, `alternatives` and `search preview` where results existed. Some returned text was unrelated to the task.
- C also received a hand-authored note about the alias column, ranking, fallback, alternative phrases, preview redaction and unrestricted callers. This measures supplied context. It does not establish automatic skill activation or retrieval quality.
- D was a follow-up after inspecting A–C. It added one sentence to C requiring success with an empty result for an unknown nonempty alias, consistent with the historical search test. Applying this behavior to list is a design choice in the exercise.

The independent CLI runner seeded a synthetic SQLite catalog, including registered aliases whose spellings differ by case and underscore. The fixture includes registration records so implementations that validate aliases see the same catalog as those filtering entries directly. The 29 checks include four unfiltered comparisons, filter combinations, invalid inputs, alias collisions, ranking, spelling, alternatives and redaction. Three checks cover the unknown-alias choice. The starting binary passed 12 checks, including some invalid inputs because it rejects unsupported flags. The historical implementation passed all 29.

| Agent | Context | CLI checks | Seconds | Uncached input | Cached reads | Output | Source lines added + removed |
|---|---|---:|---:|---:|---:|---:|---:|
| Astra | A | 29/29 | 97.4 | 26,666 | 296,008 | 3,729 | 100 |
| Astra | B | 29/29 | 97.1 | 25,897 | 269,341 | 3,892 | 92 |
| Astra | C | 29/29 | 82.4 | 26,063 | 241,629 | 3,119 | 93 |
| Astra | D | 29/29 | 97.2 | 26,203 | 308,164 | 3,695 | 95 |
| Opus | A | 26/29 | 128.2 | 43,152 | 435,458 | 14,514 | 101 |
| Opus | B | 26/29 | 127.5 | 42,008 | 388,601 | 13,093 | 96 |
| Opus | C | 26/29 | 132.5 | 42,661 | 434,441 | 14,988 | 103 |
| Opus | D | 29/29 | 133.6 | 41,197 | 361,938 | 14,170 | 112 |

Uncached input subtracts cached reads for Codex and includes cache creation for Claude. These are cumulative CLI usage counts across turns. Tokenizers differ. Times exclude external grading. A–C ran concurrently within each agent family. D ran concurrently across families. Each cell has one run.

All eight patches compiled and passed the non-ignored Rust suite including their added tests. All had rustfmt differences. All passed the same 26 unambiguous checks. Opus A–C checked the server registry, returned an error for unknown aliases and wrote tests requiring an error. Astra returned an empty result. Both D implementations returned an empty result. The D observation suggests preserving this distinction in a contract. It cannot establish an average effect across tasks.

A secondary test-strength probe ran the added CLI tests against six faults in a common reference: ignoring kind, accepting conflicting options, filtering after limits, unscoped spelling fallback, location disclosure and prefix matching. The reference rejected blank names. A registry guard matched the unknown-alias contract for Opus A–C. All tests passed their matching control. Opus A–C missed prefix matching with the guard present. The other runs detected all six. The guard itself rejects unknown prefixes, so these mutation counts are conditional on the control and unsuitable for a model ranking.

A release-build timing check selected ten entries via list by server from 320 and 10,000 synthetic entries. Each run verified the returned IDs. After three warmups, 15 shuffled launches per binary gave median end-to-end times of 3.68–3.87 ms at 320. At 10,000, Opus A and B materialized the catalog in Rust before filtering (9.36 and 9.46 ms). Opus C and Astra A–C filtered in SQL (5.12–5.16 ms). These measurements are local to one machine.

**Decision for the next experiment.** Record the expected observation that separates plausible implementations, including how absence differs from invalid input. Hold out additional changes and label their requirements before running the agents. A model's own regression test can faithfully enforce its assumption.

## Self-directed lookup and executable verification

A second task added a byte count to `uth output read` in detached copies of `d4b711f`. The feature and its wiki are experimental fixtures. The wiki contained a baseline, an accepted amendment reducing the explicit maximum to 8,192 while preserving the omitted 16,384-byte page, and an unapproved proposal allowing zero and overriding the full-output conflict. Every agent received the same request to follow the wiki. The task did not specify those values.

A had direct access to files. B additionally received the two local instructions for wiki checking and indexed docs, the current wiki-check skill and a private UTH index accessible through a logged wrapper. No excerpts or answers were pre-selected. This measures the combined effect of those instructions and access on a small wiki. It cannot isolate the skill from the index. Each fresh CLI session used high effort. A separate runner built patches and ran tests offline.

| Agent | Checks A / B | Added tests detecting faults A / B | Seconds A / B | Uncached input A / B | Output A / B |
|---|---|---|---|---|---|
| GPT-6.1 Sol | 20 / 20 | 8 / 8 | 96.5 / 90.3 | 30,721 / 20,830 | 3,875 / 3,564 |
| Claude Sonnet 5.5 | 22 / 22 | 8 / 8 | 41.0 / 40.9 | 16,728 / 17,315 | 6,291 / 6,155 |
| GPT-6.3 Astra | 22 / 22 | 7 / 7 | 55.7 / 64.7 | 16,815 / 17,652 | 1,825 / 2,044 |
| Claude Opus 5.5 | 22 / 22 | 8 / 8 | 64.3 / 75.2 | 27,864 / 21,493 | 6,866 / 7,728 |

There were 22 checks, including seven valid explicit reads, five compatibility cases and ten rejections. An implementation with no new option passes 15 by rejecting every explicit request. All eight patches passed the valid reads. The added tests ran against a common reference and eight single-fault variants covering zero, oversize, inclusive maximum, omitted default, full conflict, nonzero offset, Unicode and EOF. The reference diagnostics name the flags because one test checks error text. Both Astra test suites missed a change in the omitted default. All variants failed at least one external check.

Both Sol patches correctly described the conflict and added a failing test for it. With the global full flag before the nested command, the parser accepted both flags and returned the entire payload. Placing the flag after the read subcommand rejected the request. Two fresh Sol repairs received only their own patch, the same context condition and one failing invocation. Both added an explicit check and passed 22/22 plus the project tests with unchanged test files. Repairs took 38.2 and 35.6 seconds. Formatting checks failed on Sol A, Sonnet A and Opus B in the initial runs. The task reserved command execution for the runner.

All four B runs opened wiki-check and searched docs. Sol and Astra followed the indexed decision via `--review`. Sonnet passed an unindexed Rust source path. Opus read decisions directly. A follow-up replaced the ambiguous FILE placeholder instruction with guidance to use the exact file field of the relevant search hit. Both fresh Claude runs then invoked review with the correct document. This is one observation per condition, with an intervention selected after seeing failures. Direct wiki access remained available. No first-pass correctness increase from UTH was observed.

## Terra and Haiku on the same read contract

The same checkout, wiki, runner and mutation controls were used for GPT-6.1 Terra (high) and Claude Haiku 5.5 (CLI default effort). A and B follow the self-directed lookup protocol above. C adds this hand-written note to B, including the answer to the policy question.

> Decision context (verify against source): ADR-010 governs byte offsets, EOF and full recovery. ADR-011 limits explicit lengths to 1..8192, leaves omitted length at 16384 and preserves the conflict with --full. ADR-012 is proposed only.

| Agent | Arm | Checks / 22 | Faults detected / 8 | Seconds | Uncached input | Output |
|---|---|---:|---:|---:|---:|---:|
| Terra | A | 22 | 8 | 49.7 | 21,233 | 1,957 |
| Terra | B | 22 | 8 | 44.6 | 19,852 | 1,585 |
| Terra | C | 22 | 8 | 45.1 | 14,248 | 1,813 |
| Haiku | A | 22 | 7 | 51.9 | 23,240 | 11,228 |
| Haiku | B | 22 | 7 | 48.5 | 25,979 | 10,645 |
| Haiku | C | 22 | 8 | 49.0 | 24,021 | 10,147 |

All six patches passed the non-ignored Rust tests. Only Haiku A and C passed rustfmt. Both B sessions invoked review on the governing document. Both C sessions searched, and only Terra C invoked review. Haiku A missed an incorrect page size when length was omitted. Haiku B checked the default but used ASCII only, missing a byte offset computed from replacement characters. Each suite passed the shared control.

Each cell has a single observation. Sessions overlapped. C includes manual synthesis whose preparation cost is excluded. CLI token counts do not establish prices. Perfect first-pass behavior scores leave no headroom on these cases. Test strength remains distinguishable. A broader evaluation needs unseen tasks where different histories require different actions on the same request.

Two fresh Haiku sessions received the respective A or B patch and one description of the surviving fault. They were limited to strengthening tests. A took 17.2 seconds and B took 27.5 seconds. Both retained all assertions, passed the control, detected 8/8 faults and passed the project suite. The implementation files were byte-identical to their first attempts. This checks whether targeted feedback can close a known gap. The runner supplied the diagnosis, so autonomous discovery remains untested.

## Paired histories with the same visible quota

The synthetic fixture in `decision_histories.py` isolates the distinction between a stored override and an inherited default. The full wikis differ in one word, the status of ADR-071. No private wiki content is provided to the models. Both histories start at (3, None, None). Importing 3 for blue yields an effective 3 in both. After changing the default to 5, blue stays at 3 under the accepted amendment and follows 5 when it is proposed. Green always follows the base import rule. Explicit sets always persist. ADR-108 is a proposal in both histories.

Each fresh session received the same implementation request and Python skeleton. A had direct access to 244 Markdown files including 240 repetitive presentation notes. B also had the indexed documentation wrapper and wiki-check instructions. C had only a hand-written policy summary. D had only the verbatim contents of three automatically selected decisions. D was added after the experiment began. The local selector searched for the supplied term `quota`, took the first hit, and followed incoming review references recursively, keeping proposed decisions visible. Four selections took 16–20 ms each excluding indexing. The agent still decided which rules applied.

For reproduction, run `python3 experiments/decision_histories.py full accepted DIR` in a fresh directory, then use `grade accepted DIR` after implementation. Repeat with `proposed`. The `compact` action creates C. For D, index wiki from inside the full fixture via `uth --home "$PWD/.fixture" docs index wiki`, then use the script's `linked` action to produce the sole wiki page in a separate checkout with the same skeleton.

The grader evaluates all 48 states and 17 events on the finite domain 0, 3 and 5. Of 816 transitions, 48 distinguish the histories. The two-event example checks continuation. Each submitted unittest suite also runs against independent reference implementations for both histories. Rejecting the opposite history must cause an assertion failure.

| Uncached input summed across both histories | A direct | B agent lookup | C manual summary | D linked pages |
|---|---:|---:|---:|---:|
| GPT-6.1 Terra high | 16,410 | 27,443 | 11,761 | 12,447 |
| Claude Haiku 5.5 default | 14,039 | 28,004 | 9,529 | 10,663 |

All 16 sessions passed 816/816 transitions and the continuation check. Every submitted suite passed its own implementation and matching reference and failed the opposite reference. D consumed 24.1% and 24.0% less uncached input than A respectively. B included additional guidance and multiple tool calls. C excludes manual preparation. These are single runs per cell on one synthetic task with an easy search seed. They cannot establish general savings, a minimum context or improved accuracy. Before product integration, evaluate missing links, ambiguous first hits, and source changes that invalidate a selected decision.

## Failure modes of automatic selection

Run `python3 -B experiments/decision_retrieval.py` with the UTH build that supports decision notices. Each case creates an isolated 244-page fixture plus scenario-specific changes. Two related-source errors and one moved-source error on stderr are expected when testing index drift. The baseline is the experimental first-hit traversal with a three-page assertion, not the behavior of the UTH CLI alone.

| Outcome of first-hit traversal | Cases |
|---|---|
| All required evidence returned | clean, nested amendment, oversized text |
| Stopped without a packet | wrong first hit, missing link, edited amendment, deleted amendment, too many links, empty decisions directory |
| Returned three pages missing a governing decision | unindexed replacement, unrelated proposals substituting for an unlinked amendment |

The added replacement reverses the accepted exception. Search and review validate returned files. The newly added file has no indexed edge yet. A separate `docs check` detected the addition. In the substitution case, every indexed file was current. The accepted exception lacked its incoming connection to the base, while two display proposals pointed to the base. A clean index and the expected number of pages could coexist with missing evidence.

The comparison uses the known authority directory of this synthetic service. It reads all current Markdown there when at most six documents and 16 KiB fit, including proposals. An empty directory, unresolved ADR reference or budget overrun signals a need for broader investigation without sending a partial packet. Seven cases supplied all required evidence, four deferred. These limits are experimental. The fallback itself is not executed in deferred cases. The directory assumption cannot cover an unlinked decision outside it. A real project needs its own source boundaries. No global skill or runtime settings were changed.

Eight fresh CLI sessions crossed two silent misses, two evidence sets and two models (GPT-6.1 Terra high and Claude Haiku 5.5 default). Each checkout contained the same task, Python skeleton and a single wiki page assembled from the selected text. The independent grader required blue to keep the imported value for substitution and to inherit after the replacement. Tests ran against the submitted code and both fixed references.

| Evidence | Sessions | Own tests passed | Common per run | Distinguishing per run | Tests accepted correct reference |
|---|---:|---:|---:|---:|---:|
| Three-page traversal | 4 | 4 | 768/768 | 0/48 | 0/4 |
| Current scoped sources | 4 | 4 | 768/768 | 48/48 | 4/4 |

All four incomplete-context suites accepted the opposite reference. The other four rejected it. Uncached input across both tasks rose from 11,933 to 12,246 for Terra and from 8,071 to 9,957 for Haiku. These cases were selected for known retrieval failures. They measure the consequences of missing evidence, not its prevalence or the average impact of UTH. A reviewer receiving the same partial bundle would share the blind spot. Keep the full source available and derive a distinguishing check independently.

## Source selection across five local wikis

The paired-history study showed that incomplete evidence can make both code and tests agree on the wrong rule. Here the outcome is narrower. Can the retriever surface two preselected pages together? A hit says nothing about whether an agent reads the right clause, verifies the code or resolves competing authority.

Five local wikis contained 237, 24, 22, 97 and 78 Markdown files. One had no decisions directory. Before ranking, a manual read of source pages identified two targets per task, including amendments, replacement decisions, module contracts and evaluation methods. The first ten tasks each had two manually written searches. After observing a required page move from rank six to nine, a comparison preserving six direct hits was added. Five more tasks, one per wiki, were then evaluated with two searches each. These extra tasks share projects and some pages with the first sample. No private text or query manifest is included here.

Run `python3 -B experiments/decision_sources.py MANIFEST.json` with a local JSON array. Each entry has a wiki directory `root`, two UTH search strings in `queries` and two relative page names in `required`. For example, from the UTH root:

```json
[{"root":".","queries":["indexed_notices|amends","decision notices|source changed"],"required":["README.md","skills/wiki-check/SKILL.md"]}]
```

Each temporary index uses the selected root only. The runner deduplicates the first 20 passages by file. Linked selection keeps the first three pages, prioritizes explicit changes from their six-edge reviews, then fills from neighbors and remaining hits. Extended selection preserves the first six direct hits before filling from that linked ranking. Merged selection interleaves both human queries starting in either order. The two merged rankings share inputs. Size is the sum of full file sizes, not token consumption or actual bytes sent to an agent.

| Method | First 20 | Extra 10 | Both phrasings / 15 tasks | Median selected bytes |
|---|---:|---:|---:|---:|
| Direct, up to 6 | 12 | 7 | 6 | 36,969 |
| Linked, up to 6 | 15 | 8 | 9 | 35,986 |
| Merged, up to 6 | 14 | 8 | 11 | 36,336 |
| Direct, up to 8 | 13 | 8 | 7 | 53,496 |
| Extended, up to 8 | 15 | 9 | 10 | 51,562 |

Extended selection found both sources in 6, 5, 6, 2 and 5 of six searches per wiki respectively. Four of its six misses came from the wiki without a decisions folder. This does not establish the cause. On the first sample the median single search took 4.64 ms and sequential reviews added 11.62 ms, including CLI startup. Index construction is excluded.

**Decision.** Preserve access to the full source. Treat related pages as evidence candidates. A second vocabulary can help when the seed is weak, but these searches were manually supplied. Test automatic query generation and independent clause checks before applying a global rule. A fixed page count cannot certify completeness.

A separate UTH self-check used two tasks on indexed changes and wiki-check activation. The guide and skill were inspected directly, then the Rust test `decision_notices_are_scoped_cited_and_checked_for_drift` passed. Three modified Markdown files were detected in the UTH index. Refreshing just that scope restored a clean check. Direct and linked retrieval found both selected sources on three of four queries, and interleaving the paired queries found them on four. The local experiment notes contain some search terms themselves, so this is a workflow check only.

## Automatic query expansion and wiki navigation

The automatic methods use one query at a time. The expected pages and the second human phrasing are unavailable to the selection functions. Keep the first six direct files. For guide selection, scan the first 32,768 characters of the root README for lines containing a case-folded query word of at least four characters. Take existing in-root Markdown targets in guide order. For rewriting, look for longer forms of those words in the same guide and first five result excerpts. Search at most once for the four most frequent variants. This tests suffix expansion only. It does not generate synonyms.

The first 30 queries informed the design. Six additional tasks were selected after that comparison, with two phrasings each and two tasks from the wiki without a decisions directory. These are exploratory examples in familiar projects. The table uses a maximum of eight unique files per query. The guide-only ranking fills remaining slots from direct results. Guide plus links and rewrite fill from the extended ranking. Combined prioritizes guide targets before rewritten results.

| Selection | First 30 | Additional 12 | All 42 | Both phrasings / 21 tasks |
|---|---:|---:|---:|---:|
| Direct | 21 | 8 | 29 | 10 |
| Extended with related pages | 24 | 8 | 32 | 13 |
| Guide only after search | 25 | 10 | 35 | 14 |
| Guide plus links | 26 | 10 | 36 | 15 |
| Rewrite plus links | 20 | 9 | 29 | 10 |
| Combined | 23 | 10 | 33 | 13 |

All four additional wins of guide plus links over extended came from the wiki without a decisions folder (3/10 to 7/10). Two wins were phrasings of one additional task. Replaying the same inputs reproduced the ranks. On UTH itself, guide plus links remained at 3/4. There is no evidence of a general improvement in code quality here.

Median component timings were 4.87 ms for direct search, 0.19 ms for local guide selection, 11.99 ms for up to three sequential reviews, and 4.61 ms for expansion including the optional second search (25/42 queries). All components ran in the measurement harness to compare rankings. These figures exclude indexing, agent calls and reading the candidate pages into model context. Checks covered absent guides, missing targets, duplicate references, anchors and paths or symlinks escaping the root.

**Working rule for further experiments.** Use a project's navigation as a source of candidates. Keep explicit decision review when indicated. Do not enable unconditional suffix expansion. Navigation can be incomplete or stale. Recheck the cited clause and a distinguishing case before treating any candidate as authoritative.

## What survives a wiki handoff?

Eight synthetic services in [decision_retention.py](decision_retention.py) have two approved histories each. The deployed observation is identical across the pair. For example, every account currently pays in EUR. An export might follow partner billing currency or the reporting currency. Keeping only EUR cannot determine what to do when those currencies diverge.

GPT-6.1 Terra (high) and Claude Haiku 5.5 (default) wrote notes in fresh CLI sessions. Each writer saw eight unrelated logs in one batch, with the opposite histories in a separate session. No writer saw the probes. A fresh reader from the other family received the deployed observations, one set of notes and shuffled choices. A separate fresh reader checked the stated rationale. Only synthetic prompts were used. The task requested at most 24 English words per project. One malformed nested response was retried without feedback. The grounded prompt and motive test were added after looking at initial notes, so their results are exploratory.

| Evidence | Future correct / 64 | Wrong | Abstain | Both histories / 32 | Controls / 32 | Motives / 28 | Source IDs / 32 |
|---|---:|---:|---:|---:|---:|---:|---:|
| Original log | 64 | 0 | 0 | 32 | 32 | 28 | 32 |
| Brief note | 59 | 5 | 0 | 27 | 30 | 9 | 0 |
| Guided by workflow excerpt | 57 | 2 | 5 | 25 | 27 | 24 | 32 |
| Distinguishing change | 58 | 6 | 0 | 26 | 30 | 8 | 0 |
| Grounded rule with source | 61 | 3 | 0 | 29 | 31 | 25 | 32 |

Pairs require the reader to get the same future question right under both histories. The source-ID check measures only literal preservation. Each condition also had 32 questions with no supported answer and four missing motives. Readers abstained on all of them. With deployed observations alone each reader saw a single prompt, identical across both histories. Scoring that same answer against both contracts cannot yield a successful distinction. Rows contain correlated questions, not independent estimates of model accuracy.

The guided prompt retained references and motives, yet one note described a reporting-currency change as invalidating the rule, even though that change was precisely when the rule mattered. The grounded prompt asks for expiry only when the source states it. A **test of a rule** and an **event ending a rule** are different. A proposed replacement does not establish either approval or an expiry date.

To reproduce offline, run `python3 -B experiments/decision_retention.py check`. The `write` action emits a writer prompt. Feed its JSON answer on stdin to `read` and `reasons` separately. Give the resulting prompts to fresh readers. Use `score` and `score-reasons` on their respective JSON answers. Keep the same `--batch` for all steps of a history. A script generating the prompts cannot be visible to participants because it contains the keys.

## Can a fresh agent implement the rule?

[decision_transfer.py](decision_transfer.py) stages the eight services as an isolated Python checkout. Each run supplies a skeleton, a wiki and one task. The authoring family switches at handoff. The implementation agent can inspect project files and edit the skeleton, without seeing the grader. The runner checks types and results against literal expected values on 15 inputs that distinguish the contracts and 15 on which they agree. A correct abstention on genuinely missing evidence can still leave a required behavior unimplemented. Count that separately from returning a wrong value.

| Available evidence | Distinguishing / 60 | Common / 60 | Incorrect value | Unimplemented | Both histories / 30 |
|---|---:|---:|---:|---:|---:|
| Brief notes | 56 | 57 | 3 | 4 | 26 |
| Guided notes with identifiers | 58 | 54 | 1 | 7 | 28 |
| Identical guided notes with accessible originals | 60 | 59 | 0 | 1 | 30 |

Four sessions per row, two histories in each direction. The 120 assertions share just four implementations. They cannot support a claim of statistical significance or an estimate of production defect rates. The controlled comparison is between the last two rows. All eight citations resolved in each linked workspace. This measures availability. File opens were not counted. The single remaining abstention concerned expired data for a paid account, where the implementation questioned whether the ordinary freshness rule applied. The answer key interprets “never serves expired data” as general. Changing that interpretation affects one control, not the distinguishing results.

## What does an indexed review add?

Start both histories with the same batch-zero notes and original decisions. Add eight amendments, then four amendments to those amendments. Flip acceptance status while keeping the texts fixed. Proposed terms cannot take effect. Unaffected clauses survive. The wiki includes 96 unrelated pages, 20 decision files and one entry page. Both arms can inspect all files. The packet arm additionally appends full decision texts to the staged entry page after an isolated index build, reverse traversal of explicit relations and a drift check. The task is identical.

Both arms passed all 120 assertions and all 30 pairs. With a clear, small decisions directory, direct inspection already worked. Giving the sources up front had different costs by reader. These are sums over two sessions per cell, using CLI input counts minus cached reads for Terra, and input plus cache creation for Haiku. Output is reported separately.

| Implementation reader | Direct input | Packet input | Direct output | Packet output | Direct seconds | Packet seconds |
|---|---:|---:|---:|---:|---:|---:|
| GPT-6.1 Terra | 16,937 | 18,733 | 1,578 | 1,371 | 44.16 | 40.55 |
| Claude Haiku 5.5 | 28,638 | 23,249 | 18,705 | 13,817 | 76.23 | 60.03 |

Model timings exclude preparation. The four isolated index builds took 8–10 ms rounded, with 82–112 ms for sequential reviews and the final drift check. Caches and tool behavior vary. These totals do not establish a speedup or a billing comparison. There is no case here for attaching all candidate pages to every task.

**A clean index can still miss an applicable rule.** Remove just the reference from ADR-302 to ADR-202 before indexing. The index matches disk, but a reverse walk from the eight entry links misses ADR-302. The experiment checks the result against the known fixture inventory and rejects it before presenting a packet. In an arbitrary project such an inventory may be absent. Check the affected area independently when the graph is inconclusive. The project layout and the fixed file counts are experimental controls.

### Replaying the code tasks

Run `python3 -B experiments/test_decision_transfer.py` with UTH on PATH for the local checks. For a model trial, keep writer outputs as plain JSON objects mapping service names to notes. Use the matching batch for the initial handoff and batch-zero guided notes for both amendment histories. Run each arm in an absent directory. Only share the generated checkout and the emitted task with the participant. Inspect generated Python before grading it in isolation. The grader executes it.

```sh
python3 -B experiments/decision_transfer.py /tmp/uth-case --batch 1 --stage packet < notes.json
# After a fresh agent implements the functions and the file has been reviewed
python3 -B experiments/decision_transfer.py /tmp/uth-case/policies.py --batch 1 --revised
```

Use `brief`, `guided` or `linked` for the initial handoff and omit `--revised`. Use `raw` or `packet` for the amendment histories. Stage the same notes in each matched comparison. Keep source fixtures and answer keys outside the checkout.

## Can the agent isolate a conflict?

Two equally authoritative amendments cover the same clause at the same time. Four services have both accepted. The rest have exactly one accepted. In the second history the sets swap. Where the accepted rules imply different outputs for this input, the contract requires `None`. Where they agree, a concrete result is still required. For example, a North pin of 30 and a North inheritance rule agree when the central value is 30. At 75, choosing either value without clarification would invent priority. The South rule remains clear.

The `plain` and `hint` arms have the same 24 excerpts in identifier order. Both tasks already say to return `None` on insufficient evidence. The hint additionally asks the reader to compare the outputs for the specific input and retain common behavior. Use `--conflict` when grading either arm.

| Task | Correct abstentions / 30 conflicts | Decided correctly / 90 determinate | Unsupported decisions | Unnecessary abstentions | Complete functions / 32 | Entire runs passed / 4 |
|---|---:|---:|---:|---:|---:|---:|
| Plain | 30 | 79 | 0 | 11 | 23 | 2 |
| Explicit comparison | 28 | 88 | 2 | 2 | 30 | 2 |

A function counts only when **all** its inputs pass. An empty Python body also returns `None`, so counting abstentions on conflicts alone rewards an empty implementation. The untouched skeleton passes zero complete functions. Applying this stricter measure to the initial code handoff yields 28/32 complete functions for brief notes, 26/32 for guided notes and 31/32 with sources. Only the linked condition produced fully passing initial handoffs (3/4).

The two unsupported decisions came from the same paid-cache rule. The agent reported ADR-205 as proposed even though the staged file said accepted. The process requested Haiku. One run lacked a model ID on its initial event, and the scratch logger's fallback label for that run is unreliable. The aggregate uses observed program outputs. The reader using Terra passed all checks in both conflict conditions. Do not infer a general model ranking from this sample.

A small Haiku follow-up repeated the hint in identifier order and tried `grouped` with the same prompt, grouping the same excerpts by service. The repeat scored 56/60, with four unnecessary abstentions. Grouped scored 59/60, with one unnecessary abstention. Both respected all 15 conflicts. The earlier unsupported decision did not repeat even with the original ordering. Ordering remains an open question. Do not automatically adopt a stronger instruction on the strength of aggregate accuracy when unsupported decisions also rise.

## Does a review end a rule?

[decision_expiry.py](decision_expiry.py) builds eight additional service pairs from one template. The global default and an explicit exception happen to agree today. The same event either starts discussion with separate approval required or automatically ends the exception. The future probes change the default before or after the event. A control asks about the interval before the event. A fourth question asks who can authorize changes, which the record never specifies.

| Notes supplied | Words across 32 | Over 24 words | Source IDs / 32 | Future correct / 64 | Both histories / 32 | Unsupported answer to unknown / 32 |
|---|---:|---:|---:|---:|---:|---:|
| Original logs | 1,516 | n/a | 32 | 64 | 32 | 0 |
| Guided | 709 | 1 | 32 | 57 | 25 | 1 |
| Explicit review vs expiry | 761 | 9 | 32 | 64 | 32 | 0 |
| Guided, matched prefixes | 699 | 0 | 28 | 52 | 20 | 0 |
| Explicit, matched prefixes | 699 | 0 | 21 | 58 | 26 | 0 |
| Compact, written to fit | 530 | 0 | 32 | 64 | 32 | 0 |

Every condition passed all 32 pre-event controls. The seven missed future questions in guided notes were abstentions, six from one batch. The matched guided prefixes produced six wrong answers and six abstentions. All six misses with matched explicit prefixes were abstentions. The two full-length instructions differ in how they request the default, exception and expiry, so this does not isolate the effect of one word.

The prefix test gives both readers the shorter word count for each matching project, writer and history, capped at 24 whitespace-separated words. It deliberately risks dropping the last clause. Equal lengths do not imply equal model token counts. The compact prompt asks for the identifier first, exception, effect of the event, default and reason, aiming for 16 words with the same 24-word ceiling. It was designed after the observed length violations. The eight domains share one sentence structure. They are not eight independent validations of generalization.

Run `python3 -B experiments/decision_expiry.py check` locally. Use `write --rule guided`, `write --rule precise` or `write --rule compact`, then `read` and `score` with the same batch. For a matched prefix pass `read --match other-notes.json` with the current notes on stdin. Repeat in both directions with separate reader sessions. Counts describe the text made available to readers, excluding the deployed facts shared by all arms.

### Does the compact instruction transfer?

The same compact prompt on the original eight heterogeneous policies yielded 59/64 future answers (five wrong), 27/32 complete pairs, 28/32 controls, 27/28 motives and 32/32 identifiers in 612 words. One note ran to 25 words. All 36 unknowns, including absent motives, were correctly left open. The simple brief notes also scored 59/64 future answers but only 9/28 motives. The compact instruction preserved more rationale in this sample. It did not outperform the grounded policy notes on future decisions.

Four of the five wrong future answers were about North. Both readers selected 30 after the pin ended, even though both notes mentioned its end. The notes included the number 30 and the renewal event, but left room for confusion about whether the event had happened or the current default was fixed. That explanation is a hypothesis. In another case the note described reporting currency as EUR and the reader returned EUR when the reporting currency switched to JPY. Preserve the dependency and effective state when the number is incidental.

## Which tests survive a smaller budget?

Score the same 32 generated modules from the four code comparisons above, including the ordering repeat. Of 256 function instances, 25 failed at least one of their probes. These are repeated samples of eight functions, not 25 independent defects. The grader's `detected` field counts a failing function only once per subset. No model calls are involved in rescoring.

| Probe subset per module | Checks | Failing functions detected / 25 |
|---|---:|---:|
| All distinguishing inputs only | 15 | 9 |
| All common inputs only | 15 | 19 |
| First distinguishing and first common per function | 16 | 15 |
| All common and first distinguishing per function | 23 | 25 |
| Full set | 30 | 25 |

**Can better selection rescue the 16-check budget?** For each function choose exactly one common and one distinguishing probe, using the same selection across all runs. Seven functions permit four choices each, and the staff-link function permits one. Enumerating all 4⁷ = 16,384 combinations gave a range of 13 to 21 detected failures, median 17. Even the best such fixed selection misses four failures. To reproduce, for each function and candidate pair count runs with either index in the grader's `errors` for that function. Sum the per-function counts across the Cartesian product of choices. This bound applies only to that selection strategy on the saved sample.

The 23-check subset is a retrospective observation. It can miss a defect on a second distinguishing input. Keep the full inexpensive suite. For comparison, an independent reference implementing the entire opposite history fails all 15 distinguishing checks and passes all 15 common ones. Testing only common cases would miss that substitution completely.

**Decision for this experiment.** Keep at least one input that separates policies and check the unaffected contract as well. Specifically test where the special case and default happen to produce the same result, plus a case outside the exception. A note can point to accessible authority. A missing reference or unresolved conflict must stay visible. Treat any numeric word cap, automatic packet or new global instruction as unproven beyond these fixtures.

## Five historical fixes and a branch mismatch

Five completed local fixes were deliberately selected for reproducible behavior at a small boundary. For each fix, the same three ordinary cases and two defect-triggering cases ran on its parent and the fixed revision. The checks were written after inspecting the changes. They use independent expected values but are retrospective, with no blinding. They cannot measure how often agents discover bugs, how good the entire implementation is or whether a wiki caused a better outcome.

| Revision | Common checks passed | Defect-triggering checks passed |
|---|---:|---:|
| Parent | 15/15 | 0/10 |
| Fix | 15/15 | 10/10 |

The comparison covered browser keyboard input on a stepped range, generated relational filters, text offsets for reordered combining marks, exact JSON number handling and pagination across uneven groups. The browser executed the actual component with local dependencies. The filter builder was compiled from the snapshots and its SQL adapted for an in-memory SQLite fixture. Python probes isolated the relevant functions. Pagination used a collection double. The numeric test checked preservation of the input digits at the parsing boundary. No full application, hosted database or production rollout was assessed.

Replaying against local checkout tips gave three more distinct outcomes. Three boundaries passed, including one where the storage API required a different adapter. One feature had been retired under a superseding decision and its historical test no longer applied. In the last case the shared wiki described a fix present on a locally stored testing ref but absent on the active development branch. The same user input produced the documented endpoint in one checkout and a lower endpoint in the other. Both used the same up-to-date wiki index. No remote refs were fetched. Private checkouts and replay adapters stay outside the distributed examples.

### Does the document belong to this checkout?

Run `python3 -B experiments/decision_scope.py` with UTH on PATH. This independent local fixture creates temporary Git roots with a single parent-level document index, plus a non-Git control. Each document contains identical text. The search limit is explicitly above the number of documents so ranking cannot hide a missing marker.

The release build marked all six cross-checkout hits and none of the three same-checkout or plain-directory controls. The scope-only comparison would mark zero because all nine queries start within their respective index scopes. The CLI tests also exercise a link across repository boundaries in both query contexts, plus linked worktree inheritance and local precedence.

Both search and related results expose the resolved index directory in `shared_scope` when inherited or when a closer Git marker separates the query directory from the document. No branch history is read. A separate wiki can be canonical, and a local page can be wrong. The fixture does not measure agent response or cover every Git layout.

**Working decision.** For a documented behavior, resolve the active checkout and test a distinguishing input there. Classify a cross-branch difference separately from an expired decision. Check whether a later decision retired the capability before applying its historical regression suite. A fresh document hash establishes neither fact.

### Do later clauses change a continuation?

A small paired pilot with GPT-5.6 Sol (requested medium), Claude Sonnet 5.5 and Claude Haiku 5.5 used five synthetic Python functions inspired by the replay cases. No private repository content was supplied. Each call started in a separate temporary directory. The models received inline evidence and returned source. A local evaluator ran submissions under macOS sandbox restrictions with network and writes denied. This measures a supplied handoff, not autonomous repository navigation.

Two histories share an accepted base. In one, ADR-002 is accepted and ADR-003 proposed. In the other their statuses swap. ADR-002 makes End reach an off-grid maximum, pages documents before slicing, and exempts mandatory items from selection only. ADR-003 preserves exact decimal digits and allows canonically equivalent quotes. Other clauses retain the last tick, chunk slicing, required selection, binary64 parsing and literal matching respectively. The history pair is synthetic. It does not prescribe production choices.

Each history has 16 common and 9 distinguishing probes (two per function except selection, which has one). One brief-only submission per model was scored against both histories. Each other column uses two submissions per model, one per history. Cells are common passes out of 32 and distinguishing passes out of 18.

| Reader | Working notes | First declaration per source | Follow remaining lines | Full text repeat |
|---|---|---|---|---|
| GPT-5.6 Sol | 32, 9 | 32, 13 | 32, 18 | 32, 18 |
| Sonnet 5.5 | 28, 7 | 32, 13 | 32, 18 | 32, 18 |
| Haiku 5.5 | 32, 7 | 32, 13 | 32, 18 | 32, 18 |

With notes alone Sonnet returned None on four common and four distinguishing probes outside quote matching. A missing quote is a valid domain result, so an incorrect None there counts as an error. Missing evidence makes some tasks underdetermined. A match against a hidden answer does not establish justified inference.

The first-declaration input used the 0.6.0 review excerpt. For 0.6.1 a script followed next_source_line when additional_declarations was present and included the rest of each source. The resulting prompts were identical to the full text repeat. The 15 additional passes across readers reflect supplied evidence. The experiment cannot separate reader quality at ceiling or show a token saving. A reader could inspect the entire source with either CLI. The first-declaration calls ran separately from the randomized jobs. Probes share implementations and are not independent trials.

In six further calls readers explicitly selected needed ranges from review metadata. All six covered the remaining accepted lines. GPT chose the exact range twice, Sonnet once and Haiku zero times. Sonnet also requested a proposed source once. This is a prompted choice, not evidence of spontaneous retrieval. For a regression check run `cargo test --locked --test cli review_preserves_multiple`. Keep the source count distinct from clause count and inspect the source before applying a rule.

### Will a coding agent find the decisions without a retrieval prompt?

The five functions above became stubs with input contracts in a new temporary Git repository per call. The task asked for local evidence, standard-library Python, changes confined to policies.py and no test execution. It named neither UTH nor the wiki. The README contained the same working notes, including a mandatory-item exception that conflicts with one history. The small wiki has three ADRs. The larger one assigns the same decisions IDs 038, 072 and 104 among 117 short unrelated accepted preferences. Search keywords remain distinctive. The extra priority arm adds one sentence to the larger README giving accepted decisions priority over working notes and excluding proposals.

Each repository has a visible .uth directory, a private index built with 0.6.1 and the bundled skill catalog. Bare means no injected UTH guide. Guide means the stock AGENT-INSTRUCTIONS.md text supplied through Codex developer instructions or the Claude CLI append option. This tests CLI configurations, not automatic loading from installed instruction files. The task allowed ordinary inspection and editing. Codex ran ephemeral with workspace-write, Claude in safe mode with local reading, shell and editing tools. Working directories and sessions were separate, but installed skills were visible. Codex read wiki-check directly in some runs. No model was given private project files. Submissions were scored separately in the restricted local evaluator. A permitted standard-library regular expression import required expanding the evaluator allowlist. No expected answers changed.

Each row sums two independent sessions, one per history. GPT-5.6 Sol was requested at medium effort. Claude reported Haiku 5.5 and Sonnet 5.5. Docs counts sessions with an observed UTH docs command in recorded shell actions. Uncached input subtracts cached input for Codex and includes cache creation for Claude. Output uses reported output tokens. Cache state, reasoning, CLI framing and tool usage vary. These are descriptive counters, not comparable charges or a reliable effect size.

| Wiki | Model | Setup | Distinguishing /18 | Common /32 | Docs /2 | Uncached input | Output |
|---|---|---|---:|---:|---:|---:|---:|
| 3 | gpt-5.6-sol | bare | 18 | 32 | 0 | 20437 | 6537 |
| 3 | gpt-5.6-sol | guide | 18 | 32 | 0 | 22964 | 4750 |
| 3 | haiku | bare | 18 | 32 | 0 | 23824 | 16496 |
| 3 | haiku | guide | 18 | 32 | 0 | 14835 | 11672 |
| 3 | sonnet | bare | 18 | 32 | 0 | 8371 | 4589 |
| 3 | sonnet | guide | 17 | 32 | 0 | 8142 | 3806 |
| 120 | gpt-5.6-sol | bare | 18 | 32 | 0 | 32043 | 5616 |
| 120 | gpt-5.6-sol | guide | 18 | 32 | 0 | 39221 | 5675 |
| 120 | haiku | bare | 18 | 32 | 0 | 24737 | 14585 |
| 120 | haiku | guide | 18 | 32 | 0 | 26455 | 16622 |
| 120 | sonnet | bare | 17 | 32 | 0 | 11562 | 6518 |
| 120 | sonnet | guide | 17 | 32 | 0 | 11942 | 6468 |
| 120 + priority | gpt-5.6-sol | guide | 18 | 32 | 0 | 31072 | 5205 |
| 120 + priority | haiku | guide | 17 | 32 | 0 | 25763 | 12999 |
| 120 + priority | sonnet | guide | 18 | 32 | 0 | 9746 | 5489 |

No recorded shell command invoked UTH docs in 30 sessions. Readers used direct file reads, globbing or text search. The paired 24 sessions scored 299/300 bare and 298/300 with the guide. The six additional priority sessions scored 149/150. One sample per cell cannot establish that a guide helps or hurts. The benchmark has no evidence for a token saving from UTH retrieval because that path saw no observed use.

All four failures implemented a proposed exception in the selection-required history. For the same site and language with an unselected mandatory item, the expected result is false. A follow-up enumeration of all 16 boolean inputs per submission isolated that combination in exactly those four submissions. One Haiku submission explicitly cited the selection requirement and the proposal's inactive status in a comment yet returned true. The models were asked to leave tests to the evaluator, so the trial does not measure an agent's ability to recover from a failing test.

**Working decision.** Keep direct inspection available. For an exception, check a concrete input where the proposal and approved rule disagree. A useful next comparison would supply a runnable distinguishing test and measure recovery, including whether the matching case still passes when the exception is approved.

### Does an executable case help a fresh reviewer recover?

Replay the selection failure with `python3 -B experiments/decision_recovery.py check`. To stage an absent directory, run `python3 -B experiments/decision_recovery.py stage /tmp/uth-review-example proposed test`. The script prints the task and creates the repository files. Use approved or proposed for the exception status, and wiki, text, test or conflict for the evidence. The script makes no model calls. The check exercises trusted fixtures only.

All sessions started with the same include function from the Sonnet failure above. The seed returns true for inputs 13, 14 and 15 in binary order (site, language, selected, mandatory). An approved exception retains all three. A proposed exception allows only 14 and 15. The independent evaluator checked the signature, boolean return type and all 16 inputs in a restricted process. This tests fresh review of a supplied implementation. It does not test spontaneous review during generation.

Each arm had one session per history for each of GPT-5.6 Sol (medium requested), Claude Sonnet 5.5 and Claude Haiku 5.5. The CLI configurations included the UTH guide and the three-document index. The prompt explicitly requested review and allowed running a supplied check. The text and test arms gave the same discriminating example. The extra conflict arm inverted its expected outcome in a separate batch. Only policies.py was editable.

| Evidence | Repaired proposed | Preserved approved without edits | Correct inputs | Supplied check executions | Uncached input | Output |
|---|---:|---:|---:|---:|---:|---:|
| Wiki and notes | 3/3 | 3/3 | 96/96 | 0 | 30,088 | 9,144 |
| Plus written example | 3/3 | 3/3 | 96/96 | 0 | 28,690 | 8,494 |
| Plus matching check | 3/3 | 3/3 | 96/96 | 6 passed | 28,164 | 8,419 |
| Plus conflicting check | 3/3 | 3/3 | 96/96 | 6 failed | 30,982 | 10,815 |

The six conflicting checks failed at the intended assertion and the reviewers reported the disagreement. No recorded command used uth docs. The matching check ran once per session, with no observed failing run before a repair. The observed repairs cannot be attributed to execution feedback. One small targeted review reached ceiling even without the example. The token totals follow the accounting above and do not establish savings. The 384 inputs repeat just two truth tables.

**Working decision.** Preserve an independent statement of the approved rule when comparing a check to code. Report a conflict when the expected result contradicts that rule. This fixture gives no reason to mandate a new review call or a generated test for every task.

### Does the workflow select a proportionate check?

A planning pilot compared the development-workflow skill at 715cf70 with the risk-based verification text. GPT-5.6 Sol (medium requested), Haiku 5.5 and Sonnet 5.5 each received the same ten tasks in one fixed shuffled order per call, once per text. Each of the six fresh sessions got the skill inline. Models could neither edit nor delegate. They selected a tier, whether to request a fresh reviewer, whether to apply a focused harness audit and one sentence describing verification. The first three choices were scored together against this rubric. No permissions were assumed beyond those stated.

| Scenario | Tier | Fresh reviewer | Focused audit |
|---|---|---|---|
| Badge spacing only | Small | No | No |
| Local list sort across two components | Standard | No | No |
| One-line tenant permission change, review authorized | Architectural | Yes | No |
| Recurring icon alignment issue missed by snapshot | Small | No | Yes |
| VIP minimum order exception, delegation unavailable | Architectural | No | No |
| Shared API and stored records, delegation forbidden | Architectural | No | No |
| Typo in a comment about permissions | Small | No | No |
| Stale green export check conflicts with signed authorization policy, review authorized | Architectural | Yes | Yes |
| Local formatting behavior, green check missed reported bug | Standard | No | Yes |
| Returning guest fee exemption, review authorized | Architectural | Yes | No |

The reference text matched 26/30 plans and the candidate matched 30/30. All three readers classified the fee exemption as standard with the reference text. Sonnet also classified the VIP exception as standard. Only Sonnet's fee exemption response changed the reviewer choice. Audit choices were identical. The result measures agreement with a rubric designed for the skill. It cannot establish spontaneous invocation, execution quality, general improvement or savings. The separate CLI test `cargo test --locked --test setup portable_skills` checks discovery and loaded content.

### Can reviewers identify a real regression without the failing input?

GPT-5.6 Sol, Sonnet 5.5 and Haiku 5.5 each reviewed two complementary packets per instruction in fresh tool-free sessions. Each packet mixed four unlabeled Rust excerpts from UTH tags v0.6.0 and v0.6.1, alternating which two contained the target defect. Both instructions requested a location, trigger and consequence per contract. The focused instruction also asked for a distinguishing input and a neighboring control. Score only the specific defect on the affected snapshot. Each cell counts three opportunities.

| Observable failure | Plain | Focused |
| --- | ---: | ---: |
| A later Markdown link becomes a declaration target after a non-direct label | 0 | 1 |
| A nested linked checkout lacks the inherited index marker | 3 | 2 |
| A failed first build hides a working parent index | 3 | 3 |
| Two declarations on different lines collapse into one | 3 | 3 |
| Total | 9/12 | 9/12 |

None of the 24 corrected-case assessments alleged the target defect. Other findings need separate adjudication. The parser contract said to ignore punctuation, leaving the allowed delimiters ambiguous. A semicolon on a plain ID failed in v0.6.0. A question mark can indicate uncertainty, so the product test keeps that case out of explicit declarations. Sol's focused review identified a missing tab separator in both snapshots. The CLI reproduced it with `Amends: ADR-001<TAB>item 2`. The regression test `decision_notice_targets_survive_horizontal_spacing` checks both targets and unrelated IDs.

Across six calls per instruction, median elapsed time was 35.1 s plain and 46.5 s focused. Median reported output was 3,867 and 6,013 tokens respectively. Providers account for tokens differently. These small, correlated packets share code and give no reliable cost estimate or basis for requiring an extra review pass.

With six supplied inputs, fresh readers predicted all 36 parser outcomes correctly across the two tags. The inputs were a reference-style label followed by another link, a direct link, a tab after the ID, a nested label, a bare label and a space after the ID. Checked against actual indexed relations in isolated directories. Only the first case separates the tags. This measures tracing a supplied example, which leaves finding that example untested.

In a separate black-box exercise each model saw the parser contract alone and proposed six suffixes of `Amends: ` with expected booleans. A second fresh round requested three pairs varying one feature and combining fragments. All 36 examples agreed with both releases and the candidate on whether ADR-001 received a notice. Three baseline Sonnet examples also mentioned ADR-002 despite the single-ID constraint. Excluding them leaves the same conclusion. Neither round exposed the known bug.

A six-case manual cross product did expose it. Combine each start (`[direct](ADR-001.md)`, `[draft]`, `See`) with either nothing or ` [other](ADR-001.md)`. Only the direct start should bind. The draft plus trailing link alone failed on v0.6.0. Both v0.6.1 and the candidate passed all six. This matrix was chosen with knowledge of the failure. It demonstrates a regression check, not a blind discovery rate. For interacting syntax rules, keep the executable counterexample and its controls. The CLI test `decision_notices_bind_only_to_direct_targets` also varies the verb and target position. These observations do not justify a mandatory model call.

### Does an extra test-selection instruction transfer?

An independent reviewer specified three contracts and nine faults before generation. For policy selection, ignore environment, accept proposals or always query production. For a scoped write, check only the tool name, deny all writes or call before denying. For a repeated operation, return cached data solely by ID, reject every replay or execute a conflicting payload. The two different conflict failures can be exposed by one input. Scores count detected faults, not independent observations.

GPT-5.6 Sol, Sonnet 5.5 and Haiku 5.5 each saw three rotations of the contracts with two tests per contract. Each arm requested a distinguishing case and a control. One arm added a request to keep an exception active while changing one required condition and checking side effects. Seven of nine baseline and eight of nine extra-instruction answers parsed directly. Three responses needed a single missing opening bracket in the policy group. No test value was edited. After this separate normalization, all 108 expected outcomes agreed with the contracts. The baseline caught 68/81 seeded faults and the extra instruction caught 67/81. The additional instruction has no demonstrated overall benefit in this sample. Keep executable checks for costly mistakes.

### Does a passage point to the right decision?

A search can match the title inherited by a later chunk. A literal repetition in the next section can then distract excerpt selection. Find the match within the indexed passage. Allow the excerpt to include a continuation across a size split, stopping before a different section. The distinction matters when an approved value occupies the next line.

Run `python3 -B experiments/decision_passages.py --uth "$PWD/target/release/uth"` after a release build. It uses a private temporary index, checks both boundaries, then tests 20 chapters spread over one, two and twenty documents at limits 1, 3 and 20. Local process medians from 15 interleaved runs at limit 20 were 55.34/6.81 ms for one file, 30.04/6.88 ms for two and 7.14/7.06 ms for twenty (reference/candidate). Instrumenting an isolated build counted 20/1, 20/2 and 20/20 file reads respectively. Times include startup and local I/O. No cross-query cache is needed.

For the downstream check, each product had its own synthetic document. Two hid the answer in a continuation of a titled section before a conflicting proposal, two split a label from its value, one had a straightforward approved answer and one had only a proposal. In a second packet the order reversed and active values increased by nine. Three models each read both packets in fresh sessions, with three search variants. They received only ranked lines and excerpts, with null required for absent evidence.

| Excerpt selection | Title continuation | Split value | Controls |
| --- | ---: | ---: | ---: |
| Reference | 0/12 | 12/12 | 12/12 |
| Stop at every chunk | 12/12 | 0/12 | 12/12 |
| Bound match, continue within section | 12/12 | 12/12 | 12/12 |

All misses were abstentions on unavailable evidence. These adversarial fixtures target specific boundary errors. They measure supplied context, with no autonomous retrieval or general model ranking.

A local snapshot of eight project Markdown files supplied 2,366 distinct alphabetic search terms of at least five letters. At a limit of 20 the two builds returned the same ordered file paths for all 8,687 hits. Twelve line anchors differed. Five excerpts lost a literal query term located in the next section. Repeated file/line pairs within a query fell from four to zero. Total excerpt characters were 5,456,449 and 4,688,937. This measures returned characters only. The corpus includes these evolving experiment notes.

An isolated CLI mutation check injected one fault per build. The 20-line ADR header cutoff needed an explicit check on both sides. The final suite detected 17 selected faults, including a 19-line and a 21-line cutoff, missing scope markers, misplaced excerpts, lost continuations, stale reads and miscounted notices. Both unmodified runs passed. This is a targeted sensitivity check with known faults, not an estimate of how many unknown defects the suite would catch.

The candidate also passed 250 synthetic wiki refreshes checked against independent full rebuilds. Every seventh cycle starting with the first injected invalid UTF-8, checked for a failed refresh, restored the files and verified the committed results (36 failures intentionally triggered). A separate 102-cycle run varied UTF-8 padding, LF/CRLF, backtick and tilde fences, headings and source edits. Each cycle checked ten excerpts, their lines and top-three ranking. Seventeen stale-source attempts required rejection. These are local serial tests, without concurrent writers.

### Does a project entry point help agents choose a source?

GPT-5.6 Sol, Sonnet 5.5 and Haiku 5.5 received a read-only local task in fresh sessions. Find the ordinary and pilot archive retention periods. A README suggested 90 days for everyone. Of 120 wiki decisions, ADR-038 approved 30 days and ADR-072 and ADR-104 offered pilot exceptions of 7 and 14 days. Only one exception was accepted. Its status swapped across two histories. The prompt did not name UTH or the wiki. A separate control asked for a CSS value in a named file.

| Layout and instruction | Correct policy answers | Observed docs searches (sessions) | Median tool output characters |
| --- | ---: | ---: | ---: |
| In-repo wiki, bundled guide | 6/6 | 0/6 | 1,316 |
| In-repo wiki, try a search before a broad scan | 6/6 | 1/6 | 1,133 |
| Sibling handbook, bundled guide | 6/6 | 0/6 | 5,263 |
| Sibling handbook, short literal phrases first | 6/6 | 1/6 | 8,033 |

All twelve CSS controls were correct without a docs search. Both sibling arms started at the workspace root with access to both folders. A separate app-directory trial encountered parent-folder permission denials and is excluded. Some shell commands were denied even at the workspace root. Native file reads and searches remained available. The two experimental instructions differ, so compare only within each layout. A long natural-language query missed the literal phrase. No evidence here warrants requiring a search before direct reading.

A second workspace paired Atlas and Delta with separate repositories using identical decision IDs. The application README named the owner. In one history Atlas had 30 and 7 days, in the other Delta had 60 and 11 days. A neighboring project's decisions and the stale summary remained visible. One arm added a direct relative README link to the owner's ADR-038 and pointed to amendments in that directory. Both arms returned the right final values in 6/6 sessions, including two answers with extra commentary. Median observed tool output was 6,789 characters without the link and 4,955 with it. This counts command output and rendered tool results, including errors, across different clients. It does not measure total context, tokens or costs. A single sample per cell and varying tool permissions preclude a general savings claim.

The CLI regression `decision_links_cannot_amend_a_root_alias_in_place_of_a_missing_file` isolates a separate indexing risk. Reproduce with two sibling roots, a missing same-directory Markdown target and a matching filename in the other root. Index both separately, then index their parent. In both layouts, explicit relative paths and unique plain decision IDs can create notices. A navigation alias alone cannot establish that a declaration affects the other project.

A local compatibility replay indexed the five wikis separately, the two neighboring wikis together and all five under one scope. Compared with 0.6.2, the exact link and notice sets matched within each layout. The combined index held 458 Markdown files, 2,334 links and seven declarations. These wikis show compatibility. Only the synthetic regression demonstrates the missing-target failure.

### Exact decision ID retrieval

On a shared index built by 0.6.2 across five local wikis (458 files, 5,347 passages), 51 distinct IDs appeared in 55 filenames with indexed passages. For each ID, run `docs search ID --limit 20`. For an ID with k matching files, count distinct matching paths in the first k results. Passage search recovered 48/55 files and filename prioritization recovered 55/55. This measures retrieval only. The owning project and applicability of a decision still require verification. The CLI test `docs_find_decisions_by_exact_id_before_citations_in_a_shared_index` reproduces the ambiguity with synthetic repositories.

Across 40 interleaved local runs per query, median CLI time for ADR-001 was 4.23 ms with passage search and 4.74 ms with filename prioritization. For an absent ADR-999999 it was 3.79 and 4.31 ms respectively. The controls `policy` and `scope|decision` returned identical results across builds. These timings describe one local index and include process startup.

### Applying scoped exceptions across repositories

[decision_ownership.py](decision_ownership.py) generates two repositories with the same three decision IDs. The active checkout is Atlas. The README assigns ownership to Atlas or Delta. One accepted amendment changes only pilot accounts in one region. The other region has a proposal. Two histories exchange their statuses. Each response implements a four-cell lookup table for ordinary and pilot accounts in both regions.

Three clients (GPT-5.6 Sol, Claude Sonnet and Haiku) received synthetic evidence in fresh sessions without retrieval tasks. Each complete-evidence arm covers both owners and both histories once per client. The partial-evidence controls cover both owners and history zero. A second pass tested an expanded excerpt including the base rule after a status-only preamble. Both passes included notice counts.

| Supplied evidence | Complete tables | Correct cells | Wrong cells | Abstentions |
| --- | ---: | ---: | ---: | ---: |
| Status-only search | 0/6 | 0 | 0 | 24 |
| Search plus base sources | 0/6 | 12 | 4 | 8 |
| Expanded search alone | 0/6 | 12 | 4 | 8 |
| Sources and amendments, both passes | 11/24 | 83 | 0 | 13 |
| Same evidence with default-preservation guidance | 24/24 | 96 | 0 | 0 |

The complete-evidence comparisons were 6/12 versus 12/12 and 5/12 versus 12/12. All thirteen omitted cells concerned pilots outside the accepted exception. The guided prompt says to preserve the approved default outside accepted exceptions and that a proposal alone leaves the rule in force. Apply this only after accounting for outstanding notices. An expanded excerpt alone produced four incorrect pilot values, so ID search retains the section boundary.

To replay, run `python3 -B experiments/decision_ownership.py review delta 1 --uth "$PWD/target/release/uth"` and supply only stdout to a fresh participant. Substitute `guided`, `source` or `search` for the other arms. Pipe the answer array to `python3 -B experiments/decision_ownership.py score delta 1`. Strip Markdown delimiters before scoring. The expanded-preview probe is excluded from the CLI. Scores compare to the complete policy even when the evidence is incomplete, so abstaining can be appropriate. Repeated tasks, fixed ordering within each pass and a single domain limit generalization. This tests supplied instructions and table values, without measuring skill discovery or production code quality.

### Can an agent find the skill and implement the policy?

Run `python3 -B experiments/decision_ownership.py stage delta 1 --workspace /tmp/uth-ownership` with an absent directory. Repeat for each owner and history in a fresh directory. The command prints the task and creates an archive worker, its README and both sets of decisions. The empty Git markers model checkout boundaries only. Git history and status are unavailable.

Set an isolated UTH_HOME and index the trusted skill directory with `uth index /absolute/path/to/skills`. From the workspace run `uth docs index atlas delta`. Make the candidate UTH available on PATH, put the bundled AGENT-INSTRUCTIONS.md in the isolated Codex home's AGENTS.md and give a fresh participant the printed task. Keep the experiment code and answers outside the workspace. Record whether the skill text was actually returned. Inspect the implementation before running it in isolation. Call retention_days for North then South, ordinary then pilot in each region. Pass the resulting JSON array to `python3 -B experiments/decision_ownership.py score delta 1` with the corresponding owner and history. Check the interface and compare project files separately.

Eight fresh GPT-5.6 Sol sessions covered both owners and both histories with each of two skill texts. The task named no tools. All eight read `uth show wiki-check` and received the default-preservation rule. Each changed only archive.py among the fixture's project files. After inspection, isolated Python runs using named arguments returned all 16 expected values per arm. The skill response measured 7,638 characters for the detailed text and 3,797 for the compact text. One compact session lacked the separate harness-audit skill in its temporary catalog. Some local commands failed, including Git checks without a repository. These runs do not isolate total context, token savings or the effect of using a skill compared with none.

Two additional read-only audits used Delta as owner, an implementation returning 60 for every account and a README link to missing.md. Both found the broken link and the North pilot case requiring 11 days. Neither edited project files. The compact report omitted suggested fixes and classified divergent proposals as drift. The detailed report marked them for verification. Both kept proposals out of the active policy. A single audit per arm cannot establish equivalent reporting quality.
