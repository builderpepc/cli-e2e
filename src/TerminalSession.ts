import { Terminal } from '@xterm/headless';
import * as pty from 'node-pty';
import { platform } from 'os';

/**
 * Options for configuring a terminal session.
 */
export interface TerminalSessionOptions {
  /** The number of columns in the terminal. Defaults to 80. */
  cols?: number;
  /** The number of rows in the terminal. Defaults to 24. */
  rows?: number;
  /** The working directory for the process. Defaults to current directory. */
  cwd?: string;
  /** Environment variables for the process. Defaults to current environment. */
  env?: Record<string, string>;
}

/**
 * Orchestrates a cross-platform pseudo-terminal (PTY) and a headless terminal emulator.
 * This class provides a high-level API for simulating user interactions and
 * asserting on the terminal state.
 * 
 * @example
 * ```ts
 * const session = new TerminalSession();
 * await session.start('node', ['app.js']);
 * await session.waitForText('Welcome');
 * session.write('user-input');
 * session.pressKey('enter');
 * ```
 */
export class TerminalSession {
  private terminal: Terminal;
  private ptyProcess: pty.IPty | null = null;
  private isClosed = false;

  /**
   * Initializes a new TerminalSession with optional settings.
   * @param options Configuration for columns, rows, etc.
   */
  constructor(options: TerminalSessionOptions = {}) {
    this.terminal = new Terminal({
      cols: options.cols || 80,
      rows: options.rows || 24,
      allowProposedApi: true,
    });
  }

  /**
   * Spawns the command in a cross-platform pseudo-terminal.
   * Pipes output from the process into the headless terminal emulator.
   * 
   * @param command The executable to run (e.g., 'bash', 'node', 'powershell.exe').
   * @param args Command line arguments.
   * @param options Override session options for this specific process.
   */
  public async start(command: string, args: string[] = [], options: TerminalSessionOptions = {}): Promise<void> {
    const shell = platform() === 'win32' ? 'powershell.exe' : 'bash';
    const finalCommand = command || shell;

    this.ptyProcess = pty.spawn(finalCommand, args, {
      name: 'xterm-color',
      cols: options.cols || 80,
      rows: options.rows || 24,
      cwd: options.cwd || process.cwd(),
      env: options.env || (process.env as Record<string, string>),
    });

    this.ptyProcess.onData((data) => {
      if (!this.isClosed) {
        this.terminal.write(data);
      }
    });

    this.ptyProcess.onExit(() => {
      this.close();
    });
  }

  /**
   * Writes raw string data to the PTY's standard input.
   * Useful for text input or custom control sequences.
   */
  public write(data: string): void {
    if (this.ptyProcess) {
      this.ptyProcess.write(data);
    }
  }

  /**
   * Simulates a key press (e.g., 'enter', 'tab').
   * Supports common names and raw ANSI sequences.
   * 
   * @param key The key name or ANSI sequence to send.
   */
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

  /**
   * Resizes both the PTY and the headless emulator buffer.
   */
  public resize(cols: number, rows: number): void {
    if (this.ptyProcess) {
      this.ptyProcess.resize(cols, rows);
    }
    this.terminal.resize(cols, rows);
  }

  /**
   * Captures a plain-text snapshot of the current terminal buffer.
   * ANSI sequences are stripped to provide clean readable text.
   */
  public getScreen(): string {
    const buffer = this.terminal.buffer.active;
    let screenText = '';
    for (let i = 0; i < buffer.length; i++) {
      const line = buffer.getLine(i);
      if (line) {
        screenText += line.translateToString() + '\n';
      }
    }
    return screenText.trimEnd();
  }

  /**
   * Retrieves the current (x, y) coordinates of the cursor in the terminal.
   */
  public getCursorPosition(): { x: number; y: number } {
    return {
      x: this.terminal.buffer.active.cursorX,
      y: this.terminal.buffer.active.cursorY,
    };
  }

  /**
   * Generic waiter that polls the terminal screen until a condition is met.
   * Throws an informative error if the timeout is reached.
   * 
   * @param predicate A function that evaluates the current screen state.
   * @param options Timeout and error message configuration.
   */
  public async waitFor(
    predicate: (screen: string) => boolean,
    options: { timeoutMs?: number; errorMessage?: string } = {}
  ): Promise<void> {
    const { timeoutMs = 5000, errorMessage = 'Timeout waiting for condition' } = options;
    const startTime = Date.now();
    while (Date.now() - startTime < timeoutMs) {
      if (predicate(this.getScreen())) {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(`${errorMessage} (Screen output:\n${this.getScreen()})`);
  }

  /**
   * Waits for specific text to appear anywhere on the terminal screen.
   */
  public async waitForText(text: string, timeoutMs: number = 5000): Promise<void> {
    return this.waitFor((screen) => screen.includes(text), {
      timeoutMs,
      errorMessage: `Timeout waiting for text: "${text}"`,
    });
  }

  /**
   * Waits for a regular expression to match the terminal screen content.
   */
  public async waitForRegex(regex: RegExp, timeoutMs: number = 5000): Promise<void> {
    return this.waitFor((screen) => regex.test(screen), {
      timeoutMs,
      errorMessage: `Timeout waiting for regex: ${regex}`,
    });
  }

  /**
   * Waits for the spawned process to exit.
   */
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

  /**
   * Kills the PTY process and disposes of the terminal emulator resources.
   */
  public close(): void {
    if (this.isClosed) return;
    this.isClosed = true;
    if (this.ptyProcess) {
      this.ptyProcess.kill();
    }
    this.terminal.dispose();
  }
}
