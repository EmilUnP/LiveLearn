// Screen sharing as pictures, not video: grab a frame from the shared screen,
// compress it, and send it like any other image. In auto mode, frames are only
// sent when the screen actually changed.

import { encodeCanvasSource, type PreparedImage } from './image';

type ImageCaptureCtor = new (track: MediaStreamTrack) => { grabFrame(): Promise<ImageBitmap> };

const SIG_W = 96;
const SIG_H = 54;

export class ScreenCapture {
  readonly video: HTMLVideoElement;
  private stream: MediaStream | null = null;
  private lastSignature: Uint8ClampedArray | null = null;
  private sigCanvas = document.createElement('canvas');
  onEnded: (() => void) | null = null;

  constructor() {
    this.video = document.createElement('video');
    this.video.muted = true;
    this.video.playsInline = true;
    this.sigCanvas.width = SIG_W;
    this.sigCanvas.height = SIG_H;
  }

  static supported(): boolean {
    return typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getDisplayMedia;
  }

  get active(): boolean {
    return !!this.stream?.getVideoTracks().some((t) => t.readyState === 'live');
  }

  async start(): Promise<void> {
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { ideal: 5, max: 10 } },
      audio: false,
    });
    this.stream = stream;
    this.lastSignature = null;
    const track = stream.getVideoTracks()[0];
    track.addEventListener('ended', () => {
      this.release();
      this.onEnded?.();
    });
    this.video.srcObject = stream;
    if (!this.video.videoWidth) {
      await new Promise<void>((resolve) => {
        this.video.addEventListener('loadedmetadata', () => resolve(), { once: true });
        setTimeout(resolve, 3000);
      });
    }
    await this.video.play().catch(() => undefined);
  }

  /**
   * Returns a compressed frame, or null in `onlyIfChanged` mode when the screen
   * looks the same as the last frame that was sent.
   */
  async grab(maxDim: number, onlyIfChanged: boolean): Promise<PreparedImage | null> {
    const track = this.stream?.getVideoTracks()[0];
    if (!track || track.readyState !== 'live') return null;

    let source: CanvasImageSource = this.video;
    let width = this.video.videoWidth;
    let height = this.video.videoHeight;
    let bitmap: ImageBitmap | null = null;

    // ImageCapture keeps working while this tab is in the background,
    // which is exactly when the host is presenting from another window.
    const IC = (window as unknown as { ImageCapture?: ImageCaptureCtor }).ImageCapture;
    if (IC) {
      try {
        bitmap = await new IC(track).grabFrame();
        source = bitmap;
        width = bitmap.width;
        height = bitmap.height;
      } catch {
        bitmap = null;
      }
    }
    if (!width || !height) return null;

    try {
      const signature = this.signature(source);
      if (onlyIfChanged && this.lastSignature && !changed(this.lastSignature, signature)) return null;
      this.lastSignature = signature;
      return encodeCanvasSource(source, width, height, maxDim);
    } finally {
      bitmap?.close();
    }
  }

  stop(): void {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.release();
  }

  private release(): void {
    this.stream = null;
    this.video.srcObject = null;
    this.lastSignature = null;
  }

  private signature(source: CanvasImageSource): Uint8ClampedArray {
    const ctx = this.sigCanvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return new Uint8ClampedArray(0);
    ctx.drawImage(source, 0, 0, SIG_W, SIG_H);
    const { data } = ctx.getImageData(0, 0, SIG_W, SIG_H);
    const grey = new Uint8ClampedArray(SIG_W * SIG_H);
    for (let i = 0, j = 0; i < data.length; i += 4, j++) {
      grey[j] = (data[i] * 3 + data[i + 1] * 6 + data[i + 2]) / 10;
    }
    return grey;
  }
}

function changed(a: Uint8ClampedArray, b: Uint8ClampedArray): boolean {
  if (a.length !== b.length) return true;
  let differing = 0;
  for (let i = 0; i < a.length; i++) {
    if (Math.abs(a[i] - b[i]) > 14 && ++differing >= 4) return true;
  }
  return false;
}
