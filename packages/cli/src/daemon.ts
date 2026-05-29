import * as http from 'http';
import * as os from 'os';
import * as fs from 'fs';
import * as path from 'path';
import { TerminalSession } from 'cli-e2e';
import type {
  DaemonInfo,
  SessionInfo,
  OpenRequest,
  WriteRequest,
  KeyRequest,
  ScrollRequest,
  ScrollToLineRequest,
  WaitRequest,
  ResizeRequest,
  RecordStartRequest,
  SnapshotSaveRequest,
  SnapshotAssertRequest,
  ImageAssertRequest,
  CommandResponse,
  SnapshotResponse,
  FullBufferResponse,
  ScreenshotResponse,
  CursorResponse,
  ListResponse,
  RecordStopResponse,
  SnapshotAssertResponse,
  ImageAssertResponse,
  ErrorResponse,
} from './types.js';

const DAEMON_DIR = path.join(os.tmpdir(), 'cli-explorer');
const DAEMON_FILE = path.join(DAEMON_DIR, 'daemon.json');
const GRACE_PERIOD_MS = 30_000;

const KEY_MAP: Record<string, string> = {
  enter: '\r',
  tab: '\t',
  backspace: '\x7f',
  escape: '\x1b',
  up: '\x1b[A',
  down: '\x1b[B',
  right: '\x1b[C',
  left: '\x1b[D',
  'ctrl+c': '\x03',
  'ctrl+d': '\x04',
  'ctrl+z': '\x1a',
  'ctrl+a': '\x01',
  'ctrl+b': '\x02',
  'ctrl+e': '\x05',
  'ctrl+f': '\x06',
  'ctrl+k': '\x0b',
  'ctrl+l': '\x0c',
  'ctrl+n': '\x0e',
  'ctrl+p': '\x10',
  'ctrl+r': '\x12',
  'ctrl+u': '\x15',
  'ctrl+w': '\x17',
  pageup: '\x1b[5~',
  pagedown: '\x1b[6~',
  home: '\x1b[H',
  end: '\x1b[F',
  delete: '\x1b[3~',
  insert: '\x1b[2~',
  f1: '\x1bOP',
  f2: '\x1bOQ',
  f3: '\x1bOR',
  f4: '\x1bOS',
  f5: '\x1b[15~',
  f6: '\x1b[17~',
  f7: '\x1b[18~',
  f8: '\x1b[19~',
  f9: '\x1b[20~',
  f10: '\x1b[21~',
  f11: '\x1b[23~',
  f12: '\x1b[24~',
};

interface ManagedSession {
  name: string;
  session: TerminalSession;
  command: string;
  args: string[];
  cols: number;
  rows: number;
  startedAt: Date;
  recordingOutputPath?: string;
}

const sessions = new Map<string, ManagedSession>();
let shutdownTimer: ReturnType<typeof setTimeout> | null = null;

function sessionInfo(s: ManagedSession): SessionInfo {
  return {
    name: s.name,
    command: s.command,
    args: s.args,
    cols: s.cols,
    rows: s.rows,
    startedAt: s.startedAt.toISOString(),
    isAlive: s.session.isAlive,
  };
}

function scheduleShutdownIfEmpty(): void {
  if (sessions.size > 0) {
    clearShutdownTimer();
    return;
  }
  if (shutdownTimer) return;
  shutdownTimer = setTimeout(() => process.exit(0), GRACE_PERIOD_MS);
}

function clearShutdownTimer(): void {
  if (shutdownTimer) {
    clearTimeout(shutdownTimer);
    shutdownTimer = null;
  }
}

async function readBody(req: http.IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > 1_048_576) {
        reject(new Error('Request body too large'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      if (!body) { resolve({}); return; }
      try { resolve(JSON.parse(body)); }
      catch { reject(new Error('Invalid JSON')); }
    });
    req.on('error', reject);
  });
}

function send(res: http.ServerResponse, status: number, body: unknown): void {
  const json = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(json) });
  res.end(json);
}

function ok(res: http.ServerResponse, body: unknown): void {
  send(res, 200, body);
}

