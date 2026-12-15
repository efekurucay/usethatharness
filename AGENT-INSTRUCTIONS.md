## Local discovery (uth)

- For a local skill or missing integration, search by product name or task domain: `uth search 'keyword|synonym'`. Keep named tools. Translate concepts to short English terms. Skip routine tasks and weak matches.
- Read the selected skill with `uth show ID`. Use `uth describe ID` for full metadata and MCP schemas. Call MCP tools (including Grod) via `uth call ID -` with JSON on stdin. Respect disabled integrations and existing permissions.
- For indexed project docs, use `uth docs search 'phrase|alternative'` from the project and verify the source. Inspect large results with `uth output search ID 'error|failed'`.
- Use `uth memory` only on explicit request for personal preferences. Project facts belong in the wiki.
- For vault references, use `uth vault which NAME` and `uth vault run NAME -- COMMAND` with trusted commands. Keep values out of chat, arguments and logs.
