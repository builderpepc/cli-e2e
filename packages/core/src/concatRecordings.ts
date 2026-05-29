import { spawnSync } from 'child_process';
import { mkdirSync, writeFileSync, rmSync, readFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

/**
 * Concatenates multiple recording buffers into a single output buffer.
 * All inputs must have the same dimensions and codec (i.e. produced with the same settings).
 * Requires ffmpeg on PATH for mp4/webm. GIF is also supported via ffmpeg.
 */
export function concatRecordings(
  recordings: Buffer[],
  outputFormat: 'gif' | 'mp4' | 'webm' = 'mp4'
): Buffer {
  if (recordings.length === 0) throw new Error('No recordings to concatenate');
  if (recordings.length === 1) return recordings[0];

  const tmpDir = join(tmpdir(), `cli-e2e-concat-${Date.now()}`);
  mkdirSync(tmpDir, { recursive: true });

  try {
    const ext = outputFormat === 'webm' ? 'webm' : outputFormat === 'gif' ? 'gif' : 'mp4';

    // Write each recording to a temp file
    const inputPaths = recordings.map((buf, i) => {
      const p = join(tmpDir, `input${i}.${ext}`);
      writeFileSync(p, buf);
      return p;
    });

    // Write the concat list
    const listPath = join(tmpDir, 'list.txt');
    writeFileSync(listPath, inputPaths.map((p) => `file '${p.replace(/\\/g, '/')}'`).join('\n'));

    const outputPath = join(tmpDir, `output.${ext}`);

    const result = spawnSync('ffmpeg', [
      '-y',
      '-f', 'concat',
      '-safe', '0',
      '-i', listPath,
      '-c', 'copy',
      outputPath,
    ], { stdio: 'pipe' });

    if (result.error) {
      throw new Error(
        'ffmpeg not found. Install ffmpeg to concatenate recordings.\n' +
        'https://ffmpeg.org/download.html'
      );
    }
    if (result.status !== 0) {
      throw new Error(`ffmpeg exited with code ${result.status}:\n${result.stderr?.toString()}`);
    }

    return readFileSync(outputPath);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}
