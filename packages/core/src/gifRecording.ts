import { Terminal } from '@xterm/headless';
import { ImageSnapshotOptions, TerminalTheme, renderToCanvas } from './imageSnapshot';

// --- Optional dependency loader ---

let _gifEncoder: any = null;
function loadGifEncoder() {
  if (_gifEncoder) return _gifEncoder;
  try {
    return (_gifEncoder = require('gif-encoder-2'));
  } catch {
    throw new Error(
      'startRecording() requires gif-encoder-2.\n' +
      'Install: npm install gif-encoder-2'
    );
  }
}

// --- Public API ---

export interface RecordingOptions {
  /** How often to capture a frame. Default: 10 */
  fps?: number;
  /** Playback speed of the output in frames per second. Defaults to fps. */
  outputFps?: number;
  /** Output format. Defaults to 'gif', or inferred from the path extension when using the recording session option. */
  outputFormat?: 'gif' | 'mp4' | 'webm';
  theme?: Partial<TerminalTheme>;
  fontSize?: number;
  showCursor?: boolean;
}

export interface ActiveRecording {
  captureFrame(): void;
  finish(): Buffer;
}

export function createRecording(terminal: Terminal, options: RecordingOptions = {}): ActiveRecording {
  const GifEncoder = loadGifEncoder();
  const fps       = options.fps ?? 10;
  const outputFps = options.outputFps ?? fps;
  const delay     = Math.round(1000 / outputFps);

  const renderOpts: ImageSnapshotOptions = {
    theme:      options.theme,
    fontSize:   options.fontSize,
    showCursor: options.showCursor,
  };

  // Render first frame to lock in canvas dimensions for the encoder
  const firstCanvas = renderToCanvas(terminal, renderOpts);
  const { width, height } = firstCanvas;

  const encoder = new GifEncoder(width, height, 'octree', true);
  encoder.setDelay(delay);
  encoder.setRepeat(0);
  encoder.start();
  encoder.addFrame(firstCanvas.getContext('2d'));

  return {
    captureFrame(): void {
      const canvas = renderToCanvas(terminal, renderOpts);
      encoder.addFrame(canvas.getContext('2d'));
    },
    finish(): Buffer {
      encoder.finish();
      return Buffer.from(encoder.out.getData());
    },
  };
}
