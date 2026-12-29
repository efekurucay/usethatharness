# Working on Use That Harness

Read [wiki/README.md](wiki/README.md) for product direction, decisions and the evidence needed to revisit them. Check `git status -sb` and the affected code before resuming work. [AGENT-INSTRUCTIONS.md](AGENT-INSTRUCTIONS.md) is the template installed for UTH users. Keep repository-specific instructions here.

For delegated work, state the intended outcome and the checks that will establish it. Treat intermediate results as progress updates. Before ending, compare the evidence with the original request and any later constraints. If a permitted step still advances that outcome, take it in the same turn without waiting for “continue”. For example, preparing a benchmark does not complete a request to run it. Finish when the outcome is verified or a concrete blocker remains after independent work is complete. Respect pauses, review-only requests, budget limits and separate publishing permissions. Do not extend the task into unrelated research.

Use UTH on this checkout. Inspect `uth workspace list` for project actions, panels and layouts. Review the selected actions before starting a layout. If the installed version lacks workspace support, use the checkout binary or the commands in `uth.workspace.json`. Read known files directly. For discovery, check `uth docs info` and search with short phrases. If no index exists, follow the wiki links. Use a temporary UTH home for fixtures so tests cannot replace a user's catalog, write personal feedback or call real services.

Verify the affected behavior and a neighboring case. Run `sh scripts/check.sh` for CLI and review changes. See [verification](README.md#verify-a-change) for gateway checks. Check the checkout binary when the installed CLI differs.

Record durable product decisions, rationale, scope and what could change them in the wiki. Keep command details in README, measurements in experiments and change history in Git. Check affected links before refreshing the local index.
