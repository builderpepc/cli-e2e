/**
 * Tests that constructor/start options reach the PTY, and that bad commands fail loudly.
 */
import { TerminalSession } from '../src/TerminalSession';
import { realpathSync } from 'fs';
import { tmpdir } from 'os';
import assert from 'assert/strict';

const results: boolean[] = [];

async function test(name: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
    results.push(true);
    console.log(`  ✓ ${name}`);
  } catch (err: any) {
    results.push(false);
    console.error(`  ✗ ${name}\n    ${err.message}`);
  }
}

const dir = realpathSync(tmpdir());
// Report what the child process itself sees, then stay alive so the screen can be read
const probe =
  'console.log(`size=${process.stdout.columns}x${process.stdout.rows}`);' +
  'console.log(`cwd=${process.cwd()}`);console.log(`var=${process.env.PROBE}`);' +
  'console.log("done");setInterval(()=>{},1000)';

async function runProbe(
  ctor: ConstructorParameters<typeof TerminalSession>[0],
  start?: Parameters<TerminalSession['start']>[2]
): Promise<string> {
  const session = new TerminalSession(ctor);
  try {
    await session.start(process.execPath, ['-e', probe], start);
    await session.waitForText('done');
    return session.getScreen();
  } finally {
    session.close();
  }
}

(async () => {
  console.log('spawn-options tests');
  const env = { ...process.env, PROBE: 'yes' } as Record<string, string>;

  await test('constructor options reach the child process', async () => {
    const screen = await runProbe({ cols: 132, rows: 40, cwd: dir, env });
    assert.match(screen, /size=132x40/);
    assert.ok(screen.includes(`cwd=${dir}`), screen);
    assert.match(screen, /var=yes/);
  });

  await test('start() options override the constructor', async () => {
    const screen = await runProbe({ cols: 132, rows: 40 }, { cols: 100, rows: 30, cwd: dir, env });
    assert.match(screen, /size=100x30/);
    assert.ok(screen.includes(`cwd=${dir}`), screen);
    assert.equal(screen.split('\n')[0].length, 100, 'emulator should match the PTY width');
  });

  await test('start() rejects when the command does not exist', async () => {
    await assert.rejects(new TerminalSession().start('definitely-not-a-command'));
  });

  if (process.platform !== 'win32') {
    await test('start() rejects when cwd does not exist', async () => {
      await assert.rejects(
        new TerminalSession({ cwd: '/definitely/not/a/dir' }).start(process.execPath),
        /Working directory not found/
      );
    });
  }

  const failed = results.filter((ok) => !ok).length;
  console.log(`\nspawn-options: ${results.length - failed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
})();
