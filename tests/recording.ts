/**
 * Tests for startRecording / stopRecording.
 */
import { TerminalSession } from '../src/TerminalSession';
import path from 'path';

const tsNodeBin = path.join(__dirname, '..', 'node_modules', 'ts-node', 'dist', 'bin.js');
const helloCli  = path.join(__dirname, '..', 'examples', 'hello-cli.ts');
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
  const ok   = results.filter((r) => r.ok).length;
  const fail = results.filter((r) => !r.ok).length;
  console.log(`\nrecording: ${ok} passed, ${fail} failed`);
  if (fail > 0) process.exit(1);
}

(async () => {
  console.log('recording tests');

  await test('stopRecording returns a GIF Buffer with correct magic bytes', async () => {
    const session = new TerminalSession({ cols: 80, rows: 24 });
    try {
      await session.start(process.execPath, [tsNodeBin, helloCli]);
      await session.waitForText('What is your name?', 5000);
      session.startRecording({ fps: 5 });
      await new Promise((r) => setTimeout(r, 400));
      const gif = await session.stopRecording();
      if (!Buffer.isBuffer(gif) || gif.length === 0) {
        throw new Error('stopRecording did not return a non-empty Buffer');
      }
      const magic = gif.slice(0, 4).toString('ascii');
      if (magic !== 'GIF8') {
        throw new Error(`Expected GIF8 magic bytes, got: ${JSON.stringify(magic)}`);
      }
    } finally {
      session.close();
    }
  });

  await test('GIF has correct canvas dimensions in header', async () => {
    const cols = 80;
    const rows = 24;
    const fontSize   = 14;
    const cellWidth  = Math.round(fontSize * 0.6);  // 8
    const cellHeight = Math.ceil(fontSize * 1.4);   // 20
    const expectedW  = cols * cellWidth;             // 640
    const expectedH  = rows * cellHeight;            // 480

    const session = new TerminalSession({ cols, rows });
    try {
      await session.start(process.execPath, [tsNodeBin, helloCli]);
      await session.waitForText('What is your name?', 5000);
      session.startRecording({ fps: 5 });
      await new Promise((r) => setTimeout(r, 200));
      const gif = await session.stopRecording();

      // GIF header layout: bytes 6-7 = width (uint16 LE), bytes 8-9 = height (uint16 LE)
      const width  = gif.readUInt16LE(6);
      const height = gif.readUInt16LE(8);
      if (width !== expectedW || height !== expectedH) {
        throw new Error(
          `Expected GIF dimensions ${expectedW}×${expectedH}, got ${width}×${height}`
        );
      }
    } finally {
      session.close();
    }
  });

  await test('GIF with more frames produces a larger file', async () => {
    const session = new TerminalSession({ cols: 80, rows: 24 });
    try {
      await session.start(process.execPath, [tsNodeBin, helloCli]);
      await session.waitForText('What is your name?', 5000);

      // Short recording: 1 frame
      session.startRecording({ fps: 1 });
      await new Promise((r) => setTimeout(r, 50));
      const shortGif = await session.stopRecording();

      // Longer recording: many frames + interaction changes the screen
      session.startRecording({ fps: 10 });
      await new Promise((r) => setTimeout(r, 200));
      session.write('Alice');
      await new Promise((r) => setTimeout(r, 200));
      const longGif = await session.stopRecording();

      if (longGif.length <= shortGif.length) {
        throw new Error(
          `Expected longer recording to produce larger GIF: ` +
          `short=${shortGif.length}B long=${longGif.length}B`
        );
      }
    } finally {
      session.close();
    }
  });

  await test('stopRecording throws when not recording', async () => {
    const session = new TerminalSession({ cols: 80, rows: 24 });
    try {
      await session.start(process.execPath, [tsNodeBin, helloCli]);
      await session.waitForText('What is your name?', 5000);
      await assertThrows(async () => { await session.stopRecording(); }, 'No recording in progress');
    } finally {
      session.close();
    }
  });

  await test('startRecording throws when already recording', async () => {
    const session = new TerminalSession({ cols: 80, rows: 24 });
    try {
      await session.start(process.execPath, [tsNodeBin, helloCli]);
      await session.waitForText('What is your name?', 5000);
      session.startRecording({ fps: 5 });
      await assertThrows(() => session.startRecording(), 'Recording already in progress');
      await session.stopRecording(); // clean up
    } finally {
      session.close();
    }
  });

  await test('close() while recording does not throw', async () => {
    const session = new TerminalSession({ cols: 80, rows: 24 });
    await session.start(process.execPath, [tsNodeBin, helloCli]);
    await session.waitForText('What is your name?', 5000);
    session.startRecording({ fps: 5 });
    await new Promise((r) => setTimeout(r, 100));
    session.close(); // should not throw
  });

  report();
})();
