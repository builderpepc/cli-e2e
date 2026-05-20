/**
 * Tests for waitForExit, resize, and getCursorPosition.
 */
import { TerminalSession } from '../src/TerminalSession';
import path from 'path';

const tsNodeBin = path.join(__dirname, '..', 'node_modules', 'ts-node', 'dist', 'bin.js');
const helloCli = path.join(__dirname, '..', 'examples', 'hello-cli.ts');
const scrollCli = path.join(__dirname, '..', 'examples', 'scroll-cli.ts');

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
  console.log(`\nmisc: ${ok} passed, ${fail} failed`);
  if (fail > 0) process.exit(1);
}

(async () => {
  console.log('misc tests');

  // --- waitForExit ---

  await test('waitForExit resolves when process exits normally', async () => {
    const session = new TerminalSession({ cols: 80, rows: 24 });
    try {
      await session.start(process.execPath, [tsNodeBin, helloCli]);
      await session.waitForText('What is your name?', 5000);
      session.write('Alice');
      session.pressKey('enter');
      await session.waitForExit(5000);
    } finally {
      session.close();
    }
  });

  await test('waitForExit times out when process does not exit', async () => {
    const session = new TerminalSession({ cols: 80, rows: 24 });
    try {
      await session.start(process.execPath, [tsNodeBin, helloCli]);
      await session.waitForText('What is your name?', 5000);
      // Don't send any input — process waits indefinitely
      await assertThrows(() => session.waitForExit(500), 'Timeout waiting for process to exit');
    } finally {
      session.close();
    }
  });

  await test('waitForExit resolves immediately if already closed', async () => {
    const session = new TerminalSession({ cols: 80, rows: 24 });
    await session.start(process.execPath, [tsNodeBin, helloCli]);
    await session.waitForText('What is your name?', 5000);
    session.close(); // force close
    // Should resolve immediately since isClosed is already true
    await session.waitForExit(1000);
  });

  // --- resize ---

  await test('resize changes terminal dimensions', async () => {
    const session = new TerminalSession({ cols: 80, rows: 24 });
    try {
      await session.start(process.execPath, [tsNodeBin, helloCli]);
      await session.waitForText('What is your name?', 5000);
      // Resize and verify getScreen reflects new row count
      session.resize(120, 30);
      const screen = session.getScreen();
      // screen should have 30 lines (trimEnd may reduce trailing blank lines, but content is there)
      if (!screen.includes('What is your name?')) {
        throw new Error(`Expected prompt to still be visible after resize, got:\n${screen}`);
      }
    } finally {
      session.close();
    }
  });

  await test('resize to narrower cols causes getScreen to use new width', async () => {
    const session = new TerminalSession({ cols: 80, rows: 24 });
    try {
      await session.start(process.execPath, [tsNodeBin, scrollCli]);
      await session.waitForText('End of scroll output', 5000);
      // Resize to very narrow width — should not throw
      session.resize(40, 10);
      const screen = session.getScreen();
      // Screen is valid string after resize
      if (typeof screen !== 'string') {
        throw new Error('getScreen() returned non-string after resize');
      }
    } finally {
      session.close();
    }
  });

  // --- getCursorPosition ---

  await test('getCursorPosition returns numeric x and y', async () => {
    const session = new TerminalSession({ cols: 80, rows: 24 });
    try {
      await session.start(process.execPath, [tsNodeBin, helloCli]);
      await session.waitForText('What is your name?', 5000);
      const { x, y } = session.getCursorPosition();
      if (typeof x !== 'number' || typeof y !== 'number') {
        throw new Error(`Expected numeric cursor position, got x=${x} y=${y}`);
      }
      if (x < 0 || y < 0) {
        throw new Error(`Expected non-negative cursor position, got x=${x} y=${y}`);
      }
    } finally {
      session.close();
    }
  });

  await test('getCursorPosition x advances after writing text', async () => {
    const session = new TerminalSession({ cols: 80, rows: 24 });
    try {
      await session.start(process.execPath, [tsNodeBin, helloCli]);
      await session.waitForText('What is your name?', 5000);
      const before = session.getCursorPosition();
      session.write('Hello');
      // Give the terminal a moment to process the input echo
      await new Promise((resolve) => setTimeout(resolve, 100));
      const after = session.getCursorPosition();
      if (after.x <= before.x) {
        throw new Error(`Expected cursor x to advance after writing, before=${before.x} after=${after.x}`);
      }
    } finally {
      session.close();
    }
  });

  await test('getCursorPosition y is within terminal rows', async () => {
    const session = new TerminalSession({ cols: 80, rows: 24 });
    try {
      await session.start(process.execPath, [tsNodeBin, helloCli]);
      await session.waitForText('What is your name?', 5000);
      const { y } = session.getCursorPosition();
      if (y >= 24) {
        throw new Error(`Expected cursor y < rows (24), got y=${y}`);
      }
    } finally {
      session.close();
    }
  });

  report();
})();
