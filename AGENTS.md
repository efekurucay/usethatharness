# Working on Use That Harness

Read [wiki/README.md](wiki/README.md) for product direction, decisions and the evidence needed to revisit them. Check `git status -sb` and the affected code before resuming work. [AGENT-INSTRUCTIONS.md](AGENT-INSTRUCTIONS.md) is the template installed for UTH users. Keep repository-specific instructions here.

Use UTH on this checkout. Read known files directly. For discovery, check `uth docs info` and search with short phrases. If no index exists, follow the wiki links. Use a temporary UTH home for fixtures so tests cannot replace a user's catalog, write personal feedback or call real services.

Verify the affected behavior and a neighboring case. Run `sh scripts/check.sh` for CLI and review changes. See [verification](README.md#verify-a-change) for gateway checks. Check the checkout binary when the installed CLI differs.

Record durable product decisions, rationale, scope and what could change them in the wiki. Keep command details in README, measurements in experiments and change history in Git. Check affected links before refreshing the local index.
