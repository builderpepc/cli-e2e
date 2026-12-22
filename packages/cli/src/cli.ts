#!/usr/bin/env node
import * as path from 'path';
import { Command } from 'commander';
import { daemonCall } from './client.js';
import { runInstall } from './install.js';
import type {
  SnapshotResponse,
  FullBufferResponse,
  ScreenshotResponse,
  CursorResponse,
  ListResponse,
  RecordStopResponse,
  CommandResponse,
  SessionInfo,
  SnapshotAssertResponse,
  ImageAssertResponse,
} from './types.js';

const { version } = require('../package.json') as { version: string };

// If invoked with --daemon flag, boot the daemon and never parse CLI
if (process.argv.includes('--daemon')) {
  import('./daemon.js').catch((err: unknown) => {
    console.error('Failed to start daemon:', err);
    process.exit(1);
  });
} else {
  buildCLI()
    .parseAsync(process.argv)
    .catch((err: unknown) => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exit(1);
    });
}

// The daemon keeps the working directory it was first started in, so every path must be
// made absolute here, relative to where the user ran the command.

function printOutput(session: SessionInfo, content: string, raw: boolean): void {
  if (raw) {
    process.stdout.write(content + '\n');
    return;
  }
  console.log(`### Session: ${session.name}\n`);
  console.log(`### Snapshot\n`);
  console.log(content);
}

