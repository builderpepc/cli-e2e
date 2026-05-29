export interface DaemonInfo {
  pid: number;
  port: number;
  startedAt: string;
}

export interface SessionInfo {
  name: string;
  command: string;
  args: string[];
  cols: number;
  rows: number;
  startedAt: string;
  isAlive: boolean;
}

// ── Requests ──────────────────────────────────────────────────────────────────

export interface OpenRequest {
  command: string;
  args: string[];
  cols?: number;
  rows?: number;
  cwd?: string;
  env?: Record<string, string>;
  snapshotDir?: string;
}

export interface WriteRequest {
  text: string;
}

export interface KeyRequest {
  key: string;
}

export interface ScrollRequest {
  direction: 'up' | 'down' | 'top' | 'bottom';
  lines?: number;
}

export interface ScrollToLineRequest {
  line: number;
}

export interface WaitRequest {
  text: string;
  regex: boolean;
  timeoutMs: number;
}

export interface ResizeRequest {
  cols: number;
  rows: number;
}

export interface RecordStartRequest {
  outputPath?: string;
}

export interface SnapshotSaveRequest {
  name: string;
  source?: 'screen' | 'fullBuffer';
}

export interface SnapshotAssertRequest {
  name: string;
  source?: 'screen' | 'fullBuffer';
  update?: boolean;
}

export interface ImageAssertRequest {
  name: string;
  pixelThreshold?: number;
  maxDiffPixels?: number;
  update?: boolean;
}

// ── Responses ─────────────────────────────────────────────────────────────────

export interface SnapshotResponse {
  session: SessionInfo;
  screen: string;
}

export interface FullBufferResponse {
  session: SessionInfo;
  buffer: string;
}

export interface ScreenshotResponse {
  session: SessionInfo;
  data: string;
  savedTo?: string;
}

export interface CursorResponse {
  session: SessionInfo;
  x: number;
  y: number;
}

export interface ListResponse {
  sessions: SessionInfo[];
}

export interface RecordStopResponse {
  session: SessionInfo;
  data?: string;
  savedTo?: string;
}

export interface SnapshotAssertResponse {
  session: SessionInfo;
  passed: boolean;
  diff?: string;
  snapshotPath: string;
}

export interface ImageAssertResponse {
  session: SessionInfo;
  passed: boolean;
  diffPixels?: number;
  snapshotPath: string;
  diffPath?: string;
}

export interface CommandResponse {
  session: SessionInfo;
}

export interface ErrorResponse {
  error: string;
}
