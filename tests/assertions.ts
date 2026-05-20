/**
 * Tests for assertSnapshot, assertScreenEquals, and strict mode.
 */
import { TerminalSession } from '../src/TerminalSession';
import { promises as fs } from 'fs';
import path from 'path';

const tsNodeBin = path.join(__dirname, '..', 'node_modules', 'ts-node', 'dist', 'bin.js');
const helloCli = path.join(__dirname, '..', 'examples', 'hello-cli.ts');
const multiTextCli = path.join(__dirname, '..', 'examples', 'multi-text-cli.ts');
const snapshotDir = path.join(__dirname, '__snapshots__');

type Result = { name: string; ok: boolean; error?: string };
const results: Result[] = [];

async function test(name: string, fn: () => Promise<void> | void): Promise<void> {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`  ✓ ${name}`);
  } catch (err: any) {
    results.push({ name, ok: false, error: err.message });
    console.error(`  ✗ ${name}`);
    console.error(`    ${err.message.split('\n')[0]}`);
  }
}

async function assertThrows(fn: () => Promise<void> | void, containing: string): Promise<void> {
  try {
    await fn();
    throw new Error(`Expected error containing "${containing}" but no error was thrown`);
  } catch (err: any) {
    if (!err.message.includes(containing)) {
      throw new Error(`Expected error containing "${containing}" but got: ${err.message.split('\n')[0]}`);
    }
  }
}

function report(): void {
  const ok = results.filter((r) => r.ok).length;
  const fail = results.filter((r) => !r.ok).length;
  console.log(`\nassertions: ${ok} passed, ${fail} failed`);
  if (fail > 0) process.exit(1);
}

