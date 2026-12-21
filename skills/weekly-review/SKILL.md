---
name: weekly-review
description: Review weekly coding agent usage in UTH, compare local Codex and Claude metrics, follow up on past decisions and propose bounded improvements. Use for weekly harness feedback, not phone activity or repository audits.
---

# Weekly coding review

Start with `uth review latest` and `uth --json review history`. Use the requested window. If missing, run `uth --json review run --end YYYY-MM-DD` for the exclusive UTC end and, if needed, the preceding week. Compare only adjacent non-overlapping windows. Local records are partial. Never open conversations, export logs or infer personal preferences from counts.

First follow up on the last decisions. For an applied change, compare the baseline with the first full week after application, keeping agent, denominator and coverage comparable. State confounders. Skip dismissed suggestions. An accepted experiment can still be pending. Changes in rates alone do not establish causality.

Use the aggregate counts to prioritize at most three questions. Failed tools include expected nonzero exits. Empty searches can be correct. Skill reads cannot prove compliance. Include denominators and missing measurements. For each justified proposal give the signal, a plausible alternative explanation, the smallest experiment, a success criterion and what would justify reverting it. Prefer synthetic reproductions. Do not prescribe a new rule from one noisy sample.

For skill outcomes, group by skill and full revision. Separate test claims from judgment. Both are self-reports. Silence, unknown results and reads are not votes. A repeated negative signal is a reason to reproduce a mismatch. Check the installed revision and applicable project exceptions before proposing a narrower trigger. For a recurring successful procedure, look for independent examples of reuse before proposing an edit to an existing skill. Suggest a new skill only when no existing one fits. Require a trigger, an exclusion case, a check and explicit approval before promotion.

Repeated failures across comparable weeks can motivate a focused harness audit. Identify a reproducible task before attributing a failure to an instruction or missing check. If the aggregates cannot identify the task, say what evidence is missing. Keep any project investigation separate and authorized.

Ask which suggestions to try. Only record explicit decisions via `uth review decide --end YYYY-MM-DD METRIC STATE`. Use the report's metric key and one of `watch`, `dismissed`, `accepted` or `applied`. Mark applied only after a verified change. Do not edit a project, alter global rules or publish on the authority of a report. Follow the authorized scope and project instructions for implementation. Keep the review outside project docs and memory.
