import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

function globalSkillsDir(): string {
  if (process.platform === 'win32') {
    const appData = process.env['APPDATA'] ?? path.join(os.homedir(), 'AppData', 'Roaming');
    return path.join(appData, 'Claude', 'skills');
  }
  return path.join(os.homedir(), '.claude', 'skills');
}

function copyRecursive(src: string, dest: string): void {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyRecursive(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

export interface InstallOptions {
  /** Install to the user's global Claude skills directory instead of CWD. */
  global?: boolean;
  /** Install to an explicit directory (overrides both CWD default and --global). */
  dir?: string;
}

export function runInstall(opts: InstallOptions = {}): void {
  const skillsSrc = path.join(__dirname, '..', 'skills', 'cli-explorer');

  if (!fs.existsSync(skillsSrc)) {
    throw new Error(
      `Skills source not found at: ${skillsSrc}\nEnsure the package was installed correctly (skills/ directory must be present).`
    );
  }

  let baseDir: string;
  if (opts.dir) {
    baseDir = path.resolve(opts.dir);
  } else if (opts.global) {
    baseDir = globalSkillsDir();
  } else {
    // Default: project-local .claude/skills/ in CWD (same behaviour as playwright-cli)
    baseDir = path.join(process.cwd(), '.claude', 'skills');
  }

  const skillsDest = path.join(baseDir, 'cli-explorer');
  copyRecursive(skillsSrc, skillsDest);
  console.log(`Skills installed to: ${skillsDest}`);
  console.log('Restart your coding agent for the skill to take effect.');
}
