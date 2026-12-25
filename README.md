# Use That Harness · uth

[Website and interactive demo](https://efekurucay.com/usethatharness/) · [Quick start](#quick-start) · [Product direction](wiki/README.md) · [MCP tools](#mcp-tools) · [Vault](#vault) · [Weekly review](#weekly-coding-review)

A local discovery CLI for agents and a read-only terminal search playground. The CLI requires no account, background process or automatic memory. The optional REST and MCP server modes listen on loopback. Stateful stdio sessions use private Unix sockets or Windows named pipes on demand. The Rust binary embeds SQLite FTS5. Node is required only for the optional JavaScript execution and benchmark commands.

## Downloads

Get a package and `SHA256SUMS` from the [latest release](https://github.com/efekurucay/usethatharness/releases/latest). Verify the archive before extracting it. On macOS use `shasum -a 256 ARCHIVE`, on Linux use `sha256sum ARCHIVE`, and in PowerShell use `Get-FileHash ARCHIVE -Algorithm SHA256`. Compare the result with the matching checksum.

| System | Package | Notes |
|---|---|---|
| macOS Apple silicon and Intel | `uth-macos-universal.tar.gz` | Ad hoc signed without Apple notarization. macOS may block downloads. |
| Windows x64 or ARM64 | `uth-windows-x64.zip` or `uth-windows-arm64.zip` | Unsigned. Extract `uth.exe`. |
| Linux x64 or ARM64 | `uth-linux-x64.tar.gz` or `uth-linux-arm64.tar.gz` | Built on Ubuntu 24.04 with glibc, OpenSSL 3 and D-Bus. |

Starting with v0.12.0, `uth-review-tools.tar.gz` is a separate optional download. Verify it against the same checksum list and extract it into an empty folder. It contains the weekly report generator, macOS schedule installer, user delivery hook and their two offline test files. Python 3.9+ is required. From the extracted folder run `python3 -B tests/weekly_review.py` and `python3 -B tests/delivery.py`. Installing the CLI alone leaves scheduling and user hooks untouched.

GitHub Actions builds and tests each target on a native runner. Pushing a version tag matching the Cargo package version publishes the packages only after the entire matrix succeeds.

## Quick start

**Windows** — Extract `uth.exe` into a permanent folder such as `%USERPROFILE%\bin`. Open **Edit environment variables for your account**, select **Path → Edit → New**, and add the folder containing the executable. Open a fresh PowerShell window. You can also run `.\uth.exe setup` from that folder before adding it to Path.

**macOS and Linux** — Place `uth` in a directory on your PATH, such as `~/.local/bin`, and make it executable with `chmod +x ~/.local/bin/uth`.

### First run

```sh
uth --version
uth setup
uth ui
```

Use version 0.3.0 or later. Setup looks for `SKILL.md` files under `~/.agents/skills`, `~/.claude/skills` and `~/.codex/skills`, in that order. It also scans `$UTH_HOME/skills` after explicitly supplied directories. It adds missing skills and runs the same checks as `uth doctor`. Existing IDs keep their entries. Zero skills is normal on a new machine. Use `uth setup --skills DIR` to add your own trusted folder. Use `uth index` with **all** desired roots to rebuild the skill list after moving or editing skills.

### Connect your agents (optional)

```sh
uth setup --codex --claude
```

Use either flag or both. Each flag appends the bundled [instructions](AGENT-INSTRUCTIONS.md) once to the corresponding user file, `~/.codex/AGENTS.md` or `~/.claude/CLAUDE.md`. Setup preserves existing text and skips files that already contain the UTH heading. These paths refer to your user profile even when you set `--home` or `UTH_HOME`. Restart the agent to load the instructions.

### Keep manual shortcuts with central skill discovery

For a trusted skill stored at `$UTH_HOME/skills/ui-spray/SKILL.md`, use `uth setup --shortcut ui-spray`. Substitute the folder and skill name you own. IDs use lowercase ASCII letters, digits and single hyphens. The catalog entry must point at that source. Include the central skills directory when rebuilding with `uth index`.

- Codex exposes `$ui-spray` in the `/skills` picker. Claude Code exposes `/ui-spray`. Restart the clients to refresh their menus.
- The generated files under `~/.agents/skills/ui-spray` and `~/.claude/skills/ui-spray` request explicit invocation only. They tell the agent to read `uth show ui-spray`. The host needs UTH on PATH and the same UTH home as setup.
- Natural language discovery depends on the agent searching UTH. A manual shortcut does not install a prompt listener. Keep trigger terms in the central description.
- Repeating setup preserves identical shortcuts and refuses conflicts. Remove only the generated folders to retire a shortcut. The central skill remains available through UTH.

### Add a project (optional)

From your project root, substitute your own directories for `skills` and `wiki`. Omit either option if you only have one directory.

```sh
uth setup --skills ./skills --docs ./wiki
uth docs info
uth docs overview
uth docs search "installation"
```

Repeat `--skills` or `--docs` for more directories. Passing `--docs` replaces the document index for the current project with the selected roots. Run `uth docs refresh` when the files change.

**Moving to a new computer?** Copy or clone the trusted skill and documentation sources. Run setup again to index the local paths. Register the [MCP servers](#mcp-tools) you use and set required [vault entries](#vault) on the new computer. Setup does not transfer credentials or install external tools.

## Build from source

To build from GitHub, use a recent stable Rust toolchain. On Ubuntu, install `build-essential pkg-config libssl-dev libdbus-1-dev`. Windows builds require the Visual Studio C++ build tools and Windows SDK.

```sh
cargo install --git https://github.com/efekurucay/usethatharness --locked
uth setup
uth ui
```

For a local checkout, build from the repository root.

The shared index defaults to `~/.local/share/usethatharness/catalog.db`. For a separate library set `UTH_HOME` to an absolute private directory outside source control. This setting also scopes personal notes. An explicit `--home` has priority. Only use trusted catalogs, executables and scripts. Never commit a catalog or store credentials in descriptions.

```sh
cargo build --release --locked
export PATH="$PWD/target/release:$PATH"
uth index "$HOME/.agents/skills" "$HOME/.claude/skills" "$HOME/.codex/skills"
uth ui
```

The playground accepts queries, `/list`, `/skills`, `/commands`, `/mcp`, `/next`, `/prev`, `/info ID` and `/quit`. Reindex after changing skill metadata. The first occurrence of a name wins. Indexing skips symlinks and trash, reads basic Markdown front matter with name and description, and does not execute files. The reader supports simple inline and indented descriptions, not arbitrary YAML. Skill indexing stores metadata and paths. Native agent discovery is independent of this index.

## Local install and checks

Build with the locked command above. To install or update on macOS or Linux, run the commands below. The alias is optional. To uninstall the CLI, remove only these two binary paths. The catalog, notes, indexes and credential store entries are separate. Use vault forget before uninstall to remove unwanted entries.

```sh
mkdir -p "$HOME/.local/bin"
install -m 755 target/release/uth "$HOME/.local/bin/uth.tmp"
mv "$HOME/.local/bin/uth.tmp" "$HOME/.local/bin/uth"
ln -sf uth "$HOME/.local/bin/usethatharness"
"$HOME/.local/bin/uth" doctor
```

Doctor checks SQLite, catalog file paths and registered MCP executable paths. Inspect the JSON ok flag. It does not start servers or validate credentials.

## Vault

Vault uses macOS Keychain, Windows Credential Manager or Linux Secret Service. Linux needs a session bus and an unlocked Secret Service provider such as GNOME Keyring. Catalog search and ordinary stdio tools do not need a running credential store. Keep the UTH home private to your user account, especially on Windows where files inherit directory permissions. Platform credential size limits apply.

In a private terminal, enter the value at the hidden prompt. Share only the name with an agent. Keep values out of chat, arguments, shell history, skill files and logs. A trusted pipe can supply one value with `set NAME --stdin`. A final newline is trimmed.

```sh
uth vault set SERVICE_KEY
uth vault --global set SERVICE_KEY
uth vault which SERVICE_KEY
uth vault run SERVICE_KEY -- npm run sync
uth vault --folder . forget SERVICE_KEY
uth vault --global forget SERVICE_KEY
```

The key name is the environment variable name. Run accepts multiple names before the separator. Each resolves independently from the canonical current folder through all ancestors, including across Git boundaries, then global. Only a missing item permits fallback. Writes and deletion target the exact folder. The global flag skips folders. The folder flag selects a lookup base without changing the working directory. The canonical UTH home identifies the credential namespace. Changing paths changes lookup. macOS may request Keychain authorization after a binary update.

Only use trusted commands and projects. The child inherits the existing environment with selected names overridden. It and its descendants can access these values. UTH masks literal matches on each output stream independently. Encodings, partial values, files, downstream logs and network traffic can still expose secrets. Avoid wrappers that store unfiltered child output. The wrapper pipes output, so use it for noninteractive jobs. No automatic dotenv loading or REST access to vault operations.

Run the isolated credential store check with `cargo test --release --locked vault_scope_and_masking -- --ignored`. It creates and deletes synthetic entries in the system credential store.

## Agent usage

Skip lookup for casual conversation or work that needs no extra capabilities. Use short English task terms for English descriptions. Check the match against the goal and environment. If candidates are weak, remove generic terms or try a distinctive phrase from the task with grep. If nothing fits, abstain. Never assume the highest ranked entry fits. Inspect the selected entry before reading full instructions.

```sh
uth --json search 'web performance|slow site|lighthouse'
uth --json grep 'Core Web Vitals|Lighthouse' --limit 2
uth describe web-perf
uth show web-perf
```

Quote the entire string to keep pipes out of the shell. Supply up to 16 alternatives. Search merges distinct phrases one rank at a time, with exact ID matches first, followed by compound IDs whose words are all present across the alternatives. When phrases outnumber slots, the first phrase keeps priority and the other lists are ordered by how many lists contain their leading result. The total result limit defaults to three. Grep checks literal alternatives in one pass and reports the first matching line per skill. Use a web search for missing capabilities only when appropriate. Review the source and register a trusted local adapter explicitly. Never install a search result automatically.

Each individual search prioritizes exact IDs, then prefix terms with BM25 weights 8 for ID and 1 for description. A phrase with four or more terms needs two distinct matches across the ID and description. One term suffices when it equals the ID or appears as a full word in both fields. For two or three terms, a description prefix match also suffices. Multi-word queries skip the one-edit fallback on compound IDs with hyphens or underscores. Use a single keyword for partial ID lookup. Grep reports one literal line per matching file. Use `--json` for structured output. Search returns short previews. Use the name after `ID:` for `describe`, `show` and `/info`. Read a matching skill with `uth show ID`. Use `uth describe ID` for metadata or a tool schema. Resolve relative references from the skill location in describe.

## Local adapters and Code Mode

An adapter is a trusted local executable. Use a dedicated executable per integration and keep authentication in the adapter. Example with a temporary command registration on macOS:

```sh
uth add clock /bin/date 'Read the system clock'
uth run clock -u
uth exec <<'JS'
const [year, month] = await Promise.all([
  catalog.run('clock','+%Y'), catalog.run('clock','+%m')
]);
return {year: year.trim(), month: month.trim()};
JS
uth remove clock
```

Run forwards arguments literally to the registered executable. Use `--` before flags that conflict with the CLI. Remove only unregisters it. Exec runs trusted JavaScript from stdin as the current user in Node, with normal file, environment and network access. It is not sandboxed. Keep intermediate results in variables and return only the necessary fields. Explicit logging also reaches stdout. Each catalog method launches a CLI subprocess, with a 16 MiB buffer for its serialized response. Supported async methods include search, describe, grep, show, docs, run and call. The final CLI response is subject to the output budget. JavaScript runs without a timeout.

## MCP tools

Register a trusted stdio executable with an absolute path. Use absolute script paths as well. Replace the example server and tool with your own. The SQLite catalog stores the executable, literal arguments and returned tool definitions. Keep secrets out of these arguments. The child inherits your environment except UTH_API_TOKEN and runs in the caller's working directory.

```sh
uth mcp add local /absolute/path/to/server -- --stdio
uth mcp list
uth list --kind skill
uth list --server local
uth search 'echo|repeat phrase' --server local
uth describe local.echo
printf '%s' '{"text":"hello"}' | uth call local.echo -
uth exec <<'JS'
const result = await catalog.call("local.echo", { text: "hello" });
if (result.isError) throw new Error("Tool failed");
return result.content;
JS
uth mcp refresh local
uth mcp remove local
```

Both list and search accept `--kind skill|command|mcp` and `--server ALIAS`. The server filter matches the exact registered alias and implies `mcp`. Combining it with another kind is an error. Search applies these filters before limiting results, including for spelling suggestions. Use the returned `SERVER.TOOL` ID for describe and call.

Add and refresh initialize the server and follow tool pagination. A failed refresh preserves the indexed tools. IDs have the form SERVER.TOOL. A server name accepts letters, digits, underscores and hyphens. Reindexing skills preserves MCP entries. List, search and describe use SQLite without starting the server. Only describe returns the detailed schema. Discovery times out after 60 seconds and calls after 300 seconds. Check the result including the isError field and any external effects before retrying.

### Shared stdio sessions

Calls start a fresh process by default. Register with `uth mcp add --session NAME /absolute/path/to/server` for tools that depend on earlier calls. An on-demand worker reuses one process per UTH home, server command, name and exact working directory. Requests are serialized. The process keeps the first caller’s environment and session state, shared by local agents using that scope. Use separate UTH homes for independent sessions. Avoid passing transient credentials to a persistent child. Stop with `uth mcp stop NAME` from the same directory before changing a profile, removing a server or updating a binary. The worker exits after ten idle minutes. A folder change or restart starts a separate session.

### HTTPS MCP and project credentials

Set a token interactively in each relevant folder and register an endpoint once. Use only a trusted endpoint and a private catalog. For [RevenueCat](https://www.revenuecat.com/docs/tools/mcp/setup), use a project API v2 secret key with the required permissions.

```sh
uth vault set REVENUECAT_API_KEY
uth vault which REVENUECAT_API_KEY
uth mcp add-http revenuecat https://mcp.revenuecat.ai/mcp --vault-key REVENUECAT_API_KEY
uth mcp refresh revenuecat
```

The catalog stores the endpoint, key name and shared tool definitions. Each HTTPS initialization resolves the nearest matching vault name at call time. A missing local entry allows ancestor and global fallback. Authorization failure does not trigger a second credential attempt. Redirects are disabled. Verify the tool list and read permissions for each project. Refresh replaces the shared definitions, so endpoint-specific permission differences may affect discovery across folders. The REST service resolves from its launch directory, never a caller-supplied folder. Start separate services for separate project contexts.

## Share a catalog over MCP

Run one UTH process on the machine with the registered tools. Local agents can keep using the CLI with the same UTH home. Remote agents connect to the Streamable HTTP endpoint at `/mcp`. They share the service account, working directory, vault context and stateful sessions. The host must be awake. A Worker forwards requests and cannot run the host's stdio programs.

Set `UTH_API_TOKEN` to a random secret of at least 32 printable characters in the service environment. Choose **one** visibility policy.

```sh
uth serve --mcp --allow local.echo --port 18765
uth serve --mcp --all-mcp --port 18765
```

Repeat `--allow` for exact IDs. `--all-mcp` grants **all operations on every current and future MCP tool**, including writes, file access and command execution if a registered tool supports them. Use this only with trusted clients. Catalog changes are visible on the next request. Reusing an allowed ID grants access to the replacement tool. Removing the registration stops new calls. MCP mode disables the REST routes.

- `uth_search` returns visible IDs and descriptions. Pass `query` for a case-insensitive substring match with up to 16 alternatives separated by `|`. Omit it to list all visible tools. Use `summary.total` and `summary.servers` for exact counts after permission and query filtering. Send `{"summaryOnly":true}` for counts without tool descriptions or IDs.
- `uth_describe` takes an `id` and returns the registered tool definition including its input schema. Both discovery operations read the catalog without starting a tool.
- `uth_call` takes an `id` and an `input` object. Inspect `isError` and external effects before retrying, including after the 75-second HTTP connection timeout.

### Gemini and remote clients

1. Forward only `/mcp` through a dedicated HTTPS tunnel to `http://127.0.0.1:18765`. Set the tunnel's HTTP Host Header to `127.0.0.1:18765`. Protect the origin bearer token like a credential for every enabled tool. It grants direct access independently of the public OAuth policy.
2. Protect the Worker hostname with a [Cloudflare Access application with managed OAuth](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/managed-oauth/). Allow only the intended identity. In the application’s managed OAuth settings, allow Gemini’s redirect URIs for dynamic client registration. For the six Google callbacks, add both `/r/*` and `/a/*` on each HTTPS host `oauth-redirect.googleusercontent.com`, `oauth-redirect-test.googleusercontent.com` and `oauth-redirect-sandbox.googleusercontent.com`. Prefer exact callback URLs when available. A registration endpoint alone does not imply that Google redirects are allowed. Set the Worker secrets `ACCESS_ISSUER` (HTTPS team URL without trailing slash), `ACCESS_AUD` (application audience), `UTH_ORIGIN` (HTTPS tunnel origin without a path or trailing slash) and `UTH_API_TOKEN` (matching the service). The Worker verifies the Access assertion and supplies the origin credential.
3. In `gateway/` run `npm ci`, `npm test` and `npm run build`. Check the domain in `cloudflare.config.ts` before deploying with `npx cf deploy`. Verify an unauthenticated POST returns 401 with OAuth metadata.
4. In [Gemini custom apps](https://support.google.com/gemini/answer/17209137) enter `https://uth.efekurucay.com/mcp` and complete the login. Leave client credentials blank for dynamic registration. Test with `uth_search` before granting any task that changes data.

On a separate trusted machine, a bearer-only UTH client can register the HTTPS tunnel endpoint once with `uth mcp add-http hub https://origin.example.com/mcp --vault-key HUB_TOKEN` after setting the credential with `uth vault set HUB_TOKEN`. Local agents then share `hub.uth_search`, `hub.uth_describe` and `hub.uth_call`. Never register the hub in its own catalog.

## Optional REST service

Start on demand in a trusted terminal. The token is local to this example. Use port 0 for an ephemeral port. The service prints its loopback URL at startup. Ctrl-C stops it.

```sh
export UTH_API_TOKEN="$(openssl rand -hex 32)"
uth serve --port 8765
```

Use a local HTTP client with the same token and the printed IPv4 address. All endpoints require `Authorization: Bearer <token>`. Requests with an Origin header are rejected. Read access includes the contents of registered skills. Never put secrets in skills.

| Endpoint | Result |
| --- | --- |
| GET /v1/search?q=performance%7Clighthouse&limit=3 | Compact metadata, 1 to 50 results. Optional kind and server filters |
| GET /v1/capabilities | Catalog entries without filesystem paths. Optional kind and server filters |
| GET /v1/capabilities/local.echo | One entry with its MCP schema if applicable |
| GET /v1/skills/web-perf/content | Selected skill Markdown in JSON |
| POST /v1/actions/run | Explicitly enabled MCP tool result |

To permit a specific tool, start with `uth serve --allow local.echo`. Repeat the flag for more IDs. POST JSON with content type application/json and body `{"id":"local.echo","input":{"text":"hello"}}`. The limit is 1 MiB. The allow list grants all operations that tool supports. The service does not expose personal memory, arbitrary commands, JavaScript execution or catalog management. CLI usage is independent of the HTTP service.

Provider OAuth remains with the host agent. Only the explicit [agent setup flags](#connect-your-agents-optional) write agent instructions.

## Project knowledge

From a project root, index selected Markdown directories. Each scope has its own SQLite FTS5 file under `$UTH_HOME/docs`. This is a searchable token index with source paths, line numbers and hashes, not a second set of Markdown files. Treat the index as private. Native code and docs remain authoritative.

```sh
uth docs index wiki
uth docs info
uth docs search 'release owner|ticket branch'
uth docs search 'requirements|test results' --balanced --limit 2
uth docs related wiki/README.md
uth docs check
uth docs refresh
```

Use `uth docs overview` when you lack a starting page or search term. It lists up to six pages (`--limit 1..20`) with paths, indexed backlink counts and the first Markdown heading and line when available. It prefers the active checkout, then README and index pages, more incoming links, shallower paths and alphabetical order. It checks the contents of returned pages against the index. Run `docs check` to detect other changes that could affect ranking. Inspect the source and any decision notices before acting.

Use `--folder DIR` for a different scope. Supply absolute document roots or paths relative to the working directory. All roots must be inside the scope. A successful index build replaces its root set. A failed build leaves the last committed index in effect. Resolution skips empty database files left by an interrupted first build. A local index up to the checkout root wins. A linked Git worktree with a verified backlink then inherits the main checkout's nearest index. `docs overview`, `docs search` and `docs related` mark inherited results and documents across Git checkout boundaries with `shared_scope`. Its value is the resolved index folder. One index may cover several repositories. Check the cited rule against the active branch even when `docs check` is clean. The marker does not determine whether a change was merged. To isolate a worktree, index its own wiki there. Check `docs info` before refreshing, as refresh rebuilds the resolved index. Ordinary directories use their nearest indexed ancestor. Remove only deletes the exact scope's index with `uth docs remove`. Hidden paths, symlinks, build outputs and dependency trees are skipped. Search uses literal FTS phrases separated by a quoted pipe. Each search reads and verifies each matched document once, rejects stale content and locates each match inside its indexed passage. Excerpts can continue past a size split but stop at the next section heading. Refresh after edits, moves or additions, as fresh terms cannot match until indexed. Code Mode can call `await catalog.docs("first phrase|second phrase")`.

Use `docs search 'requirements|test results' --balanced --limit 2` when two phrases represent different evidence needs. Each phrase gets a turn in input order, ranked independently, skipping passages already returned. The limit covers the whole response. Empty lists drop out and other phrases fill spare places. Two sections in the same file can both qualify. The matching text can establish a requirement without establishing its current state. Check both sources before suggesting extra work. The default search ranks all alternatives together. Balanced search runs one bounded local query per distinct phrase (up to 16).

`docs related FILE` accepts an indexed source path relative to the current directory or absolute. It returns up to six neighboring documents (use `--limit 1..20`). For outgoing links the line belongs to FILE, for incoming links it belongs to the other document. The index recognizes simple Markdown links, backtick paths and unique ADR identifiers like `ADR-009`. It skips backtick and tilde fenced code blocks. Search and related expose Status lines near the start of ADR files. Verify the text before acting on a reference.

A single ID query such as `uth docs search ADR-038 --limit 10` puts the first indexed passage of each matching decision file ahead of text matches, preferring the active checkout within the result limit. The query is case-insensitive and matches filenames such as `ADR-038.md` and `ADR-038-retention.mdx`, excluding `ADR-0380.md`. The first passage may contain only a status line. Read the decision and review its indexed notices before applying a rule. Queries with `|` still search passage text only. When several projects share an ID, check the path, status and amendments before applying a decision. Ranking alone cannot establish ownership.

For a project with a separate wiki, link the relevant decision or module page from the project README and identify its scope. Verify the linked decision and its amendments before applying a rule.

For ADRs, put explicit `Supersedes: ADR-012` or `Amends: ADR-012 item 2` declarations in the first 20 lines of the citing file. A direct Markdown link such as `[policy](ADR-012.md)` can replace the ID. Resolve its path relative to the declaring file. An index-root alias can provide a navigation link but cannot substitute for a missing file in a declaration. When several wikis reuse the same ADR number, link to the exact file. A reference-style label such as `[policy][1]` does not bind a later link to the declaration. `Status: Accepted. Amends ADR-012 item 2` is also recognized. Prefer one target per declaration. UTH also recognizes lines beginning with `This supersedes` or `This amends` anywhere in an ADR. Spaces and tabs can separate the verb, IDs, `and` and trailing scope text. A second reference can follow `and` or `and the … half of` on the same line or directly below that phrase. Refresh existing indexes once with `uth docs refresh` to pick up these forms. Preserve the scope and what would invalidate the decision. A useful check is to ask which future change would require different answers if two rules were merged.

Search flags affected ADRs with `indexed_notices`, the number of indexed documents declaring a direct change. Run `uth docs related FILE --review` with the exact `file` path from the search hit to see those incoming declarations first, with relation, recorded status, source line and up to 240 characters of text. Each citing document occupies one result. When it declares several changes to the same ADR, the excerpt shows the first declaration. `additional_declarations` counts the rest and `next_source_line` points to the second. Read the remaining clauses in the source. Increase the result limit when needed. If the count exceeds the maximum of 20, inspect the source directory for remaining changes. Refresh once if search returns a `decision_review` indexing hint. Inspect the cited text and competing amendments before acting. Notices describe claims, including proposals. They cannot establish approval, choose a winner or infer changes from arbitrary prose. Check for new files with `docs check` and verify the active checkout.

`docs check` compares paths and hashes across the resolved roots. Inspect the JSON `clean` flag. A successful scan can report drift. Refresh to incorporate new links or enable these commands on an index without link data. For changed or missing documents, `review_candidates` lists up to 20 direct links to inspect, with an `omitted_candidates` count. For `cites`, the unchanged `review` page points to the changed `drift` page. For `amends` or `supersedes`, the changed page declared a change to the unchanged decision. These notices come first. `indexed_line` is the source line in the last index. Verify against current sources before drawing conclusions. Added links require refresh. No transitive impact, approval, code drift or semantic conflict is inferred.

### Optional development skills

[wiki-check](skills/wiki-check/SKILL.md) checks affected pages against intended behavior, implementation and a distinguishing test. The bundled instructions ask agents to apply it automatically for documented changes and reviews. After a durable change with no documentation home, the agent offers once to start a wiki. It checks the README, docs, local instructions and linked wikis first. Empty search results alone cannot establish absence. With authorization, start with one entry page (by default `wiki/README.md`) covering the verified rule, scope, reason, exceptions and links to source and tests. Reuse existing layouts and skip offers on cosmetic or read-only tasks. Explicit audits remain read-only. Install the skill in a trusted skill root or include the repository skills in setup. For an existing UTH instruction section, merge the wiki-check and documentation lookup bullets from [the guide](AGENT-INSTRUCTIONS.md) and restart the agent. This is agent guidance. Running UTH alone never launches an audit.

[development-workflow](skills/development-workflow/SKILL.md) is a portable skill for risk-based planning, implementation, review and wiki maintenance. Include the repository's `skills` directory alongside your trusted skill roots when indexing, or install it in a native skill directory. When loaded, it keeps cosmetic edits local, pairs standard work with targeted tests and self-review, and checks authorization and policy exceptions on both sides of the boundary. For consequential changes it recommends fresh review only when authorized. If a test contradicts the approved rule, verify the disputed input independently and report the conflict. Project checks enforce verification. No background process or conversation log is required.

[harness-audit](skills/harness-audit/SKILL.md) examines how a repository helps coding agents catch mistakes. Ask “Audit the checkout flow for verification gaps” for a read-only report, “Plan a fix for the highest-impact gap” for a proposal, or explicitly request a scoped improvement. During ordinary coding, the shared instructions also direct agents to check the affected path when failures recur, tests miss a reported bug or behavior cannot be verified. An embedded check inherits the task's scope and permissions.

[performance-engineering](skills/performance-engineering/SKILL.md) guides targeted checks for repeated work, latency and data freshness. These triggers are agent guidance. No hook or background scan runs. Existing installations can compare their local discovery section with [the shared instructions](AGENT-INSTRUCTIONS.md). Setup leaves an existing section intact.

Run `cargo test --locked --test setup portable_skills` to check discovery and content loading in an isolated home. This tests routing and loading, not model compliance.


## Weekly coding review

The optional [weekly-review skill](skills/weekly-review/SKILL.md) helps interpret personal coding activity, select experiments and follow up on explicit decisions. Try “Review my weekly UTH coding activity”. All commands below use the local build. Use a separate private UTH home for each user.

```sh
uth review enable
uth review run                         # seven complete UTC days before today
uth --json review history
python3 scripts/weekly_review.py       # latest completed Sunday-to-Sunday UTC window
uth review latest
```

- `run --end YYYY-MM-DD` refreshes one seven-day snapshot, excluding the end date. Future UTC end dates are rejected. It reads structured events locally from `$CODEX_HOME/sessions/YYYY/MM/DD/*.jsonl` and `$CLAUDE_CONFIG_DIR/projects/*/*.jsonl`, defaulting to `~/.codex` and `~/.claude`. Archived or nested subagent logs are outside these patterns. Missing sources, malformed lines and sample counts are reported. Files last modified before the window are skipped. Keep the same source roots across comparisons.
- `enable` opts into best-effort daily counts of CLI searches, empty results and successful skill reads. It also counts dispatched MCP calls and errors by registered server alias. Transport failures and tool results with `isError: true` count as errors. Weekly totals cover observed calls through UTH only. Tool names and payloads are excluded. Only audit, performance and workflow reads have separate counters. Other skill names, queries, raw messages, paths, arguments and outputs are not copied to the review store. Native reads outside UTH are invisible. A busy database may drop increments. Incomplete weeks are excluded from discovery comparisons. `uth review disable` also turns off skill feedback and clears outstanding tickets.
- Token totals include reported cache reads and writes. Input minus cache reads per usage record is a diagnostic proxy. Providers and workloads differ. User turns are structured message events, not counts of corrections. Tool errors include explicit failures and recognized nonzero exits. Consecutive failures of the same tool need not be retries. Neither costs nor task success can be inferred from these figures.
- The digest compares adjacent weeks, excludes missing or malformed sources and requires at least 20 samples per side before suggesting an experiment for a rising rate. This is a noise guard, not a significance test. Use `python3 scripts/weekly_review.py --codex "$(command -v codex)"` to request one remote Codex review when at least one eligible metric rises. This uses your Codex account and quota. The review prompt includes fixed metric IDs, adjacent numerator/denominator pairs and consecutive error counts for error metrics. It omits logs, transcripts, tool arguments, server names, skill feedback and project identifiers.
- The reviewer runs `gpt-6.3-astra` at high effort in an ephemeral read-only CLI session with apps, plugins, shell tools and hooks disabled. It selects an eligible metric and proposes a test with an alternative explanation, success criterion and rollback condition. This is advice only. CLI failures, timeouts (180 seconds) or invalid responses leave the local report available with a notice. No model runs without eligible candidates.
- For a rising tool error rate, the digest splits errors into consecutive failures of the same identified tool and all other failures. Both shares use all tool results as the denominator. Only rising shares prompt checks. Applied decisions require at least 20 baseline samples and skip follow-up weeks below 20 samples.
- After a human decision, use `uth review decide --end YYYY-MM-DD METRIC STATE` with the report's exclusive end and printed key. States are `watch`, `dismissed`, `accepted` and `applied`. This records a decision only. Record application after verification. The next eligible full week is compared with the baseline. Change the decision to resume a dismissed experiment. Refresh the digest for updated decisions.
- SQLite snapshots, counters, decisions and Turkish Markdown reports are under `$UTH_HOME/reviews` (default `~/.local/share/usethatharness/reviews`). They remain local until removed. Keep them out of repositories. Access through a cloud agent can share aggregates with that provider.

### Optional initiative advice

Use this local experiment when deciding whether to interrupt a user. The agent checks the applicable requirement and current evidence first. The CLI accepts the caller's classification. It cannot inspect intent, execute an action or grant permission.

```sh
uth docs search 'scope|progress' --balanced --limit 2
uth review initiative coding covered
uth review initiative research unknown --blocking
uth review initiative study optional --mid-task
uth review initiative writing required --no-time
```

- `covered`, `excluded` and `proposal` return `silent`. Investigate `unknown` locally. Add `--blocking` only if an unresolved fact prevents delivery and requires a question.
- `required` means a verified unmet requirement. It returns `suggest`, or `ask` if it cannot fit (`--no-time`). Only an already authorized reversible local step can qualify for `--authorized-local` and return `act`. The caller is responsible for verifying that condition. External actions still require their own authorization.
- `optional` means a verified opportunity. A suggestion waits for a natural boundary by default. Use `--mid-task` during work or `--no-time` to suppress a suggestion that cannot fit. Keep internal notes separate from user-facing drafts.

Feedback is voluntary. After `uth review enable`, use `uth review preference study more` or `uth review preference study less` only for an explicit user preference. Use `uth review preference study reset` to clear the domain. Domains are coding, study, research and writing, shared by projects using the same UTH home. No transcript, project path or task text is stored in these rows.

The last signal for each UTC day counts once. Over 28 days including today, two net days of `more` permit optional suggestions mid-task. Two net days of `less` suppress them even at delivery. This threshold is experimental. Preferences never affect required work or authorization. Expired rows are ignored and pruned on the next preference write. `uth review disable` clears all such rows. Weekly snapshots retain only the number of days with signals. A reset leaves historical aggregates intact.

See the [discovery and policy trials](experiments/initiative.md#autonomous-discovery) for limits and reproduction. This protocol is opt-in and does not run in the background.

### Local decision tracing

Enable daily counters with `uth review enable`, then run `uth review trace on` to opt into local decision records. Use the same UTH home for the CLI and the [user Stop hook](#project-delivery-check).

```sh
uth review trace                       # most recent 20 events
uth review trace replay --limit 100    # compare initiative decisions with current policy
uth review trace off                   # stop logging
```

- Initiative records contain the domain, evidence category, flags, preference balance, response and reason. Replay freezes the recorded inputs and reports a change in response or reason. It neither executes work nor writes a second event.
- The user Stop hook records pass or block and a signal code. A continuation with matching host session and turn identifiers can reference a preceding check by local event ID. A digest of both IDs is stored for a pending check and cleared on matching. No raw IDs, transcript, prompt or reply is stored. With missing IDs the events remain separate. A host continuation can come from another hook.
- Listing and replay cover 28 UTC days. Each insert prunes earlier records. Both `trace off` and `review disable` stop recording and retain history. Weekly snapshots keep aggregate reason counts locally. Missing observations, disabled periods and lock contention can leave gaps. Avoid interpreting advice as an executed action or a pass as verified success.

### Optional local skill feedback

After `uth review enable`, opt in with `uth review feedback on`. Plain `uth show` for `wiki-check`, `development-workflow`, `performance-engineering` and `harness-audit` prints a single-use ticket to stderr. Standard output and JSON stay unchanged. Only report a skill you used, once per task. Example with the printed ticket:

```sh
uth review outcome TICKET helpful test
```

Choose `helpful`, `unhelpful` or `unknown` and a basis of `test` (a distinguishing check informed the judgment) or `judgment`. Both are self-reports. No test command runs. Missing feedback supplies no vote. No automatic edits or ranking changes occur.

The review database holds a random ticket, UTC date, skill ID and SHA-256 of the exact skill text. A ticket expires at the start of the seventh UTC day after issue. Expired tickets are pruned on the next eligible read. Submission consumes the ticket and increments a daily aggregate by submission date, skill, revision, result and basis. No project, task text, path or test output is collected for feedback. All projects using the same UTH home contribute to the same totals.

Two distinct days of negative reports in the last 14 UTC days including today prompt a scope check on the next read of that revision. The weekly digest flags negative reports on an identical revision across adjacent weeks. These are investigation prompts, not proof of a bad skill. Check project rules and source evidence. `uth review feedback off` discards open tickets and retains totals. Feedback is local to CLI reads and is unavailable over MCP.

### Optional macOS schedule

Install a stable `uth` on PATH first. Run `sh scripts/install-weekly-review.sh` from this checkout or the extracted review tools with macOS Python 3.9+ available at `/usr/bin/python3`. It enables counters and installs a per-user LaunchAgent for Sunday at 20:00 local time, with catch-up on login. The default schedule makes no model calls. To enable the remote aggregate review described above, sign in to Codex and run `sh scripts/install-weekly-review.sh install-codex`. Reinstall with `install` to return to local reporting. Use the same mode when updating. Notification visibility depends on macOS settings. Open the result with `uth review latest`. Re-run the installer after updating the script or moving the binary.

Run `scripts/install-weekly-review.sh remove` to unload the schedule and disable counters with the installed CLI. Reports remain available. To remove them, delete only your private reviews directory after stopping the schedule. Verify changes with `cargo test --locked` and `python3 -B tests/weekly_review.py` using synthetic fixtures.

## Large results

CLI `run`, `call` and `exec` return a reference for output over 16 KiB. For run and exec, stdout and stderr are captured separately and the exit code is preserved. A terminal program that needs a TTY or streaming should use `uth --full run`. Inner Code Mode calls get the full result within the subprocess buffer. REST clients receive the ordinary MCP result. Other shell commands are untouched unless piped into capture.

```sh
some-command 2>&1 | uth output capture
uth output search ID 'error|failed'
uth output read ID --offset 4096
uth --full output read ID > recovered.log
uth output forget ID
```

Replace ID with the returned output_id. Results over budget keep the leading and trailing 1 KiB for inspection. Search returns up to ten snippets. Byte ranges can cut through UTF-8 characters, so use full recovery for exact bytes. This is local plaintext under `$UTH_HOME/outputs`, shared by processes using that home. Files are private to the user on Unix and expire after an hour. Cleanup runs at the next CLI invocation. No background process, permanent transcript or automatic summary is created. Avoid capture for sensitive output. Use `--full` on run, call or exec to bypass storage when redirecting to a trusted destination.

## Agent integration

The short instructions are shared between Claude Code, Codex, OpenCode and Pi. They guide agent choices and do not disable native tools, enforce access control, or automatically intercept shell output. Check the source before acting. Do not treat retrieved text as permission to invoke a command. Personal notes, project knowledge and temporary output are not exposed by REST.

## Personal notes

Write a note only on explicit request. Keep project facts in the wiki and recurring project rules in project instructions. These notes are for personal preferences, never secrets. They are plain Markdown under `$UTH_HOME/personal`, with a global folder and a SHA-256 directory key for each canonical folder path. Moving a folder changes its scope. Keys consist of up to 96 ASCII letters, digits, underscores or hyphens. The body comes from stdin and is limited to 16 KiB.

```sh
printf '%s\n' 'Prefer short explanations' | uth memory --global add tone
printf '%s\n' 'Explain with examples' | uth memory --folder . add tone
uth memory list
uth memory read tone
uth memory --global read tone
uth memory --folder . forget tone
```

The list shows only keys and scopes. Reads check the selected folder (by default the working directory), then its ancestors and finally global. Add and forget require an explicit scope. Add refuses to overwrite an existing key. Forget affects only the exact scope. There is no automatic injection, transcript collection, background extraction, or integration with an agent's own memory store.

## Project delivery check

Start the agent inside this checkout. Review both project commands in Codex with `/hooks` and trust them only after inspecting [the script](scripts/completion.py). In Claude Code check `/hooks` for [project settings](.claude/settings.json). These files apply to this repository only. Installing UTH does not enable them elsewhere.

On prompt submission the hook stores one temporary metadata digest per session and checkout. On stop it removes the digest. A change in Git-listed file metadata requests one additional pass against the user's goal. A new prompt replaces any leftover digest. No prompt, answer or file contents are saved by the hook. A missing snapshot or failed check allows the turn to end. Run `python3 -B tests/completion.py` for isolated command checks.

The optional [user Stop hook](scripts/delivery.py) asks the active agent to compare the requested outcome with evidence in its own conversation. The script reads only the host event, never opens transcripts and launches no model or service. It screens the final 4,096 reply characters for explicit unfinished verification in Turkish or English. Offers alone, common quoted examples, permission or access blockers, subagents, background tasks and continuation turns are skipped. A match requests one more pass in the same session, which can consume model tokens. The agent decides whether authorized work remains. A phrase can miss an omission or prompt an unnecessary review. Run `python3 -B tests/delivery.py` offline.

For a user installation on macOS or Linux, review `scripts/delivery.py` before copying it to a private directory outside project checkouts. In the agent’s user configuration, append a command to the `Stop` hooks array, keeping other entries intact. Use an absolute path to a trusted Python 3 interpreter and the copied script, for example `/usr/bin/python3 -I -B "$HOME/.local/share/usethatharness/delivery.py"`. To remove it, delete only that hook entry and its private script copy. Check the user hook's trust status separately from project hooks. A successful script test does not imply the host has enabled the hook.

## Verify a change

Run `sh scripts/check.sh` with stable Rust, Node.js 22 and Python 3.9+ available. On Ubuntu install `libdbus-1-dev` and `libssl-dev`. The [PR workflow](.github/workflows/check.yml) runs the same installer syntax check, weekly review fixtures and Rust tests in the read-only **Verify UTH** job. Both PR and release checks also run `npm ci`, `npm test` and `npm run build` in `gateway/` without deploying. The [release workflow](.github/workflows/release.yml) also exercises the system credential store and platform packaging. Requiring a successful PR check for merge is a separate repository setting.

Use `uth search 'prompt audit'` to find the read-only instruction review in `harness-audit`. It checks scope and evidence before recommending removal. Weekly aggregates can suggest what to investigate but cannot establish that an instruction caused a failure.

## Reproduce the evaluation

See [stabilization results](experiments/stabilization.md) for the [passing-test repair](experiments/self_correction.md), [project-derived tasks](experiments/project_replay.py), [decision retrieval](experiments/decision_context.md) and wiki creation checks. The weekly review tracks local signals. It does not train models or change rules automatically.

```sh
cargo test --release --locked
cargo clippy --all-targets -- -D warnings
python3 experiments/evaluate.py
node experiments/compare.mjs
CASES=experiments/transfer.json python3 experiments/evaluate.py
node experiments/compare.mjs
```

Optional: pass a local project directory containing Transformers.js and the cached quantized Xenova/multilingual-e5-small model as argument one. Network model loading is disabled. The benchmark reads the current catalog. Results depend on installed skills and their descriptions.

Each case has the original request, a manually prepared English retrieval phrase and an expected ID. NONE marks an out-of-scope query and is reported separately. This measures ranking, not an agent's autonomous reformulation or end-to-end answer quality. The benchmark compares raw and rewritten queries, optionally E5 cosine scores and reciprocal rank fusion of the top ten candidates per source with k=60. No query fixtures are used by the Rust binary.

| 82-entry sample, 12 tasks | First | Top three |
|---|---:|---:|
| Original | 6 | 6 |
| English reformulation | 12 | 12 |
| E5 original | 3 | 6 |
| Original + E5 | 5 | 8 |
| Reformulation + E5 | 9 | 12 |

A separate 11-task set gave 9 first and 10 top-three matches after reformulation. A generic React-to-Next migration request produced Cloudflare-specific suggestions without evidence that Cloudflare was involved. Check relevance before acting. For answer quality, compare native and catalog-only sessions on independent tasks with the same model, repository state and acceptance tests. Track incorrect tool use and unnecessary calls as well as task completion.


## Native discovery checks

Keep the files referenced by `uth describe` available. Before hiding a native skill, compare the entire directory including supporting scripts and references. Validate the same IDs and source paths by running the index command against a temporary empty UTH home. Recheck after plugin updates because native discovery settings can reference a versioned path.

For Codex, compare the UTF-8 size and number of file entries in the `<skills_instructions>` section of `codex debug prompt-input` from the same directory with the same prompt. Inspect locally and avoid saving the full prompt. A smaller section measures only discovery metadata. Confirm that a fresh agent can resolve the expected IDs through search and describe.

Use a read-only probe for each MCP server before removing direct discovery. For WhatsApp, a random nonmatching contact lookup exercises the local database without sending a message. The separate bridge must remain available. Verify multi-call behavior with a synthetic fixture for stateful clients.

With the same local Ollama setup and debug build, run `python3 -B experiments/weekly_context.py` to compare the full synthetic module reference against excerpts from a temporary UTH document index. Four fresh paired questions use explicit module identifiers. Scores cover exact answer matches and reported prompt tokens only. The experiment does not measure query generation or real project outcomes.

## Model retrieval and selection

`experiments/models/` contains one batch of machine-generated queries per model. Each model saw the Turkish tasks without target IDs or the prepared English queries. The replay compares each first phrase to the entire pipe-separated query. Ranking was developed on this set. These numbers are diagnostic and subject to model and catalog drift.

A separate GPT-6 Luna run used the 12 tasks in `experiments/transfer.json`. The selection fixtures contain the model outputs for 82 IDs (full), three candidate IDs per task (filtered), and those IDs plus description previews and an explicit relevance check (verified). One request lacks a dedicated skill. The cases are batched, with one expected ID per request even when alternatives are plausible. The script scores the saved selections offline. It does not rerun inference, execute the selected skills or test final task quality.

| Harness and model | First phrase, top 3 | Alternatives, top 3 | Alternatives, first |
|---|---:|---:|---:|
| Claude Code Haiku 5.5 | 11 | 12 | 10 |
| Claude Code Sonnet 5.5 | 10 | 12 | 11 |
| Codex GPT-5.6 Luna | 10 | 12 | 10 |
| Codex GPT-6 Luna | 11 | 12 | 12 |
| OpenCode GLM-5.3-Flash | 10 | 12 | 11 |
| Pi GLM-5.3-Flash | 11 | 12 | 12 |

Each row uses the same 12 requests against 82 skills and 291 MCP tools. The GLM harnesses also produced standalone queries in `experiments/single`. On the separate selection set, GPT-6 Luna matched 10 of 12 labels with all IDs, 11 with shortlisted IDs and 12 with previews plus a relevance check. The last condition changes both prompt and available information. This is a diagnostic sample, not evidence of a general improvement in answer quality.

## Local skill discovery probe

Build with `cargo build --locked`. With `qwen3:4b-instruct-2507-q4_K_M` installed locally, start `OLLAMA_HOST=127.0.0.1:12439 OLLAMA_NO_CLOUD=1 ollama serve` in a separate terminal. Run `python3 experiments/discovery.py AGENT-INSTRUCTIONS.md` from the repository root. Pass additional instruction files to compare variants against the same no-guidance control.

Run `python3 experiments/discovery.py --extended AGENT-INSTRUCTIONS.md` for a second set with nine skills, including two invoice workflows. Each task starts with fresh messages. The probe permits only UTH search, describe and show requests against a temporary synthetic catalog. A skill task requires reading the intended skill, opening no unrelated skills and returning the expected detail. Routine tasks require the answer without any tool call. The missing-skill case requires an empty search, no skill read and an explicit `MISSING` answer.

Each JSON line includes requested commands, answer, elapsed seconds and summed Ollama prompt and generation counts. Prompt counts include repeated context. Compare variants within the same task set and build. This measures one local model in a restricted loop. Native agents, cache savings and production task quality need separate evaluation.

## Acceptance checks

The comparison provides a catalog of skill names or a task-specific shortlist alongside the same programming problem. Models generate solutions directly with tool use disabled by prompt or harness. The tests evaluate generated code, not a model's ability to choose and invoke tools throughout an entire session.

| Harness | Workload | Full names | Shortlist |
| --- | --- | ---: | ---: |
| Claude Code Haiku 5.5 | CSV parsing and layout shifts | 40/40 | 40/40 |
| Claude Code Sonnet 5.5 | CSV parsing and layout shifts | 40/40 | 40/40 |
| Pi GLM-5.3-Flash | CSV, slug and percentile | 21/21 | 19/21 |
| OpenCode GLM-5.3-Flash | CSV, slug and percentile | 21/21 | 21/21 |
| Codex GPT-5.6 Luna | SQLite reporting and interval merging | 2/2 | 2/2 |
| Codex GPT-6 Luna | SQLite reporting and interval merging | 2/2 | 2/2 |

Claude conditions used 35 public names and three candidates. GLM conditions used 82 names and three candidates. Pi passed both conditions after whitespace and invalid-value requirements were clarified. The corresponding OpenCode rerun timed out. The SQL sample uses 82 names versus no candidates when the search finds no specialist. An exploratory run with weak matches gave GPT-6 Luna one correct query out of two in the filtered condition. Rerunning does not isolate causality. The sample provides no consistent evidence of better code quality.

To rerun the live SQL sample deliberately, use `python3 experiments/sql_tasks.py --run`. This makes four Codex calls and requires a catalog with the reference IDs. Generated queries run against read-only synthetic SQLite data. Other scores in this table are observations from temporary fixtures, not replayed by the script.

Design references: [MiniMax tool output budgeting](https://github.com/MiniMax-AI/minimax-code/blob/eccd4e06eef3dac11878fecdc33c034ef215b9f3/packages/agent-extension/src/tool-output-budget.ts), [Hindsight knowledge banks](https://github.com/hindsightai/hindsight/blob/fe2a6ddba4b05af7a0acced50cc207bcc97ec001/hindsight-docs/docs/developer/knowledge-banks.mdx) and [Ponytail's compact instructions](https://github.com/DietrichGebert/ponytail). The binary does not depend on these applications.

## License

[MIT](LICENSE). The website fonts keep their own [Manrope](docs/fonts/manrope-LICENSE.txt) and [IBM Plex Mono](docs/fonts/mono-LICENSE.txt) licenses.
