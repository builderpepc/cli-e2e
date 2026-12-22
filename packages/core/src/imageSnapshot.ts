import { Terminal, IBufferCell } from '@xterm/headless';
import path from 'path';

// --- Optional dependency loaders ---

let _canvas: any = null;
function loadCanvas() {
  if (_canvas) return _canvas;
  try {
    return (_canvas = require('@napi-rs/canvas'));
  } catch {
    throw new Error(
      'assertImageSnapshot() requires @napi-rs/canvas.\n' +
      'Install: npm install @napi-rs/canvas pixelmatch pngjs'
    );
  }
}

let _pngjs: any = null;
function loadPngjs() {
  if (_pngjs) return _pngjs;
  try {
    return (_pngjs = require('pngjs'));
  } catch {
    throw new Error(
      'assertImageSnapshot() requires pngjs.\n' +
      'Install: npm install @napi-rs/canvas pixelmatch pngjs'
    );
  }
}

let _pixelmatch: any = null;
function loadPixelmatch(): (img1: Uint8Array, img2: Uint8Array, output: Uint8Array | null, width: number, height: number, options?: object) => number {
  if (_pixelmatch) return _pixelmatch;
  try {
    const mod = require('pixelmatch');
    return (_pixelmatch = mod.default ?? mod);
  } catch {
    throw new Error(
      'assertImageSnapshot() requires pixelmatch.\n' +
      'Install: npm install @napi-rs/canvas pixelmatch pngjs'
    );
  }
}

// --- Font registration ---

// Each face gets its own family. Sharing one family and selecting with the "bold" keyword makes
// @napi-rs/canvas >= 1.2 use the last registered face for everything, and synthesize extra bold.
const REGULAR_FONT = 'JetBrainsMono';
const BOLD_FONT = 'JetBrainsMonoBold';

let fontsRegistered = false;

function ensureFontsRegistered(GlobalFonts: any): void {
  if (fontsRegistered) return;
  const fontsDir = path.join(__dirname, 'fonts');
  for (const [family, file] of [
    [REGULAR_FONT, 'JetBrainsMono-Regular.ttf'],
    [BOLD_FONT, 'JetBrainsMono-Bold.ttf'],
  ]) {
    const fontPath = path.join(fontsDir, file);
    // Failing silently would fall back to a system font and make snapshots machine-dependent
    if (!GlobalFonts.registerFromPath(fontPath, family)) {
      throw new Error(`Failed to load bundled font: ${fontPath}`);
    }
  }
  fontsRegistered = true;
}

// --- Theme ---

export interface TerminalTheme {
  foreground: string;
  background: string;
  ansi: string[];
}

const DEFAULT_THEME: Required<TerminalTheme> = {
  foreground: '#d4d4d4',
  background: '#1e1e1e',
  ansi: [
    '#000000', '#cd3131', '#0dbc79', '#e5e510',
    '#2472c8', '#bc3fbc', '#11a8cd', '#e5e5e5',
    '#666666', '#f14c4c', '#23d18b', '#f5f543',
    '#3b8eea', '#d670d6', '#29b8db', '#ffffff',
  ],
};

function mergeTheme(partial?: Partial<TerminalTheme>): Required<TerminalTheme> {
  if (!partial) return DEFAULT_THEME;
  return {
    foreground: partial.foreground ?? DEFAULT_THEME.foreground,
    background: partial.background ?? DEFAULT_THEME.background,
    ansi: partial.ansi ?? DEFAULT_THEME.ansi,
  };
}

// --- Color resolution ---

type RGB = { r: number; g: number; b: number };

function hexToRgb(hex: string): RGB {
  const n = parseInt(hex.replace('#', ''), 16);
  return { r: (n >> 16) & 0xff, g: (n >> 8) & 0xff, b: n & 0xff };
}

function paletteIndexToRgb(index: number, theme: Required<TerminalTheme>): RGB {
  if (index < 16) return hexToRgb(theme.ansi[index] ?? '#ffffff');
  if (index < 232) {
    const i = index - 16;
    const toV = (v: number) => (v === 0 ? 0 : 55 + v * 40);
    return { r: toV(Math.floor(i / 36)), g: toV(Math.floor(i / 6) % 6), b: toV(i % 6) };
  }
  const v = 8 + (index - 232) * 10;
  return { r: v, g: v, b: v };
}

function resolveColor(cell: IBufferCell, fg: boolean, theme: Required<TerminalTheme>): RGB {
  const isRGB = fg ? cell.isFgRGB()     : cell.isBgRGB();
  const isPal = fg ? cell.isFgPalette() : cell.isBgPalette();
  const raw   = fg ? cell.getFgColor()  : cell.getBgColor();
  if (isRGB) return { r: (raw >> 16) & 0xff, g: (raw >> 8) & 0xff, b: raw & 0xff };
  if (isPal) return paletteIndexToRgb(raw, theme);
  return hexToRgb(fg ? theme.foreground : theme.background);
}

// --- Rendering ---

