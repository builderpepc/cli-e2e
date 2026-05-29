import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import * as cp from 'child_process';
import type { DaemonInfo } from './types.js';

const DAEMON_DIR = path.join(os.tmpdir(), 'cli-explorer');
const DAEMON_FILE = path.join(DAEMON_DIR, 'daemon.json');
const LOCK_FILE = path.join(DAEMON_DIR, 'daemon.lock');
const STARTUP_POLL_MS = 100;
const STARTUP_TIMEOUT_MS = 10_000;

function readDaemonInfo(): DaemonInfo | null {
  try {
    return JSON.parse(fs.readFileSync(DAEMON_FILE, 'utf8')) as DaemonInfo;
  } catch {
    return null;
  }
}

async function isDaemonAlive(info: DaemonInfo): Promise<boolean> {
  try {
    const res = await fetch(`http://127.0.0.1:${info.port}/health`, { signal: AbortSignal.timeout(1000) });
    return res.ok;
  } catch {
    return false;
  }
}

function spawnDaemon(): void {
  // The daemon is this same binary invoked with --daemon
  const self = process.argv[1];
  const child = cp.spawn(process.execPath, [self, '--daemon'], {
    detached: true,
    stdio: 'ignore',
  });
  child.unref();
}

export async function ensureDaemon(): Promise<number> {
  let info = readDaemonInfo();
  if (info && await isDaemonAlive(info)) return info.port;

  // Prevent races: try to acquire lock with O_EXCL
  fs.mkdirSync(DAEMON_DIR, { recursive: true });
  let acquiredLock = false;
  try {
    fs.writeFileSync(LOCK_FILE, String(process.pid), { flag: 'wx' });
    acquiredLock = true;
  } catch {
    // Another process is already spawning the daemon
  }

  if (acquiredLock) {
    // Remove stale daemon file and spawn fresh
    try { fs.unlinkSync(DAEMON_FILE); } catch { /* ignore */ }
    try {
      spawnDaemon();
    } finally {
      try { fs.unlinkSync(LOCK_FILE); } catch { /* ignore */ }
    }
  }

  const deadline = Date.now() + STARTUP_TIMEOUT_MS;
  while (Date.now() < deadline) {
    await new Promise<void>(r => setTimeout(r, STARTUP_POLL_MS));
    info = readDaemonInfo();
    if (info && await isDaemonAlive(info)) return info.port;
  }
  throw new Error('cli-explorer daemon failed to start within 10 seconds. Check that node is available.');
}

export async function daemonCall<TRes>(method: string, urlPath: string, body?: unknown): Promise<TRes> {
  const port = await ensureDaemon();
  const url = `http://127.0.0.1:${port}${urlPath}`;
  const res = await fetch(url, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30_000),
  });
  const json = await res.json() as Record<string, unknown>;
  if (!res.ok) {
    throw new Error((json['error'] as string | undefined) ?? `Daemon returned HTTP ${res.status}`);
  }
  return json as TRes;
}