(async () => {
  console.log('assertion tests');

  // Clean up any leftover snapshots from previous runs
  await fs.rm(snapshotDir, { recursive: true, force: true });

  // --- assertSnapshot ---

  await test('assertSnapshot creates file on first run', async () => {
    const session = new TerminalSession({ cols: 80, rows: 24, snapshotDir });
    try {
      await session.start(process.execPath, [tsNodeBin, helloCli]);
      await session.waitForText('What is your name?', 5000);
      await session.assertSnapshot('hello-prompt');
      const exists = await fs.access(path.join(snapshotDir, 'hello-prompt.txt')).then(() => true).catch(() => false);
      if (!exists) throw new Error('Snapshot file was not created');
    } finally {
      session.close();
    }
  });

  await test('assertSnapshot passes when screen matches stored', async () => {
    const session = new TerminalSession({ cols: 80, rows: 24, snapshotDir });
    try {
      await session.start(process.execPath, [tsNodeBin, helloCli]);
      await session.waitForText('What is your name?', 5000);
      // File already exists from previous test — should match
      await session.assertSnapshot('hello-prompt');
    } finally {
      session.close();
    }
  });

  await test('assertSnapshot throws with diff on mismatch', async () => {
    const session = new TerminalSession({ cols: 80, rows: 24, snapshotDir });
    try {
      await session.start(process.execPath, [tsNodeBin, helloCli]);
      await session.waitForText('What is your name?', 5000);
      // Corrupt the stored snapshot
      await fs.writeFile(path.join(snapshotDir, 'hello-prompt.txt'), 'TOTALLY WRONG CONTENT');
      await assertThrows(() => session.assertSnapshot('hello-prompt'), 'Snapshot mismatch');
    } finally {
      session.close();
    }
  });

  await test('assertSnapshot with UPDATE_SNAPSHOTS=1 overwrites', async () => {
    const session = new TerminalSession({ cols: 80, rows: 24, snapshotDir });
    try {
      await session.start(process.execPath, [tsNodeBin, helloCli]);
      await session.waitForText('What is your name?', 5000);
      // File has wrong content from previous test; update should fix it
      process.env['UPDATE_SNAPSHOTS'] = '1';
      await session.assertSnapshot('hello-prompt');
      delete process.env['UPDATE_SNAPSHOTS'];
      // Now it should match again
      await session.assertSnapshot('hello-prompt');
    } finally {
      session.close();
      delete process.env['UPDATE_SNAPSHOTS'];
    }
  });

  await test('assertSnapshot with fullBuffer source', async () => {
    const session = new TerminalSession({ cols: 80, rows: 24, snapshotDir });
    try {
      await session.start(process.execPath, [tsNodeBin, helloCli]);
      await session.waitForText('What is your name?', 5000);
      await session.assertSnapshot('hello-fullbuffer', { source: 'fullBuffer' });
      await session.assertSnapshot('hello-fullbuffer', { source: 'fullBuffer' });
    } finally {
      session.close();
    }
  });

  await test('assertSnapshot sanitizes slashes in name', async () => {
    const session = new TerminalSession({ cols: 80, rows: 24, snapshotDir });
    try {
      await session.start(process.execPath, [tsNodeBin, helloCli]);
      await session.waitForText('What is your name?', 5000);
      await session.assertSnapshot('some/nested/name');
      const exists = await fs.access(path.join(snapshotDir, 'some-nested-name.txt')).then(() => true).catch(() => false);
      if (!exists) throw new Error('Sanitized snapshot file was not found');
    } finally {
      session.close();
    }
  });

  // --- assertScreenEquals ---

  await test('assertScreenEquals passes when screens match', async () => {
    const session = new TerminalSession({ cols: 80, rows: 24 });
    try {
      await session.start(process.execPath, [tsNodeBin, helloCli]);
      await session.waitForText('What is your name?', 5000);
      const captured = session.getScreen();
      session.assertScreenEquals(captured);
    } finally {
      session.close();
    }
  });

  await test('assertScreenEquals normalizes trailing whitespace', async () => {
    const session = new TerminalSession({ cols: 80, rows: 24 });
    try {
      await session.start(process.execPath, [tsNodeBin, helloCli]);
      await session.waitForText('What is your name?', 5000);
      const captured = session.getScreen();
      // Add trailing spaces to each line — normalization should make it match
      const withTrailing = captured.split('\n').map((l) => l + '   ').join('\n');
      session.assertScreenEquals(withTrailing);
    } finally {
      session.close();
    }
  });

  await test('assertScreenEquals throws with diff on mismatch', async () => {
    const session = new TerminalSession({ cols: 80, rows: 24 });
    try {
      await session.start(process.execPath, [tsNodeBin, helloCli]);
      await session.waitForText('What is your name?', 5000);
      await assertThrows(
        () => session.assertScreenEquals('COMPLETELY WRONG'),
        'Screen state mismatch'
      );
    } finally {
      session.close();
    }
  });

  await test('assertScreenEquals detects screen change after interaction', async () => {
    const session = new TerminalSession({ cols: 80, rows: 24 });
    try {
      await session.start(process.execPath, [tsNodeBin, helloCli]);
      await session.waitForText('What is your name?', 5000);
      const before = session.getScreen();
      session.write('Alice');
      session.pressKey('enter');
      await session.waitForText('Hello, Alice!', 5000);
      // Old screen should no longer match
      await assertThrows(() => session.assertScreenEquals(before), 'Screen state mismatch');
    } finally {
      session.close();
    }
  });

  // --- Strict mode ---

  await test('waitForText strict=true throws when text appears twice', async () => {
    const session = new TerminalSession({ cols: 80, rows: 10 });
    try {
      await session.start(process.execPath, [tsNodeBin, multiTextCli]);
      await session.waitForText('--- end ---', 5000, false); // ensure all output is rendered
      await assertThrows(
        () => session.waitForText('repeated-text', 1000, true),
        'Strict mode: found 2 matches'
      );
    } finally {
      session.close();
    }
  });

  await test('waitForText strict=false passes when text appears twice', async () => {
    const session = new TerminalSession({ cols: 80, rows: 10 });
    try {
      await session.start(process.execPath, [tsNodeBin, multiTextCli]);
      await session.waitForText('repeated-text', 5000, false);
    } finally {
      session.close();
    }
  });

  await test('waitForText strict=true passes when text appears exactly once', async () => {
    const session = new TerminalSession({ cols: 80, rows: 10 });
    try {
      await session.start(process.execPath, [tsNodeBin, multiTextCli]);
      await session.waitForText('unique-text', 5000, true);
    } finally {
      session.close();
    }
  });

  await test('waitForRegex strict=true throws when regex matches twice', async () => {
    const session = new TerminalSession({ cols: 80, rows: 10 });
    try {
      await session.start(process.execPath, [tsNodeBin, multiTextCli]);
      await session.waitForText('--- end ---', 5000, false);
      await assertThrows(
        () => session.waitForRegex(/repeated-text/, 1000, true),
        'Strict mode: found 2 matches'
      );
    } finally {
      session.close();
    }
  });

  await test('waitForRegex strict=false passes when regex matches twice', async () => {
    const session = new TerminalSession({ cols: 80, rows: 10 });
    try {
      await session.start(process.execPath, [tsNodeBin, multiTextCli]);
      await session.waitForRegex(/repeated-text/, 5000, false);
    } finally {
      session.close();
    }
  });

  // Clean up snapshots
  await fs.rm(snapshotDir, { recursive: true, force: true });

  report();
})();