function notFound(res: http.ServerResponse, msg = 'Not found'): void {
  send(res, 404, { error: msg } satisfies ErrorResponse);
}

function badRequest(res: http.ServerResponse, msg: string): void {
  send(res, 400, { error: msg } satisfies ErrorResponse);
}

function conflict(res: http.ServerResponse, msg: string): void {
  send(res, 409, { error: msg } satisfies ErrorResponse);
}

async function dispatch(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '/', `http://127.0.0.1`);
  const method = req.method?.toUpperCase() ?? 'GET';
  const parts = url.pathname.split('/').filter(Boolean);

  // GET /health
  if (method === 'GET' && parts[0] === 'health') {
    ok(res, { pid: process.pid, sessions: sessions.size });
    return;
  }

  // GET /sessions  (list)
  if (method === 'GET' && parts[0] === 'sessions' && parts.length === 1) {
    const list: ListResponse = { sessions: Array.from(sessions.values()).map(sessionInfo) };
    ok(res, list);
    return;
  }

  // DELETE /sessions  (close all)
  if (method === 'DELETE' && parts[0] === 'sessions' && parts.length === 1) {
    let closed = 0;
    for (const [, s] of sessions) { s.session.close(); closed++; }
    sessions.clear();
    scheduleShutdownIfEmpty();
    ok(res, { closed });
    return;
  }

  // POST /shutdown
  if (method === 'POST' && parts[0] === 'shutdown') {
    ok(res, { ok: true });
    setImmediate(() => process.exit(0));
    return;
  }

  // All remaining routes: /sessions/:name/...
  if (parts[0] !== 'sessions' || !parts[1]) {
    notFound(res);
    return;
  }

  const name = decodeURIComponent(parts[1]);
  const subpath = parts.slice(2);

  // POST /sessions/:name/open
  if (method === 'POST' && subpath[0] === 'open') {
    if (sessions.has(name) && sessions.get(name)!.session.isAlive) {
      conflict(res, `Session '${name}' is already running`);
      return;
    }
    const body = await readBody(req) as OpenRequest;
    if (!body.command) { badRequest(res, 'command is required'); return; }

    const cols = body.cols ?? 80;
    const rows = body.rows ?? 24;
    const session = new TerminalSession({ cols, rows, cwd: body.cwd, env: body.env, snapshotDir: body.snapshotDir });
    await session.start(body.command, body.args ?? []);

    const managed: ManagedSession = {
      name,
      session,
      command: body.command,
      args: body.args ?? [],
      cols,
      rows,
      startedAt: new Date(),
    };
    sessions.set(name, managed);
    clearShutdownTimer();

    const resp: CommandResponse = { session: sessionInfo(managed) };
    ok(res, resp);
    return;
  }

  // DELETE /sessions/:name
  if (method === 'DELETE' && subpath.length === 0) {
    const managed = sessions.get(name);
    if (!managed) { notFound(res, `Session '${name}' not found`); return; }
    managed.session.close();
    sessions.delete(name);
    scheduleShutdownIfEmpty();
    ok(res, { session: sessionInfo(managed) });
    return;
  }

  const managed = sessions.get(name);
  if (!managed) { notFound(res, `Session '${name}' not found`); return; }

  // POST /sessions/:name/write
  if (method === 'POST' && subpath[0] === 'write') {
    const body = await readBody(req) as WriteRequest;
    managed.session.write(body.text ?? '');
    ok(res, { session: sessionInfo(managed) } satisfies CommandResponse);
    return;
  }

  // POST /sessions/:name/key
  if (method === 'POST' && subpath[0] === 'key') {
    const body = await readBody(req) as KeyRequest;
    const sequence = KEY_MAP[body.key?.toLowerCase()] ?? body.key;
    managed.session.write(sequence);
    ok(res, { session: sessionInfo(managed) } satisfies CommandResponse);
    return;
  }

  // GET /sessions/:name/snapshot
  if (method === 'GET' && subpath[0] === 'snapshot' && subpath.length === 1) {
    const full = url.searchParams.get('full') === 'true';
    if (full) {
      const resp: FullBufferResponse = { session: sessionInfo(managed), buffer: managed.session.getFullBuffer() };
      ok(res, resp);
    } else {
      const resp: SnapshotResponse = { session: sessionInfo(managed), screen: managed.session.getScreen() };
      ok(res, resp);
    }
    return;
  }

  // POST /sessions/:name/snapshot/save
  if (method === 'POST' && subpath[0] === 'snapshot' && subpath[1] === 'save') {
    const body = await readBody(req) as SnapshotSaveRequest;
    if (!body.name) { badRequest(res, 'name is required'); return; }
    await managed.session.assertSnapshot(body.name, { source: body.source, updateSnapshots: true });
    ok(res, { session: sessionInfo(managed) } satisfies CommandResponse);
    return;
  }

  // POST /sessions/:name/snapshot/assert
  if (method === 'POST' && subpath[0] === 'snapshot' && subpath[1] === 'assert') {
    const body = await readBody(req) as SnapshotAssertRequest;
    if (!body.name) { badRequest(res, 'name is required'); return; }

    if (body.update) {
      await managed.session.assertSnapshot(body.name, { source: body.source, updateSnapshots: true });
      const snapshotPath = getSnapshotPath(managed, body.name);
      const resp: SnapshotAssertResponse = { session: sessionInfo(managed), passed: true, snapshotPath };
      ok(res, resp);
      return;
    }

    let passed = true;
    let diff: string | undefined;
    try {
      await managed.session.assertSnapshot(body.name, { source: body.source });
    } catch (err) {
      passed = false;
      diff = err instanceof Error ? err.message : String(err);
    }
    const snapshotPath = getSnapshotPath(managed, body.name);
    const resp: SnapshotAssertResponse = { session: sessionInfo(managed), passed, diff, snapshotPath };
    ok(res, resp);
    return;
  }

  // GET /sessions/:name/screenshot
  if (method === 'GET' && subpath[0] === 'screenshot' && subpath.length === 1) {
    const outputPath = url.searchParams.get('output') ?? undefined;
    const png = await managed.session.renderScreenshot();
    if (outputPath) {
      fs.mkdirSync(path.dirname(outputPath), { recursive: true });
      fs.writeFileSync(outputPath, png);
      const resp: ScreenshotResponse = { session: sessionInfo(managed), data: '', savedTo: outputPath };
      ok(res, resp);
    } else {
      const resp: ScreenshotResponse = { session: sessionInfo(managed), data: png.toString('base64') };
      ok(res, resp);
    }
    return;
  }

  // POST /sessions/:name/screenshot/assert
  if (method === 'POST' && subpath[0] === 'screenshot' && subpath[1] === 'assert') {
    const body = await readBody(req) as ImageAssertRequest;
    if (!body.name) { badRequest(res, 'name is required'); return; }

    let passed = true;
    let diffPixels: number | undefined;
    let diffPath: string | undefined;
    try {
      await managed.session.assertImageSnapshot(body.name, {
        updateSnapshots: body.update,
        pixelThreshold: body.pixelThreshold,
        maxDiffPixels: body.maxDiffPixels,
      });
    } catch (err) {
      passed = false;
      const msg = err instanceof Error ? err.message : String(err);
      const match = msg.match(/(\d+) pixels differ/);
      if (match) diffPixels = parseInt(match[1], 10);
      // Extract diff path from error message if present
      const diffMatch = msg.match(/diff image saved to (.+)/i);
      if (diffMatch) diffPath = diffMatch[1].trim();
    }
    const snapshotPath = getSnapshotPath(managed, body.name, '.png');
    const resp: ImageAssertResponse = { session: sessionInfo(managed), passed, diffPixels, snapshotPath, diffPath };
    ok(res, resp);
    return;
  }

  // POST /sessions/:name/scroll
  if (method === 'POST' && subpath[0] === 'scroll') {
    const body = await readBody(req) as ScrollRequest;
    switch (body.direction) {
      case 'top': managed.session.scrollToTop(); break;
      case 'bottom': managed.session.scrollToBottom(); break;
      case 'up': managed.session.scrollLines(-(body.lines ?? 3)); break;
      case 'down': managed.session.scrollLines(body.lines ?? 3); break;
      default: badRequest(res, `Unknown scroll direction: ${body.direction as string}`); return;
    }
    ok(res, { session: sessionInfo(managed) } satisfies CommandResponse);
    return;
  }

  // POST /sessions/:name/scroll-to-line
  if (method === 'POST' && subpath[0] === 'scroll-to-line') {
    const body = await readBody(req) as ScrollToLineRequest;
    managed.session.scrollToLine(body.line);
    ok(res, { session: sessionInfo(managed) } satisfies CommandResponse);
    return;
  }

  // POST /sessions/:name/wait
  if (method === 'POST' && subpath[0] === 'wait') {
    const body = await readBody(req) as WaitRequest;
    try {
      if (body.regex) {
        await managed.session.waitForRegex(new RegExp(body.text), body.timeoutMs);
      } else {
        await managed.session.waitForText(body.text, body.timeoutMs);
      }
      ok(res, { session: sessionInfo(managed) } satisfies CommandResponse);
    } catch (err) {
      send(res, 408, { error: err instanceof Error ? err.message : String(err) } satisfies ErrorResponse);
    }
    return;
  }

  // POST /sessions/:name/resize
  if (method === 'POST' && subpath[0] === 'resize') {
    const body = await readBody(req) as ResizeRequest;
    managed.session.resize(body.cols, body.rows);
    managed.cols = body.cols;
    managed.rows = body.rows;
    ok(res, { session: sessionInfo(managed) } satisfies CommandResponse);
    return;
  }

  // GET /sessions/:name/cursor
  if (method === 'GET' && subpath[0] === 'cursor') {
    const pos = managed.session.getCursorPosition();
    ok(res, { session: sessionInfo(managed), x: pos.x, y: pos.y });
    return;
  }

  // POST /sessions/:name/record/start
  if (method === 'POST' && subpath[0] === 'record' && subpath[1] === 'start') {
    const body = await readBody(req) as RecordStartRequest;
    managed.recordingOutputPath = body.outputPath;
    managed.session.startRecording({ path: body.outputPath });
    ok(res, { session: sessionInfo(managed) } satisfies CommandResponse);
    return;
  }

  // POST /sessions/:name/record/stop
  if (method === 'POST' && subpath[0] === 'record' && subpath[1] === 'stop') {
    const buf = await managed.session.stopRecording();
    const outputPath = managed.recordingOutputPath;
    if (outputPath) {
      fs.mkdirSync(path.dirname(outputPath), { recursive: true });
      fs.writeFileSync(outputPath, buf);
      const resp: RecordStopResponse = { session: sessionInfo(managed), savedTo: outputPath };
      ok(res, resp);
    } else {
      const resp: RecordStopResponse = { session: sessionInfo(managed), data: buf.toString('base64') };
      ok(res, resp);
    }
    managed.recordingOutputPath = undefined;
    return;
  }

  notFound(res);
}

