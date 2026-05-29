# cli-e2e

A lightweight, cross-platform library for end-to-end testing of interactive CLI and TUI applications. It uses `node-pty` for real terminal emulation and `@xterm/headless` for high-fidelity state parsing (colors, cursor, and complex buffers).

## Install

```bash
npm install cli-e2e
```

## Usage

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

## API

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

## Documentation

```bash
npm run docs --workspace=packages/core
```

Open `packages/core/docs/index.html` for the full API reference.

## cli-explorer

This repo also includes [`cli-explorer`](packages/cli/README.md) — an installable CLI that lets coding agents (Claude Code, etc.) drive any terminal or TUI application interactively, analogous to how `@playwright/cli` lets agents drive browsers. It wraps `cli-e2e` in a daemon-based HTTP server with a full command set: open sessions, send keystrokes, take screenshots, run snapshot regression tests, and record GIFs/video.
