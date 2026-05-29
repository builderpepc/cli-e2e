import { Terminal } from '@xterm/headless';
import { spawnSync } from 'child_process';
import { mkdirSync, writeFileSync, rmSync, readFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { ImageSnapshotOptions, renderToCanvas } from './imageSnapshot';
import { ActiveRecording, RecordingOptions } from './gifRecording';

export function createVideoRecording(
  terminal: Terminal,
  options: RecordingOptions & { outputFormat: 'mp4' | 'webm' }
): ActiveRecording {
  const fps       = options.fps ?? 10;
  const outputFps = options.outputFps ?? fps;
  const frames: Buffer[] = [];

  const renderOpts: ImageSnapshotOptions = {
    theme:      options.theme,
    fontSize:   options.fontSize,
    showCursor: options.showCursor,
  };

  frames.push(renderToCanvas(terminal, renderOpts).toBuffer('image/png') as Buffer);

  return {
    captureFrame(): void {
      frames.push(renderToCanvas(terminal, renderOpts).toBuffer('image/png') as Buffer);
    },
    finish(): Buffer {
      const tmpDir = join(tmpdir(), `cli-e2e-recording-${Date.now()}`);
      mkdirSync(tmpDir, { recursive: true });
      try {
        for (let i = 0; i < frames.length; i++) {
          writeFileSync(join(tmpDir, `frame${String(i).padStart(6, '0')}.png`), frames[i]);
        }

        const ext        = options.outputFormat === 'webm' ? 'webm' : 'mp4';
        const outputPath = join(tmpDir, `output.${ext}`);
        const codec      = options.outputFormat === 'webm' ? 'libvpx-vp9' : 'libx264';
        const pixFmt     = options.outputFormat === 'webm' ? 'yuva420p'    : 'yuv420p';

        const result = spawnSync('ffmpeg', [
          '-y',
          '-r', String(fps),
          '-i', join(tmpDir, 'frame%06d.png'),
          '-r', String(outputFps),
          '-c:v', codec,
          '-pix_fmt', pixFmt,
          outputPath,
        ], { stdio: 'pipe' });

        if (result.error) {
          throw new Error(
            'ffmpeg not found. Install ffmpeg to use mp4/webm output.\n' +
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
    },
  };
}
