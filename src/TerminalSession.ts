import { Terminal } from '@xterm/headless';
import * as pty from 'node-pty';
import { platform } from 'os';

export interface TerminalSessionOptions {
  cols?: number;
  rows?: number;
  cwd?: string;
  env?: Record<string, string>;
}

export class TerminalSession {
  private terminal: Terminal;
  private ptyProcess: pty.IPty | null = null;
  private isClosed = false;

  constructor(options: TerminalSessionOptions = {}) {
    this.terminal = new Terminal({
      cols: options.cols || 80,
      rows: options.rows || 24,
      allowProposedApi: true,
    });
  }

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

  public write(data: string): void {
    if (this.ptyProcess) {
      this.ptyProcess.write(data);
    }
  }

  /**
   * Simulates a key press.
   * @param key Common key name or ANSI sequence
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

  public resize(cols: number, rows: number): void {
    if (this.ptyProcess) {
      this.ptyProcess.resize(cols, rows);
    }
    this.terminal.resize(cols, rows);
  }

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

  public getCursorPosition(): { x: number; y: number } {
    return {
      x: this.terminal.buffer.active.cursorX,
      y: this.terminal.buffer.active.cursorY,
    };
  }

  /**
   * Waits for a condition to be met by the terminal screen state.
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

  public async waitForText(text: string, timeoutMs: number = 5000): Promise<void> {
    return this.waitFor((screen) => screen.includes(text), {
      timeoutMs,
      errorMessage: `Timeout waiting for text: "${text}"`,
    });
  }

  public async waitForRegex(regex: RegExp, timeoutMs: number = 5000): Promise<void> {
    return this.waitFor((screen) => regex.test(screen), {
      timeoutMs,
      errorMessage: `Timeout waiting for regex: ${regex}`,
    });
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

  public close(): void {
    if (this.isClosed) return;
    this.isClosed = true;
    if (this.ptyProcess) {
      this.ptyProcess.kill();
    }
    this.terminal.dispose();
  }
}
