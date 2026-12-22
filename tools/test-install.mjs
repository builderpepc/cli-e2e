/**
 * Checks the install command from the README: installs this repo as a git dependency into an
 * empty project, then uses it from both ESM and CommonJS. Tests the committed HEAD.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(path.join(tmpdir(), 'cli-e2e-install-'));
const run = (cmd, ...args) => execFileSync(cmd, args, { cwd: dir, stdio: 'inherit' });

const body = `
(async () => {
  const s = new TerminalSession({ cols: 40, rows: 5 });
  await s.start(process.execPath, ['-e', 'console.log("installed ok");setInterval(()=>{},1000)']);
  await s.waitForText('installed ok');
  const png = await s.renderScreenshot(); // throws if the bundled fonts are missing
  s.close();
  if (png.length < 100) throw new Error('empty screenshot');
})().catch((err) => { console.error(err); process.exit(1); });
`;

try {
  writeFileSync(path.join(dir, 'package.json'), '{"private":true}');
  run('npm', 'install', '--no-audit', '--no-fund', `cli-e2e@git+${pathToFileURL(repo).href}`);
  writeFileSync(path.join(dir, 'esm.mjs'), `import { TerminalSession } from 'cli-e2e';${body}`);
  writeFileSync(path.join(dir, 'cjs.cjs'), `const { TerminalSession } = require('cli-e2e');${body}`);
  run(process.execPath, 'esm.mjs');
  run(process.execPath, 'cjs.cjs');
  console.log('install test passed');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
