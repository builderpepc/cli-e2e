# cli-e2e

A lightweight, cross-platform library for end-to-end testing of interactive CLI and TUI applications. It uses `node-pty` for real terminal emulation and `@xterm/headless` for high-fidelity state parsing (colors, cursor, and complex buffers).

> [!WARNING]
> **This project is experimental and not yet ready for production use!**

## Install

```bash
npm install cli-e2e@github:builderpepc/cli-e2e
```

Requires Node.js 22.12 or later. Keep the `cli-e2e@` prefix: it sets the name you import. On Linux, `node-pty` is compiled during install, so you also need Python and a C++ compiler.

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

## Features

| Feature | Description |
|---------|-------------|
| True terminal emulation | Handles ANSI escape codes and complex TUI states via `@xterm/headless` |
| Cross-platform | Consistent behavior on Windows (ConPTY), macOS, and Linux |
| Language agnostic | Test CLIs written in any language — Node, Python, Go, Rust, etc. |
| Smart waiting | Wait for text, regex patterns, or process exit |
| Text snapshots | Save and assert terminal screen state for regression testing |
| Image snapshots | Pixel-level PNG screenshot comparison |
| Recording | Capture GIF and MP4 demos of terminal sessions |

## API Reference

Full API documentation is available at **https://builderpepc.github.io/cli-e2e/**.

## cli-explorer

This repo also includes [`cli-explorer`](packages/cli/README.md) — an installable CLI that lets coding agents (Claude Code, etc.) drive any terminal or TUI application interactively, analogous to how `@playwright/cli` lets agents drive browsers. It wraps `cli-e2e` in a daemon-based HTTP server with a full command set: open sessions, send keystrokes, take screenshots, run snapshot regression tests, and record GIFs/video.
