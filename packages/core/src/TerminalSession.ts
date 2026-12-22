import { Terminal } from '@xterm/headless';
import * as pty from 'node-pty';
import { platform } from 'os';
import { promises as fs, writeFileSync, mkdirSync, accessSync, statSync, constants } from 'fs';
import path from 'path';

function resolveOutputFormat(
  explicit: 'gif' | 'mp4' | 'webm' | undefined,
  filePath: string | undefined
): 'gif' | 'mp4' | 'webm' {
  if (explicit) return explicit;
  const ext = filePath ? path.extname(filePath).toLowerCase() : '';
  if (ext === '.mp4') return 'mp4';
  if (ext === '.webm') return 'webm';
  return 'gif';
}

/**
 * On Unix the PTY forks before exec, so a bad command or cwd would otherwise look like a
 * session that started and exited. Check up front and throw instead. (On Windows node-pty
 * already throws.)
 */
function assertSpawnable(command: string, cwd: string, env: Record<string, string>): void {
  if (platform() === 'win32') return;

  if (!statSync(cwd, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error(`Working directory not found: ${cwd}`);
  }

  const hasSlash = command.includes('/');
  if (!hasSlash && env.PATH === undefined) return; // execvp falls back to a system default path
  const dirs = hasSlash ? [''] : env.PATH.split(path.delimiter);
  const found = dirs.some((dir) => {
    const candidate = path.resolve(cwd, dir, command);
    try {
      accessSync(candidate, constants.X_OK);
      return statSync(candidate).isFile();
    } catch {
      return false;
    }
  });
  if (!found) throw new Error(`Command not found or not executable: ${command}`);
}

export interface TerminalSessionOptions {
  cols?: number;
  rows?: number;
  cwd?: string;
  env?: Record<string, string>;
  scrollback?: number;
  snapshotDir?: string;
  /** Configure automatic GIF recording. Recording starts when start() is called and is
   *  finalized when close() is called. If path is provided the file is written automatically. */
  recording?: import('./gifRecording').RecordingOptions & { path?: string };
}

export interface ScrollUntilOptions {
  direction?: 'up' | 'down';
  timeoutMs?: number;
  errorMessage?: string;
  strict?: boolean;
}

export interface SnapshotOptions {
  source?: 'screen' | 'fullBuffer';
  updateSnapshots?: boolean;
}

export { renderToImage } from './imageSnapshot';
export type { TerminalTheme, ImageSnapshotOptions } from './imageSnapshot';

export type { RecordingOptions } from './gifRecording';

/** Thrown by assertImageSnapshot() when the rendered screen differs from the stored PNG. */
export class ImageSnapshotMismatchError extends Error {
  public readonly name = 'ImageSnapshotMismatchError';

  constructor(
    message: string,
    public readonly diffPixels: number,
    public readonly totalPixels: number,
    public readonly diffPath: string
  ) {
    super(message);
  }
}

export class TerminalSession {
  protected terminal: Terminal;
  private ptyProcess: pty.IPty | null = null;
  private isClosed = false;
  private snapshotDir: string;
  private readonly options: TerminalSessionOptions;
  private _recording: import('./gifRecording').ActiveRecording | null = null;
  private _recordingInterval: NodeJS.Timeout | null = null;
  private _recordingConfig: (import('./gifRecording').RecordingOptions & { path?: string }) | null = null;
  private _completedRecording: Buffer | null = null;

  constructor(options: TerminalSessionOptions = {}) {
    this.options = options;
    this.terminal = new Terminal({
      cols: options.cols ?? 80,
      rows: options.rows ?? 24,
      scrollback: options.scrollback ?? 5000,
      allowProposedApi: true,
    });
    this.snapshotDir = options.snapshotDir ?? path.join(process.cwd(), '__snapshots__');
    if (options.recording) {
      this._recordingConfig = options.recording;
    }
  }

  /**
   * Spawns the command in a PTY. cols, rows, cwd and env default to the values given to the
   * constructor; pass them here to override.
   */
  public async start(
    command: string,
    args: string[] = [],
    options: Pick<TerminalSessionOptions, 'cols' | 'rows' | 'cwd' | 'env'> = {}
  ): Promise<void> {
    const shell = platform() === 'win32' ? 'powershell.exe' : 'bash';
    const finalCommand = command || shell;

    const cols = options.cols ?? this.terminal.cols;
    const rows = options.rows ?? this.terminal.rows;
    const cwd = path.resolve(options.cwd || this.options.cwd || process.cwd());
    const env = options.env || this.options.env || (process.env as Record<string, string>);

    assertSpawnable(finalCommand, cwd, env);

    // Keep the emulator and the PTY the same size
    if (cols !== this.terminal.cols || rows !== this.terminal.rows) {
      this.terminal.resize(cols, rows);
    }

    this.ptyProcess = pty.spawn(finalCommand, args, { name: 'xterm-color', cols, rows, cwd, env });

    this.ptyProcess.onData((data) => {
      if (!this.isClosed) {
        this.terminal.write(data);
      }
    });

    this.ptyProcess.onExit(() => {
      this.close();
    });

    if (this._recordingConfig) {
      this.startRecording(this._recordingConfig);
    }
  }

  public write(data: string): void {
    if (this.ptyProcess) {
      this.ptyProcess.write(data);
    }
  }

  public pressKey(key: 'enter' | 'tab' | 'backspace' | 'escape' | string): void {
    const keyMap: Record<string, string> = {
      enter: '\r',
      tab: '\t',
      backspace: '\x7f',
      escape: '\x1b',
    };
    const sequence = keyMap[key.toLowerCase()] || key;
    this.write(sequence);
  }

  public resize(cols: number, rows: number): void {
    if (this.ptyProcess) {
      this.ptyProcess.resize(cols, rows);
    }
    this.terminal.resize(cols, rows);
  }

  /**
   * Returns a plain-text snapshot of the currently visible viewport.
   * After scrolling, this reflects the scrolled position.
   */
  public getScreen(): string {
    const buffer = this.terminal.buffer.active;
    const start = buffer.viewportY;
    const end = start + this.terminal.rows;
    let screenText = '';
    for (let i = start; i < end; i++) {
      const line = buffer.getLine(i);
      screenText += (line ? line.translateToString() : '') + '\n';
    }
    return screenText.trimEnd();
  }

  /**
   * Returns the entire buffer including scrollback, regardless of scroll position.
   */
  public getFullBuffer(): string {
    const buffer = this.terminal.buffer.active;
    let text = '';
    for (let i = 0; i < buffer.length; i++) {
      const line = buffer.getLine(i);
      text += (line ? line.translateToString() : '') + '\n';
    }
    return text.trimEnd();
  }

  public getCursorPosition(): { x: number; y: number } {
    return {
      x: this.terminal.buffer.active.cursorX,
      y: this.terminal.buffer.active.cursorY,
    };
  }

  // --- Scroll controls ---

  public scrollToTop(): void {
    this.terminal.scrollToTop();
  }

  public scrollToBottom(): void {
    this.terminal.scrollToBottom();
  }

  /** Positive amount scrolls down, negative scrolls up. */
  public scrollLines(amount: number): void {
    this.terminal.scrollLines(amount);
  }

  public scrollToLine(line: number): void {
    this.terminal.scrollToLine(line);
  }

  // --- Internal helpers ---

  private normalizeTerminalText(text: string): string {
    return text
      .split('\n')
      .map((line) => line.trimEnd())
      .join('\n')
      .trimEnd();
  }

  private sanitizeName(name: string): string {
    return name.replace(/[/\\:*?"<>|]/g, '-');
  }

  private lineDiff(stored: string, received: string): string {
    const storedLines = stored.split('\n');
    const receivedLines = received.split('\n');
    const maxLen = Math.max(storedLines.length, receivedLines.length);
    const hunks: string[] = [];

    let i = 0;
    while (i < maxLen) {
      if (storedLines[i] === receivedLines[i]) {
        i++;
        continue;
      }
      // Collect a run of differing lines
      const hunkStart = i;
      const removed: string[] = [];
      const added: string[] = [];
      while (i < maxLen && storedLines[i] !== receivedLines[i]) {
        if (i < storedLines.length) removed.push(`- ${storedLines[i]}`);
        if (i < receivedLines.length) added.push(`+ ${receivedLines[i]}`);
        i++;
      }
      hunks.push(`@@ line ${hunkStart + 1} @@\n${[...removed, ...added].join('\n')}`);
    }

    if (hunks.length === 0) return '';
    return `  --- stored\n  +++ received\n${hunks.map((h) => h.split('\n').map((l) => '  ' + l).join('\n')).join('\n')}`;
  }

  private countTextMatches(screen: string, text: string): number {
    return screen.split(text).length - 1;
  }

  private countRegexMatches(screen: string, regex: RegExp): number {
    const globalRegex = new RegExp(regex.source, regex.flags.includes('g') ? regex.flags : regex.flags + 'g');
    return (screen.match(globalRegex) ?? []).length;
  }

  private assertStrictText(screen: string, text: string): void {
    const count = this.countTextMatches(screen, text);
    if (count > 1) {
      throw new Error(
        `Strict mode: found ${count} matches for "${text}", expected exactly 1.\n(Screen output:\n${screen})`
      );
    }
  }

  private assertStrictRegex(screen: string, regex: RegExp): void {
    const count = this.countRegexMatches(screen, regex);
    if (count > 1) {
      throw new Error(
        `Strict mode: found ${count} matches for ${regex}, expected exactly 1.\n(Screen output:\n${screen})`
      );
    }
  }

  // --- Snapshot assertions ---

  /**
   * Asserts the current screen matches a stored snapshot file.
   * Creates the snapshot on first run. Set UPDATE_SNAPSHOTS=1 to regenerate.
   */
  public async assertSnapshot(name: string, options?: SnapshotOptions): Promise<void> {
    const snapshotPath = path.join(this.snapshotDir, this.sanitizeName(name) + '.txt');
    const raw = options?.source === 'fullBuffer' ? this.getFullBuffer() : this.getScreen();
    const normalized = this.normalizeTerminalText(raw);
    const updateMode = options?.updateSnapshots || process.env['UPDATE_SNAPSHOTS'] === '1';

    let stored: string;
    try {
      stored = await fs.readFile(snapshotPath, 'utf8');
    } catch (err: any) {
      if (err.code !== 'ENOENT') throw err;
      await fs.mkdir(path.dirname(snapshotPath), { recursive: true });
      await fs.writeFile(snapshotPath, normalized, 'utf8');
      console.log(`[snapshot] created: ${snapshotPath}`);
      return;
    }

    if (updateMode) {
      await fs.writeFile(snapshotPath, normalized, 'utf8');
      console.log(`[snapshot] updated: ${snapshotPath}`);
      return;
    }

    const storedNormalized = this.normalizeTerminalText(stored);
    if (storedNormalized === normalized) return;

    const diff = this.lineDiff(storedNormalized, normalized);
    throw new Error(
      `Snapshot mismatch for "${name}":\n${diff}\n\nRun with UPDATE_SNAPSHOTS=1 to update.`
    );
  }

  /**
   * Asserts the current screen matches an expected string directly.
   * Both sides are normalized before comparison.
   */
  public assertScreenEquals(expected: string, options?: { source?: 'screen' | 'fullBuffer' }): void {
    const raw = options?.source === 'fullBuffer' ? this.getFullBuffer() : this.getScreen();
    const normalized = this.normalizeTerminalText(raw);
    const normalizedExpected = this.normalizeTerminalText(expected);

    if (normalized === normalizedExpected) return;

    const diff = this.lineDiff(normalizedExpected, normalized);
    throw new Error(`Screen state mismatch:\n${diff}`);
  }

  /**
   * Renders the current terminal screen as a PNG and compares it to a stored
   * image snapshot. Creates the snapshot on first run. Set UPDATE_SNAPSHOTS=1
   * to regenerate.
   */
  public async assertImageSnapshot(name: string, options?: import('./imageSnapshot').ImageSnapshotOptions): Promise<void> {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { renderToImage, comparePngs } = require('./imageSnapshot') as typeof import('./imageSnapshot');
    const safeName     = this.sanitizeName(name);
    const storedPath   = path.join(this.snapshotDir, safeName + '.png');
    const receivedPath = path.join(this.snapshotDir, safeName + '.received.png');
    const diffPath     = path.join(this.snapshotDir, safeName + '.diff.png');
    const updateMode   = options?.updateSnapshots || process.env['UPDATE_SNAPSHOTS'] === '1';
    const rendered     = await renderToImage(this.terminal, options);

    let stored: Buffer | null = null;
    try { stored = await fs.readFile(storedPath); }
    catch (err: any) { if (err.code !== 'ENOENT') throw err; }

    if (!stored || updateMode) {
      await fs.mkdir(path.dirname(storedPath), { recursive: true });
      await fs.writeFile(storedPath, rendered);
      console.log(`[image-snapshot] ${stored ? 'updated' : 'created'}: ${storedPath}`);
      return;
    }

    const { diffCount, totalPixels, diffBuffer } = comparePngs(stored, rendered);
    const fraction = diffCount / totalPixels;
    const passes   = diffCount <= (options?.maxDiffPixels ?? 0) ||
                     fraction   <= (options?.pixelThreshold ?? 0);
    if (!passes) {
      await fs.writeFile(receivedPath, rendered);
      await fs.writeFile(diffPath, diffBuffer);
      throw new ImageSnapshotMismatchError(
        `Image snapshot mismatch for "${name}": ${diffCount}/${totalPixels} pixels differ ` +
        `(${(fraction * 100).toFixed(2)}%)\n` +
        `  stored:   ${storedPath}\n  received: ${receivedPath}\n  diff:     ${diffPath}\n` +
        `Run with UPDATE_SNAPSHOTS=1 to update.`,
        diffCount,
        totalPixels,
        diffPath
      );
    }
  }

  // --- Wait assertions ---

  public async waitFor(
    predicate: (screen: string) => boolean,
    options: { timeoutMs?: number; errorMessage?: string; strict?: boolean } = {}
  ): Promise<void> {
    const { timeoutMs = 5000, errorMessage = 'Timeout waiting for condition' } = options;
    const startTime = Date.now();
    while (Date.now() - startTime < timeoutMs) {
      const screen = this.getScreen();
      if (predicate(screen)) {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(`${errorMessage} (Screen output:\n${this.getScreen()})`);
  }

  public async waitForText(text: string, timeoutMs: number = 5000, strict: boolean = true): Promise<void> {
    return this.waitFor(
      (screen) => {
        if (!screen.includes(text)) return false;
        if (strict) this.assertStrictText(screen, text);
        return true;
      },
      { timeoutMs, errorMessage: `Timeout waiting for text: "${text}"` }
    );
  }

  public async waitForRegex(regex: RegExp, timeoutMs: number = 5000, strict: boolean = true): Promise<void> {
    return this.waitFor(
      (screen) => {
        if (!regex.test(screen)) return false;
        if (strict) this.assertStrictRegex(screen, regex);
        return true;
      },
      { timeoutMs, errorMessage: `Timeout waiting for regex: ${regex}` }
    );
  }

  public async waitForExit(timeoutMs: number = 5000): Promise<void> {
    const startTime = Date.now();
    while (Date.now() - startTime < timeoutMs) {
      if (this.isClosed) {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error('Timeout waiting for process to exit');
  }

  // --- Scroll-until assertions ---

  public async scrollUntil(
    predicate: (screen: string) => boolean,
    options: ScrollUntilOptions = {}
  ): Promise<void> {
    const {
      direction = 'up',
      timeoutMs = 5000,
      errorMessage = 'scrollUntil: predicate never matched',
    } = options;

    const step = direction === 'up' ? -1 : 1;
    const startTime = Date.now();

    // Wait for initial content before scanning
    while (this.getScreen().trim() === '' && Date.now() - startTime < timeoutMs) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }

    while (Date.now() - startTime < timeoutMs) {
      // Reset to start position for each scan pass
      if (direction === 'up') {
        this.terminal.scrollToBottom();
      } else {
        this.terminal.scrollToTop();
      }

      // Scan through the entire buffer in one pass
      while (true) {
        const screen = this.getScreen();
        if (predicate(screen)) return;

        const buffer = this.terminal.buffer.active;
        const atBoundary = direction === 'up' ? buffer.viewportY === 0 : buffer.viewportY >= buffer.baseY;
        if (atBoundary) break; // Exhausted this pass; wait and retry

        this.terminal.scrollLines(step);
        await new Promise((resolve) => setTimeout(resolve, 0));
      }

      // Content not found in this pass — wait before retrying (content may still be rendering)
      await new Promise((resolve) => setTimeout(resolve, 100));
    }

    throw new Error(`${errorMessage}\n(timed out after ${timeoutMs}ms)\n(Screen output:\n${this.getScreen()})`);
  }

  public async waitForBufferText(text: string, timeoutMs = 5000): Promise<void> {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (this.getFullBuffer().includes(text)) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`waitForBufferText: "${text}" not found in buffer after ${timeoutMs}ms`);
  }

  public async scrollUntilText(text: string, options?: ScrollUntilOptions): Promise<void> {
    const strict = options?.strict ?? true;
    return this.scrollUntil(
      (screen) => {
        if (!screen.includes(text)) return false;
        if (strict) this.assertStrictText(screen, text);
        return true;
      },
      { errorMessage: `scrollUntilText: "${text}" not found in buffer`, ...options }
    );
  }

  public async scrollUntilRegex(regex: RegExp, options?: ScrollUntilOptions): Promise<void> {
    const strict = options?.strict ?? true;
    return this.scrollUntil(
      (screen) => {
        if (!regex.test(screen)) return false;
        if (strict) this.assertStrictRegex(screen, regex);
        return true;
      },
      { errorMessage: `scrollUntilRegex: ${regex} not found in buffer`, ...options }
    );
  }

  // --- Recording ---

  public startRecording(options?: import('./gifRecording').RecordingOptions & { path?: string }): void {
    if (this._recording) throw new Error('Recording already in progress');
    const fps = options?.fps ?? 10;
    const format = resolveOutputFormat(options?.outputFormat, options?.path);
    if (format === 'mp4' || format === 'webm') {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { createVideoRecording } = require('./videoRecording') as typeof import('./videoRecording');
      this._recording = createVideoRecording(this.terminal, { ...options, outputFormat: format });
    } else {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { createRecording } = require('./gifRecording') as typeof import('./gifRecording');
      this._recording = createRecording(this.terminal, options);
    }
    this._recordingInterval = setInterval(() => {
      if (!this.isClosed) this._recording!.captureFrame();
    }, Math.round(1000 / fps));
  }

  public async stopRecording(): Promise<Buffer> {
    if (!this._recording) throw new Error('No recording in progress');
    clearInterval(this._recordingInterval!);
    this._recordingInterval = null;
    const gif = this._recording.finish();
    this._recording = null;
    return gif;
  }

  /** Returns the completed GIF buffer. Only available after close() when recording was configured. */
  public getRecording(): Buffer | null {
    return this._completedRecording;
  }

  public get isAlive(): boolean {
    return !this.isClosed;
  }

  public async renderScreenshot(options?: import('./imageSnapshot').ImageSnapshotOptions): Promise<Buffer> {
    const { renderToImage } = require('./imageSnapshot') as typeof import('./imageSnapshot');
    return renderToImage(this.terminal, options);
  }

  public close(): void {
    if (this.isClosed) return;
    this.isClosed = true;
    if (this._recordingInterval) {
      clearInterval(this._recordingInterval);
      this._recordingInterval = null;
    }
    if (this._recording) {
      this._completedRecording = this._recording.finish();
      this._recording = null;
      if (this._recordingConfig?.path) {
        mkdirSync(path.dirname(this._recordingConfig.path), { recursive: true });
        writeFileSync(this._recordingConfig.path, this._completedRecording);
      }
    }
    if (this.ptyProcess) {
      this.ptyProcess.kill();
    }
    this.terminal.dispose();
  }
}
