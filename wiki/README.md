# Use That Harness · Product vision

A developer should be able to open their usual coding agent in any project and continue work without repeating project decisions. UTH helps the agent find the right capability, check the evidence for a decision and learn from use. Ordinary work must stay possible without an account, a running service, a second model or a prescribed wiki layout. Remote access is an explicit deployment choice.

## How much context is enough?

Borrow the question from DFA minimization. If two histories look equivalent, what future request could require different answers? Keep the distinction that changes the answer and a link to recoverable evidence. This is a design heuristic. Software tasks have open-ended inputs.

For example, an approved exception and a proposed exception can mention the same site. A request to apply the rule there distinguishes them. Keep approval, scope, default, rationale and invalidation conditions. If the exception is revoked, the default must still be recoverable. See the [decision experiments](../experiments/decision_context.md).

## Decisions that guide development

| Question | Working rule | Where to verify |
|---|---|---|
| Discovery — what should the agent load? | Prefer a known source or a narrow lookup. Skip unrelated matches. A new mandatory lookup has to justify its cost on tasks where it adds nothing. | [Catalog](../src/catalog.rs), [discovery tests](../tests/setup.rs) |
| Knowledge — what can the agent trust? | Preserve each project's own sources. Trace a claim to its source and distinguish an amendment from approval. A changed reference prompts inspection. Age alone cannot invalidate a decision. | [Document links](../src/relations.rs), [drift tests](../tests/cli.rs) |
| Experience — what helped? | Tie voluntary feedback to the skill text actually read. Separate revisions, reported test evidence and judgment. An unreported result is unknown. Keep personal activity out of the repository. | [Outcome collection](../src/review/feedback.rs), [feedback tests](../tests/review.rs), [weekly digest](../scripts/weekly_review.py) |

## Next decision · should feedback influence discovery?

Keep feedback advisory. A skill can be useful in one project and irrelevant in another. Reports share a local UTH home and cannot establish project-specific success or causality. Do not automatically change ranking, rewrite skills or promote private experience into shared instructions.

Use the [weekly review](../README.md#weekly-coding-review) to identify repeated friction. Reproduce it with a small, shareable case and a neighboring case where the skill should stay inactive. Compare with and without the proposed change under the same conditions. Check correctness, unnecessary calls, latency and uncached input. The [five-task replay](../experiments/stabilization.md) found equal correctness and higher median cost with guidance. Keep the simpler behavior if the benefit is unclear. Reopen research on a reproducible failure or a recurring comparable signal.

Prefer a project test for a mechanical failure. Narrow an existing skill when its trigger is too broad. Propose a new skill only for a recurring procedure with evidence of reuse, an exclusion and a check. Require approval before sharing it.

## When should an agent take initiative?

A good handoff preserves the user's objective, evidence of an unmet need and the limits of the assignment. An agent should be able to finish the requested work without inventing extra work. For example, a practice plan may leave an assessed topic uncovered. An existing practice block for that topic changes the decision even when the requested output stays identical.

When a topic search crowds out one side of the question, use [balanced search](../README.md#project-knowledge) with separate phrases for the requirement and its coverage. Check scope, dates and approvals in the returned sources. Ranking cannot decide which source governs. Missing evidence leaves coverage unknown. The [initiative experiment](../experiments/initiative.md) separates noticing a gap from choosing how to respond. The [optional advisory command](../README.md#optional-initiative-advice) accepts a classification from the caller. It leaves tool execution and authorization outside the recommendation. Explicit local feedback can adjust the timing of optional suggestions only. Test new policies against empty and swapped profiles. A preference cannot grant permission. Keep prompts experimental until paired tests show added value without worse deliverables or needless interruptions.

## Try UTH on itself

From this repository, follow the [setup instructions](../README.md#add-a-project-optional) if needed. In a disposable catalog, `uth --home "$TEMP_HOME" docs index .` indexes this checkout when `TEMP_HOME` is a fresh private directory. Use the same home for each command.

- When the topic is unknown, use `uth docs overview` to locate entry pages. Link counts guide discovery and carry no approval weight.
- Search for `product vision` and follow the decision experiment link. A fresh session should be able to explain why a proposal alone cannot override an accepted rule.
- Use `docs related wiki/README.md` to trace the sources. Inspect `docs check` before refresh to see which unchanged pages may need review.
- Use [skill feedback](../README.md#optional-local-skill-feedback) only for material use. Test duplicate reports and changed skill text with synthetic data. Keep raw conversations, private paths and credentials out of fixtures.
