## Local discovery (uth)

- When extra capabilities are useful, try `uth search 'task keywords|alternative'`. Check `uth describe ID`. Use `uth show ID` for skills, `uth call ID -` with JSON on stdin for MCP tools (including Grod). Skip weak matches. Respect disabled integrations and existing permissions.
- For indexed project docs, use `uth docs search 'phrase|alternative'` from the project and verify the source. Inspect large results with `uth output search ID 'error|failed'`.
- Use `uth memory` only on explicit request for personal preferences. Project facts belong in the wiki.
- For vault references, use `uth vault which NAME` and `uth vault run NAME -- COMMAND` with trusted commands. Keep values out of chat, arguments and logs.
