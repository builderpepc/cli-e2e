/**
 * Tests for scroll controls and full-buffer access.
 * Uses scroll-cli.ts which outputs 100 numbered lines into a 10-row terminal,
 * ensuring the normal scrollback buffer is populated.
 */
import { TerminalSession } from '../src/TerminalSession';
import path from 'path';

const tsNodeBin = path.join(__dirname, '..', 'node_modules', 'ts-node', 'dist', 'bin.js');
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

function report(): void {
  const ok = results.filter((r) => r.ok).length;
  const fail = results.filter((r) => !r.ok).length;
  console.log(`\nscroll: ${ok} passed, ${fail} failed`);
  if (fail > 0) process.exit(1);
}

async function withSession(fn: (session: TerminalSession) => Promise<void>): Promise<void> {
  const session = new TerminalSession({ cols: 80, rows: 10 });
  try {
    await session.start(process.execPath, [tsNodeBin, scrollCli]);
    await session.waitForText('End of scroll output', 10000);
    await fn(session);
  } finally {
    session.close();
  }
}

(async () => {
  console.log('scroll tests');

  await test('scrollToTop shows first lines', () =>
    withSession(async (session) => {
      session.scrollToTop();
      const screen = session.getScreen();
      if (!screen.includes('Line 001')) throw new Error(`Expected "Line 001" after scrollToTop, got:\n${screen}`);
    })
  );

  await test('scrollToBottom shows last lines', () =>
    withSession(async (session) => {
      session.scrollToBottom();
      const screen = session.getScreen();
      if (!screen.includes('End of scroll output')) {
        throw new Error(`Expected end marker after scrollToBottom, got:\n${screen}`);
      }
    })
  );

  await test('scrollLines moves viewport up', () =>
    withSession(async (session) => {
      // Start at bottom (Line 091–100 + End visible), scroll up 20 lines
      session.scrollToBottom();
      session.scrollLines(-20);
      const screen = session.getScreen();
      // Viewport should now be around line 80–90
      if (!screen.includes('Line 08') && !screen.includes('Line 07')) {
        throw new Error(`Expected lines ~70–90 after scrollLines(-20), got:\n${screen}`);
      }
    })
  );

  await test('scrollToLine positions viewport at given line', () =>
    withSession(async (session) => {
      // Buffer line 49 (0-indexed) = "Line 050 of 100"
      session.scrollToLine(49);
      const screen = session.getScreen();
      if (!screen.includes('Line 050')) {
        throw new Error(`Expected "Line 050" after scrollToLine(49), got:\n${screen}`);
      }
    })
  );

  await test('scrollUntilText finds content in scrollback', () =>
    withSession(async (session) => {
      await session.scrollUntilText('Line 025', { timeoutMs: 5000 });
      const screen = session.getScreen();
      if (!screen.includes('Line 025')) {
        throw new Error(`Expected "Line 025" in viewport after scrollUntilText, got:\n${screen}`);
      }
    })
  );

  await test('scrollUntilRegex finds content in scrollback', () =>
    withSession(async (session) => {
      await session.scrollUntilRegex(/Line 04\d/, { timeoutMs: 5000 });
      const screen = session.getScreen();
      if (!/Line 04\d/.test(screen)) {
        throw new Error(`Expected "Line 04x" in viewport after scrollUntilRegex, got:\n${screen}`);
      }
    })
  );

  await test('scrollUntil with direction down finds content from top', () =>
    withSession(async (session) => {
      await session.scrollUntil((s) => s.includes('Line 010'), {
        direction: 'down',
        timeoutMs: 5000,
      });
      const screen = session.getScreen();
      if (!screen.includes('Line 010')) {
        throw new Error(`Expected "Line 010" in viewport after scrollUntil(down), got:\n${screen}`);
      }
    })
  );

  await test('getFullBuffer contains all lines regardless of scroll position', () =>
    withSession(async (session) => {
      session.scrollToBottom();
      const full = session.getFullBuffer();
      if (!full.includes('Line 001')) throw new Error('getFullBuffer missing Line 001');
      if (!full.includes('Line 050')) throw new Error('getFullBuffer missing Line 050');
      if (!full.includes('Line 100')) throw new Error('getFullBuffer missing Line 100');
      if (!full.includes('End of scroll output')) throw new Error('getFullBuffer missing end marker');
    })
  );

  await test('getScreen returns only viewport, not full buffer', () =>
    withSession(async (session) => {
      session.scrollToBottom();
      const screen = session.getScreen();
      // At the bottom, Line 001 should NOT be visible
      if (screen.includes('Line 001')) {
        throw new Error('getScreen at bottom unexpectedly contains Line 001 (should be scrolled off)');
      }
    })
  );

  report();
})();
