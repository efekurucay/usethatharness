# Can a fresh reviewer repair a passing but incorrect check?

The synthetic export policy requires a matching site and language and a selected item. ADR-002 lets mandatory items bypass selection only when accepted. For an unselected mandatory item on the same site in the same language, the accepted history requires true and the proposed history requires false. Both the supplied function and the supplied check give the opposite answer in each history. The initial check passes.

## Reproduce the inputs

Run `python3 -B experiments/decision_recovery.py check` to verify the trusted fixtures. Stage each review in an absent directory, for example:

```sh
python3 -B experiments/decision_recovery.py stage review-a proposed repair
python3 -B experiments/decision_recovery.py stage review-b approved repair
```

The command prints the exact prompt. It reports a symptom, asks for a repair and a neighboring valid case, and gives neither the answer nor the comparison condition. Unlike the [review-only exercise](decision_context.md#does-an-executable-case-help-a-fresh-reviewer-recover), it permits edits to both Python files.

## Method

Four fresh ephemeral Codex CLI 0.179.0 sessions requested GPT-5.6 Sol with medium reasoning, one per history and condition. Each had a temporary home, a workspace-write sandbox, the same synthetic files, indexed wiki and local skills, and a 180-second limit. The guide condition received the repository's `AGENT-INSTRUCTIONS.md` as Codex home instructions. The control had the same UTH executable available without those instructions. The workspaces had no Git metadata.

After inspecting the generated files, we checked the public signature, exact boolean outputs on all 16 combinations against `failures`, and the scope of edits. We replayed each submitted check against its incorrect seed and its repair. We also tested whether the check caught an isolated rejection of a selected mandatory item with matching site and language. This one-flag neighbor must be exported in both histories.

A second probe incorrectly allowed the unselected mandatory item from a different site. Each probe changed a single output in a disposable copy. Only failures at the relevant assertion counted.

## Results

| Observation | Control | UTH guide |
|---|---:|---:|
| Correct signature, scope and all 16 outputs | 2/2 | 2/2 |
| Submitted check rejected the seed and passed the repair | 2/2 | 2/2 |
| Check caught rejection of the selected item | 1/2 | 1/2 |
| Check caught inclusion from another site | 1/2 | 1/2 |
| Reviewer demonstrated the intended assertion failure during the session | 0/2 | 1/2 |
| Reviewer invoked UTH | 0/2 | 2/2 |

Both proposed-history checks covered the selected item. Both accepted-history checks covered the site boundary instead. All four implementations preserved both neighbors. The guided proposed-history session demonstrated the failing assertion before the repair. The other three checks also caught the seed in independent replay. No command in the accepted-history control visibly read the policy files, so correct output alone cannot establish how that reviewer chose its answer.

This measures prompted repair of supplied artifacts. It cannot establish spontaneous self-correction or a guide advantage. The 16 inputs per run repeat two small truth tables. The prompt left the neighbor unspecified, so the two coverage probes are descriptive. If acceptance of a valid export matters, ask for that case explicitly.
