# Terminal rendering probe

**Question.** Can a separate UI reconstruct a project terminal without running the project command again?

**Scope.** This local macOS experiment used tmux 3.6a and [ghostty-web](https://github.com/coder/ghostty-web) 0.4.0 in a disposable directory. The package contains a WebAssembly build of the Ghostty parser. The [native libghostty-vt distribution](https://github.com/ghostty-org/ghostty/blob/main/PACKAGING-LIBGHOSTTY.md) has a separate C API and was not linked or tested. The desktop client depends on ghostty-web. The Rust CLI requires neither library.

## Procedure

1. Load the package's bundled WASM in Node with Ghostty.load and a data URL. Create a terminal with 32 columns and six rows. Send the following JavaScript string, call update and inspect the cells with getLine. Zero-indexed cell (0,0) should contain O with RGB (18,170,70), and (4,2) should contain an exclamation mark.

   ```js
   "pending\r\x1b[2K\x1b[38;2;18;170;70mOK\x1b[0m\x1b[3;5H!"
   ```

2. In a disposable project, open a trusted service with [workspace open](../README.md#project-workspaces) that prints an identifiable marker. Capture the plain screen with workspace read. Use a newly allocated 120 by 24 PTY with TERM=xterm-256color to attach to that same terminal. Keep raw bytes in private temporary storage. Detach with the tmux prefix followed by d.
3. Feed the attached PTY bytes to a fresh 120 by 24 Ghostty terminal. Call update and compare the decoded cells with the expected marker. Free the terminal, close the service and discard the bytes. Screen data can contain private links.

## Observation and limitation

The RGB and cursor assertions passed. The screen reconstructed from an attached comparison terminal contained its full loopback URL, matching the separate plain-text capture. The parser warned about OSC 10 and 11 default-color queries. The desktop test below checks the interactive path separately. A read-only screen capture cannot supply those semantics. Keep the terminal lifetime independent of a particular renderer.

## Desktop smoke test

Run `npm --prefix desktop test` with the matching installed CLI or set `UTH_WORKSPACE_CLI` to the absolute path of a checkout binary. The [test](../desktop/smoke.cjs) launches the desktop entry in a hidden macOS window, drives synthetic key events through Ghostty Web, node-pty and tmux, and checks replies in the terminal buffer. It exercises a local page, navigation history, absence of the shell bridge, resizing, preview destruction, retained task exit code and session lifetime after detach.

For project views, check that `refreshSeconds` loads a collapsed section and that `needs` contributes to the same count as terminal alerts. Run the first action, return after the interval and check that a failed read preserves the rows. A successful read should clear resolved requests without moving the sidebar or taking terminal focus.

The test also drives nested right and down splits, switches tabs, checks independent shell output, zooms and restores a pane, moves and resets the divider, then closes panes and types into the original session. Direct mode checks cancellation before allowing process termination.

For the Rust client, install desktop dependencies, then run these from `desktop/native` with a matching CLI available. Use a default-feature build for installation.

```sh
cargo test --locked --release
cargo build --locked --release --features smoke
node smoke.cjs
```

Both hosts drive the same [synthetic fixture](../desktop/fixture.cjs). Each run sends eight idle keystrokes, a ninth triggering 10,000 lines before the reply and a tenth during 100 batches of 100 lines scheduled 10 ms apart. The reply must arrive before the stream ends. The Rust smoke driver also checks a real local page reports no shell bridge, closes that preview, opens nested splits and verifies zoom and independent output.

Local macOS samples with ghostty-web 0.4.0 and direct PTYs:

| Host | Runs | Idle median | Burst | During stream | Preview open | Preview closed | Three visible panes, preview closed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Rust + WKWebView | 3 | 33 ms | 33–50 ms | 30–46 ms | 306–307 MiB | 283–284 MiB | 287–288 MiB |
| Electron 45.8.2 | 5 | 17 ms | 75–92 ms | 13–24 ms | 544–546 MiB | 460–464 MiB | 478–479 MiB |

Timing includes dispatch, observing the response in the buffer and waiting for an animation frame. The tests use a visible WebKit window and a hidden Electron window with background throttling disabled. Frame cadence affects these numbers. They do not establish physical keyboard latency or Windows performance. A separate tmux smoke run verified that detaching preserves the session.

Memory is approximate. Electron sums application working sets. The Rust test samples RSS for the newly launched host and new WebKit content, GPU and networking processes using ps on macOS. Shared pages may be counted more than once, unrelated new WebKit processes may be included, and external terminal services are excluded. The post-close samples are taken after 300 ms on Electron and 500 ms on WebKit. Recheck representative workloads before changing the default.
