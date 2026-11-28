// Turns any picture (file, paste, screen frame) into a compact data URL that is
// cheap to send to 25 devices at once.

export interface PreparedImage {
  dataUrl: string;
  width: number;
  height: number;
}

const MAX_BYTES = 1_200_000;

export function encodeCanvasSource(
  source: CanvasImageSource,
  srcWidth: number,
  srcHeight: number,
  maxDim = 1920,
): PreparedImage {
  let dim = maxDim;
  let quality = 0.85;
  for (let attempt = 0; ; attempt++) {
    const scale = Math.min(1, dim / Math.max(srcWidth, srcHeight));
    const width = Math.max(1, Math.round(srcWidth * scale));
    const height = Math.max(1, Math.round(srcHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas is not available in this browser.');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, 0, 0, width, height);
    let dataUrl = canvas.toDataURL('image/webp', quality);
    if (!dataUrl.startsWith('data:image/webp')) dataUrl = canvas.toDataURL('image/jpeg', quality);
    if (dataUrl.length <= MAX_BYTES || attempt >= 3) return { dataUrl, width, height };
    quality = Math.max(0.55, quality - 0.12);
    dim = Math.round(dim * 0.8);
  }
}

async function decode(blob: Blob): Promise<{ source: CanvasImageSource; width: number; height: number; done: () => void }> {
  try {
    const bitmap = await createImageBitmap(blob);
    return { source: bitmap, width: bitmap.width, height: bitmap.height, done: () => bitmap.close() };
  } catch {
    // Some formats (e.g. SVG) only decode through an <img>.
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.src = url;
    try {
      await img.decode();
    } catch {
      URL.revokeObjectURL(url);
      throw new Error('This file is not a picture the browser can open.');
    }
    return {
      source: img,
      width: img.naturalWidth || 1280,
      height: img.naturalHeight || 720,
      done: () => URL.revokeObjectURL(url),
    };
  }
}

export async function prepareImageFile(blob: Blob, maxDim = 1920): Promise<PreparedImage> {
  const decoded = await decode(blob);
  try {
    return encodeCanvasSource(decoded.source, decoded.width, decoded.height, maxDim);
  } finally {
    decoded.done();
  }
}

export function imageFilesFrom(list: DataTransferItemList | FileList | null | undefined): File[] {
  if (!list) return [];
  const files: File[] = [];
  if (typeof DataTransferItemList !== 'undefined' && list instanceof DataTransferItemList) {
    for (const item of Array.from(list)) {
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const f = item.getAsFile();
        if (f) files.push(f);
      }
    }
  } else {
    for (const f of Array.from(list as FileList)) if (f.type.startsWith('image/')) files.push(f);
  }
  return files;
}
