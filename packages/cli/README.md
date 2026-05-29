# cli-explorer

An installable CLI that lets coding agents (Claude Code, etc.) drive any terminal or TUI application interactively — analogous to how `@playwright/cli` lets agents drive browsers.

## Install

```bash
git clone https://github.com/builderpepc/cli-e2e.git
cd cli-e2e
npm install && npm run build
npm link --workspace=packages/cli
```

## Install agent skill

```bash
cli-explorer install --skills           # installs to ./.claude/skills/
cli-explorer install --skills --global  # installs to ~/.claude/skills/
```

## Quick start

```bash
cli-explorer open bash
cli-explorer wait "$ "
cli-explorer write "echo hello"
cli-explorer key enter
cli-explorer snapshot
cli-explorer close
```

## Commands

```
open <cmd> [args]          Launch a program in a PTY session
close [--all]              Close session(s)
write <text>               Type text into the terminal
key <name>                 Press a key (enter, tab, ctrl+c, up, ...)
snapshot [--full]          Print current screen or full scrollback
snapshot save <name>       Save text snapshot baseline
snapshot assert <name>     Assert screen matches saved baseline
snapshot update <name>     Update saved baseline
screenshot [--output path] Capture PNG screenshot
screenshot assert <name>   Pixel-level comparison against saved PNG
screenshot update <name>   Update saved PNG baseline
scroll <up|down|top|bot>   Scroll the viewport
scroll-to-line <n>         Jump to absolute buffer line
wait <text> [--regex]      Block until text appears on screen
resize <cols> <rows>       Resize terminal
cursor                     Print cursor position
list                       List active sessions
kill-all                   Kill all sessions and daemon
record start [--output]    Start GIF/MP4 recording
record stop                Stop and save recording
install --skills           Install agent skill into .claude/skills/
```

## Session flags

```bash
cli-explorer -s myapp open node app.js   # named session
cli-explorer -s myapp snapshot           # target named session
cli-explorer --raw snapshot              # suppress headers, plain output only
```

## How it works

`cli-explorer` runs a background daemon (HTTP server on localhost) that owns all PTY sessions. The CLI auto-starts the daemon on first use and shuts it down 30 seconds after the last session closes. Multiple concurrent sessions are supported via `-s <name>`.