export interface ImageSnapshotOptions {
  source?: 'screen' | 'fullBuffer';
  updateSnapshots?: boolean;
  pixelThreshold?: number;
  maxDiffPixels?: number;
  theme?: Partial<TerminalTheme>;
  fontSize?: number;
  showCursor?: boolean;
  /** Stop rendering at the last row that contains any non-space character. Default: false */
  trimEmptyRows?: boolean;
}

export function renderToCanvas(terminal: Terminal, options: ImageSnapshotOptions = {}): any {
  const { createCanvas, GlobalFonts } = loadCanvas();
  ensureFontsRegistered(GlobalFonts);

  const fontSize   = options.fontSize ?? 14;
  const cellHeight = Math.ceil(fontSize * 1.4);
  const cellWidth  = Math.round(fontSize * 0.6);
  const theme      = mergeTheme(options.theme);
  const buffer     = terminal.buffer.active;
  const startY     = options.source === 'fullBuffer' ? 0 : buffer.viewportY;
  let   endY       = options.source === 'fullBuffer' ? buffer.length : startY + terminal.rows;
  const cols       = terminal.cols;

  if (options.trimEmptyRows) {
    const reusedTrim = buffer.getNullCell();
    let lastContentRow = startY;
    for (let r = endY - 1; r >= startY; r--) {
      const line = buffer.getLine(r);
      if (!line) continue;
      let hasContent = false;
      for (let c = 0; c < cols; c++) {
        const cell = line.getCell(c, reusedTrim);
        if (cell && cell.getChars().trim() !== '') { hasContent = true; break; }
      }
      if (hasContent) { lastContentRow = r; break; }
    }
    endY = lastContentRow + 1;
  }

  const rows = endY - startY;

  const canvas = createCanvas(cols * cellWidth, rows * cellHeight);
  const ctx    = canvas.getContext('2d');

  // Measure actual font ascent for correct text baseline
  ctx.font = `${fontSize}px ${REGULAR_FONT}`;
  const measured = ctx.measureText('M');
  const ascent   = (measured.actualBoundingBoxAscent as number) ?? Math.round(fontSize * 1.0);

  const cursorX    = buffer.cursorX;
  const cursorY    = buffer.cursorY;
  const showCursor = options.showCursor ?? true;
  const reusedCell = buffer.getNullCell();

  for (let row = 0; row < rows; row++) {
    const line = buffer.getLine(startY + row);
    for (let col = 0; col < cols; col++) {
      const cell = line?.getCell(col, reusedCell);
      if (!cell || cell.getWidth() === 0) continue;

      const isCursor  = showCursor &&
                        options.source !== 'fullBuffer' &&
                        col === cursorX &&
                        row === cursorY;
      const isInverse = cell.isInverse() !== 0 || isCursor;
      let fg = resolveColor(cell, true,  theme);
      let bg = resolveColor(cell, false, theme);
      if (isInverse) { const tmp = fg; fg = bg; bg = tmp; }

      const cw = cellWidth * (cell.getWidth() === 2 ? 2 : 1);
      const cx = col * cellWidth;
      const cy = row * cellHeight;

      ctx.fillStyle = `rgb(${bg.r},${bg.g},${bg.b})`;
      ctx.fillRect(cx, cy, cw, cellHeight);

      const chars = cell.getChars();
      if (chars && chars !== ' ') {
        const bold = cell.isBold() !== 0;
        ctx.font      = `${fontSize}px ${bold ? BOLD_FONT : REGULAR_FONT}`;
        ctx.fillStyle = `rgb(${fg.r},${fg.g},${fg.b})`;
        ctx.fillText(chars, cx, cy + ascent);
      }
      if (cell.isUnderline() !== 0) {
        ctx.fillStyle = `rgb(${fg.r},${fg.g},${fg.b})`;
        ctx.fillRect(cx, cy + cellHeight - 2, cw, 1);
      }
    }
  }

  return canvas;
}

export async function renderToImage(terminal: Terminal, options: ImageSnapshotOptions = {}): Promise<Buffer> {
  return renderToCanvas(terminal, options).toBuffer('image/png') as Buffer;
}

// --- PNG comparison ---

export function comparePngs(stored: Buffer, received: Buffer): {
  diffCount: number;
  totalPixels: number;
  diffBuffer: Buffer;
} {
  const { PNG } = loadPngjs();
  const pixelmatch = loadPixelmatch();
  const s = PNG.sync.read(stored) as { width: number; height: number; data: Buffer };
  const r = PNG.sync.read(received) as { width: number; height: number; data: Buffer };

  if (s.width !== r.width || s.height !== r.height) {
    return {
      diffCount: s.width * s.height,
      totalPixels: s.width * s.height,
      diffBuffer: stored,
    };
  }

  const diff = new PNG({ width: s.width, height: s.height });
  const diffCount = pixelmatch(s.data, r.data, diff.data, s.width, s.height, { threshold: 0.1 });
  return {
    diffCount,
    totalPixels: s.width * s.height,
    diffBuffer: PNG.sync.write(diff) as Buffer,
  };
}
