# cli-e2e / cli-explorer

A monorepo for terminal/TUI end-to-end testing and interactive CLI exploration.

| Package | Description |
|---------|-------------|
| [`cli-e2e`](packages/core) | Core library — real PTY sessions, text/image snapshots, recording |
| [`cli-explorer`](packages/cli) | Installable CLI for coding agents to interactively explore terminal apps |

---

## cli-explorer (Agent CLI)

`cli-explorer` lets coding agents (Claude Code, etc.) drive any terminal or TUI application interactively — analogous to how `@playwright/cli` lets agents drive browsers.

### Install

```bash
npm install -g cli-explorer
```

Or run without installing:

```bash
npx cli-explorer open bash
```

### Install agent skill

```bash
cli-explorer install --skills           # installs to ./.claude/skills/
cli-explorer install --skills --global  # installs to ~/.claude/skills/
```

### Quick start

```bash
cli-explorer open bash
cli-explorer wait "$ "
cli-explorer write "echo hello"
cli-explorer key enter
cli-explorer snapshot
cli-explorer close
```

### Commands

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

---

## cli-e2e (Core Library)

A lightweight library for writing automated terminal/TUI tests in TypeScript.

### Install

```bash
npm install cli-e2e
```

### Usage

```typescript
import { TerminalSession } from 'cli-e2e';

const session = new TerminalSession();
await session.start('node', ['my-cli.js']);
await session.waitForText('Enter your username:');
session.write('admin');
session.pressKey('enter');
await session.waitForRegex(/Welcome, admin!/);
session.close();
```

### API

- **`start(command, args, options)`** — Spawn a CLI process in a PTY
- **`write(text)`** — Send raw text to the terminal
- **`pressKey(key)`** — Simulate a key (`enter`, `tab`, `backspace`, `escape`, ...)
- **`waitForText(text, timeout)`** — Block until the string appears on screen
- **`waitForRegex(regex, timeout)`** — Block until the regex matches the screen
- **`getScreen()`** — Current plain-text terminal contents
- **`getCursorPosition()`** — Returns `{ x, y }` cursor position
- **`waitForExit(timeout)`** — Block until the process exits
- **`assertSnapshot(name, options)`** — Text snapshot regression testing
- **`assertImageSnapshot(name, options)`** — PNG snapshot regression testing

### Documentation

```bash
npm run docs --workspace=packages/core
```

Open `packages/core/docs/index.html` for the full API reference.
