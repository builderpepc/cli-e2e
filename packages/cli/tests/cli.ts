/**
 * End-to-end tests for the built CLI (dist/), run against a private daemon.
 * Run `npm run build` first.
 */
import { spawnSync } from 'child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import assert from 'assert/strict';

const cli = path.join(__dirname, '..', 'dist', 'cli.js');
const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'cli-explorer-test-')));
const dirA = path.join(root, 'a');
const dirB = path.join(root, 'b');
mkdirSync(dirA);
mkdirSync(dirB);

// The daemon registers itself under the temp dir, so this isolates it from a real one
const env = { ...process.env, TMPDIR: root, TEMP: root, TMP: root };

function run(cwd: string, ...args: string[]) {
  const r = spawnSync(process.execPath, [cli, ...args], { cwd, env, encoding: 'utf8', timeout: 30_000 });
  return { status: r.status, out: r.stdout + r.stderr };
}

function runOk(cwd: string, ...args: string[]): string {
  const { status, out } = run(cwd, ...args);
  assert.equal(status, 0, `cli-explorer ${args.join(' ')} failed:\n${out}`);
  return out;
}

let passed = 0;
let failed = 0;
function test(name: string, fn: () => void): void {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err: any) {
    failed++;
    console.error(`  ✗ ${name}\n    ${err.message}`);
  }
}

const probe =
  'console.log(process.cwd());console.log(`${process.stdout.columns}x${process.stdout.rows}`);' +
  'console.log("ready");process.stdin.on("data",()=>{})';

console.log('cli tests');
try {
  test('--version matches package.json', () => {
    assert.equal(runOk(dirA, '--version').trim(), require('../package.json').version);
  });

  test('open honours --cols/--rows and runs in the caller directory', () => {
    runOk(dirA, 'open', '--cols', '150', '--rows', '30', process.execPath, '-e', probe);
    const screen = runOk(dirA, 'wait', 'ready');
    assert.ok(screen.includes(dirA), screen);
    assert.match(screen, /150x30/);
  });

  // The daemon is now running with dirA as its working directory
  test('open from another directory uses that directory', () => {
    runOk(dirB, '-s', 'b', 'open', '--cols', '150', process.execPath, '-e', probe);
    const screen = runOk(dirB, '-s', 'b', 'wait', 'ready');
    assert.ok(screen.includes(dirB), screen);
  });

  test('open --cwd is relative to the caller', () => {
    runOk(root, '-s', 'c', 'open', '--cols', '150', '--cwd', 'b', process.execPath, '-e', probe);
    assert.ok(runOk(root, '-s', 'c', 'wait', 'ready').includes(dirB));
  });

  test('relative output paths resolve against the caller', () => {
    runOk(dirB, 'screenshot', '--output', 'shot.png');
    assert.ok(existsSync(path.join(dirB, 'shot.png')));
    runOk(dirB, 'record', 'start', '--output', 'rec.gif');
    runOk(dirB, 'record', 'stop');
    assert.ok(existsSync(path.join(dirB, 'rec.gif')));
  });

  test('text snapshots save, match, and detect changes', () => {
    runOk(dirB, '-s', 'b', 'snapshot', 'save', 'text');
    assert.ok(existsSync(path.join(dirB, '__snapshots__', 'text.txt')));
    runOk(dirB, '-s', 'b', 'snapshot', 'assert', 'text');
    runOk(dirB, '-s', 'b', 'write', 'changed');
    runOk(dirB, '-s', 'b', 'wait', 'changed');
    assert.equal(run(dirB, '-s', 'b', 'snapshot', 'assert', 'text').status, 1);
  });

  test('image mismatch reports differing pixels and the diff file', () => {
    runOk(dirB, '-s', 'c', 'screenshot', 'update', 'img');
    runOk(dirB, '-s', 'c', 'screenshot', 'assert', 'img');
    runOk(dirB, '-s', 'c', 'write', 'x');
    runOk(dirB, '-s', 'c', 'wait', '\\nx', '--regex');
    const { status, out } = run(dirB, '-s', 'c', 'screenshot', 'assert', 'img');
    assert.equal(status, 1);
    const pixels = Number(out.match(/(\d+) pixels differ/)?.[1]);
    assert.ok(pixels > 0 && pixels < 2000, `one changed character should be a small diff:\n${out}`);
    const diffPath = out.match(/Diff image: (.+)/)?.[1].trim();
    assert.ok(diffPath && existsSync(diffPath), out);
  });

  test('open fails for a nonexistent command and leaves no session', () => {
    const { status, out } = run(dirA, '-s', 'bad', 'open', 'definitely-not-a-command');
    assert.equal(status, 1, out);
    assert.doesNotMatch(runOk(dirA, 'list'), /bad /);
  });
} finally {
  run(dirA, 'kill-all');
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}

console.log(`\ncli: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
