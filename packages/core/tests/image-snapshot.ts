/**
 * Tests for assertImageSnapshot.
 */
import { TerminalSession } from '../src/TerminalSession';
import { promises as fs } from 'fs';
import path from 'path';

const tsxBin = require.resolve('tsx/cli');
const helloCli = path.join(__dirname, '..', 'examples', 'hello-cli.ts');
const scrollCli = path.join(__dirname, '..', 'examples', 'scroll-cli.ts');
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
  console.log(`\nimage-snapshot: ${ok} passed, ${fail} failed`);
  if (fail > 0) process.exit(1);
}

(async () => {
  console.log('image-snapshot tests');

  await fs.rm(snapshotDir, { recursive: true, force: true });

  await test('assertImageSnapshot creates PNG on first run', async () => {
    const session = new TerminalSession({ cols: 80, rows: 24, snapshotDir });
    try {
      await session.start(process.execPath, [tsxBin, helloCli]);
      await session.waitForText('What is your name?', 5000);
      await session.assertImageSnapshot('hello-prompt');
      const exists = await fs
        .access(path.join(snapshotDir, 'hello-prompt.png'))
        .then(() => true)
        .catch(() => false);
      if (!exists) throw new Error('PNG file was not created');
    } finally {
      session.close();
    }
  });

  await test('assertImageSnapshot passes when image matches stored', async () => {
    const session = new TerminalSession({ cols: 80, rows: 24, snapshotDir });
    try {
      await session.start(process.execPath, [tsxBin, helloCli]);
      await session.waitForText('What is your name?', 5000);
      // File already exists from previous test — second call should pass
      await session.assertImageSnapshot('hello-prompt');
    } finally {
      session.close();
    }
  });

  await test('assertImageSnapshot fails on mismatch', async () => {
    const session = new TerminalSession({ cols: 80, rows: 24, snapshotDir });
    try {
      await session.start(process.execPath, [tsxBin, helloCli]);
      await session.waitForText('What is your name?', 5000);
      // Overwrite stored PNG with a 1x1 solid-black PNG (valid but wrong dimensions)
      const { createCanvas } = require('@napi-rs/canvas');
      const tiny = createCanvas(1, 1);
      const tinyCtx = tiny.getContext('2d');
      tinyCtx.fillStyle = '#000000';
      tinyCtx.fillRect(0, 0, 1, 1);
      await fs.writeFile(path.join(snapshotDir, 'hello-prompt.png'), tiny.toBuffer('image/png'));
      await assertThrows(
        () => session.assertImageSnapshot('hello-prompt'),
        'Image snapshot mismatch'
      );
    } finally {
      session.close();
    }
  });

  await test('assertImageSnapshot with UPDATE_SNAPSHOTS=1 overwrites', async () => {
    const session = new TerminalSession({ cols: 80, rows: 24, snapshotDir });
    try {
      await session.start(process.execPath, [tsxBin, helloCli]);
      await session.waitForText('What is your name?', 5000);
      // Stored snapshot has wrong content from previous test; update should fix it
      process.env['UPDATE_SNAPSHOTS'] = '1';
      await session.assertImageSnapshot('hello-prompt');
      delete process.env['UPDATE_SNAPSHOTS'];
      // Now it should match again
      await session.assertImageSnapshot('hello-prompt');
    } finally {
      session.close();
      delete process.env['UPDATE_SNAPSHOTS'];
    }
  });

  await test('assertImageSnapshot with fullBuffer source', async () => {
    const session = new TerminalSession({ cols: 80, rows: 10, snapshotDir });
    try {
      await session.start(process.execPath, [tsxBin, scrollCli]);
      await session.waitForText('End of scroll output', 5000);
      await session.assertImageSnapshot('scroll-fullbuffer', { source: 'fullBuffer' });
      await session.assertImageSnapshot('scroll-fullbuffer', { source: 'fullBuffer' });
    } finally {
      session.close();
    }
  });

  await test('assertImageSnapshot pixelThreshold allows minor differences', async () => {
    const session = new TerminalSession({ cols: 80, rows: 24, snapshotDir });
    try {
      await session.start(process.execPath, [tsxBin, helloCli]);
      await session.waitForText('What is your name?', 5000);
      // Create baseline
      await session.assertImageSnapshot('hello-threshold');
      // Flip a single pixel in the stored PNG and verify pixelThreshold covers it
      const storedPath = path.join(snapshotDir, 'hello-threshold.png');
      const { PNG } = require('pngjs');
      const stored = PNG.sync.read(await fs.readFile(storedPath));
      // Flip the very first pixel's red channel
      stored.data[0] = stored.data[0] === 0 ? 255 : 0;
      await fs.writeFile(storedPath, PNG.sync.write(stored));
      // Should pass with maxDiffPixels: 5
      await session.assertImageSnapshot('hello-threshold', { maxDiffPixels: 5 });
    } finally {
      session.close();
    }
  });

  await test('assertImageSnapshot sanitizes slashes in name', async () => {
    const session = new TerminalSession({ cols: 80, rows: 24, snapshotDir });
    try {
      await session.start(process.execPath, [tsxBin, helloCli]);
      await session.waitForText('What is your name?', 5000);
      await session.assertImageSnapshot('some/nested/image');
      const exists = await fs
        .access(path.join(snapshotDir, 'some-nested-image.png'))
        .then(() => true)
        .catch(() => false);
      if (!exists) throw new Error('Sanitized PNG file was not found');
    } finally {
      session.close();
    }
  });

  await fs.rm(snapshotDir, { recursive: true, force: true });

  await test('regular and bold text use the matching bundled font', async () => {
    const { createCanvas, loadImage, GlobalFonts } = require('@napi-rs/canvas');
    const fontSize = 40;
    const [w, h] = [Math.round(fontSize * 0.6), Math.ceil(fontSize * 1.4)];
    const session = new TerminalSession({ cols: 10, rows: 2 });
    try {
      await session.start(process.execPath, ['-e', 'console.log("n\\x1b[1mn\\x1b[0m ok");setInterval(()=>{},1000)']);
      await session.waitForText('nn ok');
      const image = await loadImage(await session.renderScreenshot({ fontSize }));
      const shot = createCanvas(image.width, image.height).getContext('2d');
      shot.drawImage(image, 0, 0);

      for (const [col, face] of [[0, 'Regular'], [1, 'Bold']] as const) {
        // Draw the same cell with only this font file, under a name nothing else uses
        const file = path.join(__dirname, '..', 'src', 'fonts', `JetBrainsMono-${face}.ttf`);
        GlobalFonts.registerFromPath(file, `Reference${face}`);
        const ref = createCanvas(w, h).getContext('2d');
        ref.fillStyle = '#1e1e1e';
        ref.fillRect(0, 0, w, h);
        ref.font = `${fontSize}px ReferenceRegular`;
        const ascent = ref.measureText('M').actualBoundingBoxAscent;
        ref.font = `${fontSize}px Reference${face}`;
        ref.fillStyle = '#d4d4d4';
        ref.fillText('n', 0, ascent);
        const actual = Buffer.from(shot.getImageData(col * w, 0, w, h).data);
        if (!actual.equals(Buffer.from(ref.getImageData(0, 0, w, h).data))) {
          throw new Error(`${face} text was not drawn with JetBrainsMono-${face}.ttf`);
        }
      }
    } finally {
      session.close();
    }
  });

  report();
})();