function buildCLI(): Command {
  const program = new Command();

  program
    .name('cli-explorer')
    .description('Interactive terminal/TUI explorer for coding agents')
    .version(version)
    .enablePositionalOptions()
    .option('-s, --session <name>', 'Session name', 'default')
    .option('--raw', 'Output only the raw value without headers');

  // ── open ──────────────────────────────────────────────────────────────────
  program
    .command('open <command> [args...]')
    .description('Start a terminal session running the given command')
    .passThroughOptions()
    .option('--cols <n>', 'Terminal width', '80')
    .option('--rows <n>', 'Terminal height', '24')
    .option('--cwd <path>', 'Working directory for the session')
    .option('--snapshot-dir <path>', 'Directory for text/image snapshot files')
    .action(async (command: string, args: string[], opts, cmd) => {
      const { session: name, raw } = cmd.optsWithGlobals() as { session: string; raw: boolean };
      await daemonCall<CommandResponse>('POST', `/sessions/${enc(name)}/open`, {
        command,
        args: args ?? [],
        cols: Number(opts.cols),
        rows: Number(opts.rows),
        cwd: path.resolve(opts.cwd ?? '.'),
        snapshotDir: path.resolve(opts.snapshotDir ?? '__snapshots__'),
      });
      const snap = await daemonCall<SnapshotResponse>('GET', `/sessions/${enc(name)}/snapshot`);
      printOutput(snap.session, snap.screen, raw);
    });

  // ── close ─────────────────────────────────────────────────────────────────
  program
    .command('close')
    .description('Close the current session (or all sessions with --all)')
    .option('--all', 'Close all sessions')
    .action(async (opts, cmd) => {
      const { session: name, raw } = cmd.optsWithGlobals() as { session: string; raw: boolean };
      if (opts.all) {
        await daemonCall('DELETE', '/sessions');
        if (!raw) console.log('All sessions closed.');
      } else {
        await daemonCall('DELETE', `/sessions/${enc(name)}`);
        if (!raw) console.log(`Session '${name}' closed.`);
      }
    });

  // ── write ─────────────────────────────────────────────────────────────────
  program
    .command('write <text>')
    .description('Write text to the terminal (sent directly to the PTY stdin)')
    .action(async (text: string, opts, cmd) => {
      const { session: name, raw } = cmd.optsWithGlobals() as { session: string; raw: boolean };
      await daemonCall<CommandResponse>('POST', `/sessions/${enc(name)}/write`, { text });
      const snap = await daemonCall<SnapshotResponse>('GET', `/sessions/${enc(name)}/snapshot`);
      printOutput(snap.session, snap.screen, raw);
    });

  // ── key ───────────────────────────────────────────────────────────────────
  program
    .command('key <keyname>')
    .description(
      'Press a named key: enter, tab, escape, backspace, up, down, left, right, ctrl+c, ctrl+d, ctrl+z, pageup, pagedown, home, end, delete, f1-f12'
    )
    .action(async (keyname: string, opts, cmd) => {
      const { session: name, raw } = cmd.optsWithGlobals() as { session: string; raw: boolean };
      await daemonCall<CommandResponse>('POST', `/sessions/${enc(name)}/key`, { key: keyname });
      const snap = await daemonCall<SnapshotResponse>('GET', `/sessions/${enc(name)}/snapshot`);
      printOutput(snap.session, snap.screen, raw);
    });

  // ── snapshot ──────────────────────────────────────────────────────────────
  const snapshot = program
    .command('snapshot')
    .description('Get a text snapshot of the current terminal screen')
    .option('--full', 'Return the full scrollback buffer instead of just the viewport')
    .action(async (opts, cmd) => {
      const { session: name, raw } = cmd.optsWithGlobals() as { session: string; raw: boolean };
      const qs = opts.full ? '?full=true' : '';
      const resp = await daemonCall<SnapshotResponse | FullBufferResponse>('GET', `/sessions/${enc(name)}/snapshot${qs}`);
      const content = 'screen' in resp ? resp.screen : resp.buffer;
      printOutput(resp.session, content, raw);
    });

  snapshot
    .command('save <name>')
    .description('Save the current screen as a named .txt snapshot file')
    .option('--full', 'Snapshot the full scrollback buffer instead of the viewport')
    .action(async (snapshotName: string, opts, cmd) => {
      const { session: name, raw } = cmd.parent!.parent!.optsWithGlobals() as { session: string; raw: boolean };
      await daemonCall<CommandResponse>('POST', `/sessions/${enc(name)}/snapshot/save`, {
        name: snapshotName,
        source: opts.full ? 'fullBuffer' : 'screen',
      });
      if (!raw) console.log(`Snapshot '${snapshotName}' saved.`);
    });

  snapshot
    .command('assert <name>')
    .description('Assert that the current screen matches a saved .txt snapshot')
    .option('--full', 'Compare against the full scrollback buffer')
    .action(async (snapshotName: string, opts, cmd) => {
      const { session: name, raw } = cmd.parent!.parent!.optsWithGlobals() as { session: string; raw: boolean };
      const resp = await daemonCall<SnapshotAssertResponse>('POST', `/sessions/${enc(name)}/snapshot/assert`, {
        name: snapshotName,
        source: opts.full ? 'fullBuffer' : 'screen',
      });
      if (resp.passed) {
        if (!raw) console.log(`Snapshot '${snapshotName}' matches.`);
      } else {
        if (!raw) {
          console.error(`Snapshot '${snapshotName}' does not match:\n`);
          if (resp.diff) console.error(resp.diff);
        }
        process.exit(1);
      }
    });

  snapshot
    .command('update <name>')
    .description('Update a saved .txt snapshot to the current screen')
    .option('--full', 'Update from the full scrollback buffer')
    .action(async (snapshotName: string, opts, cmd) => {
      const { session: name, raw } = cmd.parent!.parent!.optsWithGlobals() as { session: string; raw: boolean };
      await daemonCall<CommandResponse>('POST', `/sessions/${enc(name)}/snapshot/assert`, {
        name: snapshotName,
        source: opts.full ? 'fullBuffer' : 'screen',
        update: true,
      });
      if (!raw) console.log(`Snapshot '${snapshotName}' updated.`);
    });

  // ── screenshot ────────────────────────────────────────────────────────────
  const screenshot = program
    .command('screenshot')
    .description('Capture a PNG screenshot of the current terminal screen')
    .option('--output <path>', 'Save PNG to this file path')
    .action(async (opts, cmd) => {
      const { session: name, raw } = cmd.optsWithGlobals() as { session: string; raw: boolean };
      const qs = opts.output ? `?output=${encodeURIComponent(path.resolve(opts.output))}` : '';
      const resp = await daemonCall<ScreenshotResponse>('GET', `/sessions/${enc(name)}/screenshot${qs}`);
      if (raw) {
        console.log(resp.savedTo ?? resp.data);
      } else if (resp.savedTo) {
        console.log(`Screenshot saved to: ${resp.savedTo}`);
      } else {
        console.log(JSON.stringify({ data: resp.data, mimeType: 'image/png' }));
      }
    });

  screenshot
    .command('assert <name>')
    .description('Assert that the current screen matches a saved .png snapshot')
    .option('--pixel-threshold <n>', 'Allowed fraction of differing pixels (0.0–1.0)', parseFloat)
    .option('--max-diff-pixels <n>', 'Allowed absolute number of differing pixels', parseInt)
    .action(async (snapshotName: string, opts, cmd) => {
      const { session: name, raw } = cmd.parent!.parent!.optsWithGlobals() as { session: string; raw: boolean };
      const resp = await daemonCall<ImageAssertResponse>('POST', `/sessions/${enc(name)}/screenshot/assert`, {
        name: snapshotName,
        pixelThreshold: opts.pixelThreshold,
        maxDiffPixels: opts.maxDiffPixels,
      });
      if (resp.passed) {
        if (!raw) console.log(`Image snapshot '${snapshotName}' matches.`);
      } else {
        if (!raw) {
          console.error(`Image snapshot '${snapshotName}' does not match.`);
          if (resp.diffPixels !== undefined) console.error(`  ${resp.diffPixels} pixels differ.`);
          if (resp.diffPath) console.error(`  Diff image: ${resp.diffPath}`);
        }
        process.exit(1);
      }
    });

  screenshot
    .command('update <name>')
    .description('Update a saved .png snapshot to the current screen')
    .action(async (snapshotName: string, opts, cmd) => {
      const { session: name, raw } = cmd.parent!.parent!.optsWithGlobals() as { session: string; raw: boolean };
      await daemonCall<ImageAssertResponse>('POST', `/sessions/${enc(name)}/screenshot/assert`, {
        name: snapshotName,
        update: true,
      });
      if (!raw) console.log(`Image snapshot '${snapshotName}' updated.`);
    });

  // ── scroll ────────────────────────────────────────────────────────────────
  program
    .command('scroll <direction>')
    .description('Scroll the viewport: up | down | top | bottom')
    .option('--lines <n>', 'Number of lines for up/down scroll', parseInt)
    .action(async (direction: string, opts, cmd) => {
      const { session: name, raw } = cmd.optsWithGlobals() as { session: string; raw: boolean };
      await daemonCall<CommandResponse>('POST', `/sessions/${enc(name)}/scroll`, {
        direction,
        lines: opts.lines,
      });
      const snap = await daemonCall<SnapshotResponse>('GET', `/sessions/${enc(name)}/snapshot`);
      printOutput(snap.session, snap.screen, raw);
    });

  // ── scroll-to-line ────────────────────────────────────────────────────────
  program
    .command('scroll-to-line <n>')
    .description('Jump to a specific buffer line number (0-indexed)')
    .action(async (n: string, opts, cmd) => {
      const { session: name, raw } = cmd.optsWithGlobals() as { session: string; raw: boolean };
      await daemonCall<CommandResponse>('POST', `/sessions/${enc(name)}/scroll-to-line`, { line: Number(n) });
      const snap = await daemonCall<SnapshotResponse>('GET', `/sessions/${enc(name)}/snapshot`);
      printOutput(snap.session, snap.screen, raw);
    });

  // ── wait ──────────────────────────────────────────────────────────────────
  program
    .command('wait <text>')
    .description('Block until text (or --regex pattern) appears on screen')
    .option('--regex', 'Treat <text> as a regular expression')
    .option('--timeout <ms>', 'Timeout in milliseconds', '5000')
    .action(async (text: string, opts, cmd) => {
      const { session: name, raw } = cmd.optsWithGlobals() as { session: string; raw: boolean };
      await daemonCall<CommandResponse>('POST', `/sessions/${enc(name)}/wait`, {
        text,
        regex: !!opts.regex,
        timeoutMs: Number(opts.timeout),
      });
      const snap = await daemonCall<SnapshotResponse>('GET', `/sessions/${enc(name)}/snapshot`);
      printOutput(snap.session, snap.screen, raw);
    });

  // ── resize ────────────────────────────────────────────────────────────────
  program
    .command('resize <cols> <rows>')
    .description('Resize the terminal to the given dimensions')
    .action(async (cols: string, rows: string, opts, cmd) => {
      const { session: name, raw } = cmd.optsWithGlobals() as { session: string; raw: boolean };
      await daemonCall<CommandResponse>('POST', `/sessions/${enc(name)}/resize`, {
        cols: Number(cols),
        rows: Number(rows),
      });
      const snap = await daemonCall<SnapshotResponse>('GET', `/sessions/${enc(name)}/snapshot`);
      printOutput(snap.session, snap.screen, raw);
    });

  // ── cursor ────────────────────────────────────────────────────────────────
  program
    .command('cursor')
    .description('Get the current cursor position')
    .action(async (opts, cmd) => {
      const { session: name, raw } = cmd.optsWithGlobals() as { session: string; raw: boolean };
      const resp = await daemonCall<CursorResponse>('GET', `/sessions/${enc(name)}/cursor`);
      if (raw) {
        console.log(JSON.stringify({ x: resp.x, y: resp.y }));
      } else {
        console.log(`### Session: ${name}\n`);
        console.log(`Cursor position: x=${resp.x}, y=${resp.y}`);
      }
    });

  // ── list ──────────────────────────────────────────────────────────────────
  program
    .command('list')
    .description('List all active sessions')
    .action(async (opts, cmd) => {
      const { raw } = cmd.optsWithGlobals() as { raw: boolean };
      const resp = await daemonCall<ListResponse>('GET', '/sessions');
      if (raw) {
        console.log(JSON.stringify(resp.sessions));
        return;
      }
      if (resp.sessions.length === 0) {
        console.log('No active sessions.');
        return;
      }
      console.log('Active sessions:\n');
      for (const s of resp.sessions) {
        const status = s.isAlive ? 'alive' : 'exited';
        console.log(`  ${s.name.padEnd(16)} ${s.command} ${s.args.join(' ')}  (${s.cols}x${s.rows})  [${status}]`);
      }
    });

  // ── kill-all ──────────────────────────────────────────────────────────────
  program
    .command('kill-all')
    .description('Forcefully shut down all sessions and the daemon')
    .action(async (opts, cmd) => {
      const { raw } = cmd.optsWithGlobals() as { raw: boolean };
      try { await daemonCall('DELETE', '/sessions'); } catch { /* ignore */ }
      try { await daemonCall('POST', '/shutdown'); } catch { /* ignore */ }
      if (!raw) console.log('Daemon stopped.');
    });

  // ── record ────────────────────────────────────────────────────────────────
  const record = program
    .command('record')
    .description('Recording controls');

  record
    .command('start')
    .description('Start recording the terminal session')
    .option('--output <path>', 'Output file path (.gif, .mp4, .webm)')
    .action(async (opts, cmd) => {
      const { session: name, raw } = cmd.parent!.parent!.optsWithGlobals() as { session: string; raw: boolean };
      await daemonCall<CommandResponse>('POST', `/sessions/${enc(name)}/record/start`, {
        outputPath: opts.output && path.resolve(opts.output),
      });
      if (!raw) console.log(`Recording started for session '${name}'.`);
    });

  record
    .command('stop')
    .description('Stop recording and save')
    .action(async (opts, cmd) => {
      const { session: name, raw } = cmd.parent!.parent!.optsWithGlobals() as { session: string; raw: boolean };
      const resp = await daemonCall<RecordStopResponse>('POST', `/sessions/${enc(name)}/record/stop`);
      if (raw) {
        console.log(resp.savedTo ?? resp.data ?? '');
      } else if (resp.savedTo) {
        console.log(`Recording saved to: ${resp.savedTo}`);
      } else {
        console.log(JSON.stringify({ data: resp.data, mimeType: 'image/gif' }));
      }
    });

  // ── install ───────────────────────────────────────────────────────────────
  program
    .command('install')
    .description('Install the cli-explorer agent skill')
    .option('--skills', 'Install the SKILL.md for use by coding agents')
    .option('--global', 'Install to the global Claude skills directory (~/.claude/skills) instead of ./.claude/skills')
    .option('--dir <path>', 'Install to an explicit directory')
    .action((opts) => {
      if (opts.skills) {
        runInstall({ global: opts.global, dir: opts.dir });
      } else {
        console.log('Use --skills to install agent skills.');
        console.log('  cli-explorer install --skills              # installs to ./.claude/skills/cli-explorer/');
        console.log('  cli-explorer install --skills --global     # installs to global Claude skills dir');
        console.log('  cli-explorer install --skills --dir <path> # installs to a specific directory');
      }
    });

  return program;
}

function enc(name: string): string {
  return encodeURIComponent(name);
}