function getSnapshotPath(managed: ManagedSession, name: string, ext = '.txt'): string {
  // Replicate the sanitization from TerminalSession.assertSnapshot
  const safe = name.replace(/[/\\:*?"<>|]/g, '_');
  const snapshotDir = (managed.session as unknown as { snapshotDir?: string }).snapshotDir
    ?? path.join(process.cwd(), '__snapshots__');
  return path.join(snapshotDir, `${safe}${ext}`);
}

const server = http.createServer((req, res) => {
  dispatch(req, res).catch((err: unknown) => {
    if (!res.headersSent) {
      send(res, 500, { error: err instanceof Error ? err.message : String(err) });
    }
  });
});

server.listen(0, '127.0.0.1', () => {
  const addr = server.address() as { port: number };
  fs.mkdirSync(DAEMON_DIR, { recursive: true });
  const info: DaemonInfo = { pid: process.pid, port: addr.port, startedAt: new Date().toISOString() };
  fs.writeFileSync(DAEMON_FILE, JSON.stringify(info));
  scheduleShutdownIfEmpty();
});

process.on('exit', () => {
  try { fs.unlinkSync(DAEMON_FILE); } catch { /* ignore */ }
});

process.on('SIGTERM', () => process.exit(0));
process.on('SIGINT', () => process.exit(0));
