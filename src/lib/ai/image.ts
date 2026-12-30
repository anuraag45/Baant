import { MAX_IMAGE_BASE64_CHARS } from './limits';

/** Client side: shrink a photo to at most 1280px on its long edge and send it as JPEG. */

export const MAX_EDGE = 1280;

export function fitWithin(width: number, height: number, max: number = MAX_EDGE): { width: number; height: number } {
  const longest = Math.max(width, height);
  if (longest <= max) {
    return { width, height };
  }
  const scale = max / longest;
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('read failed'));
    reader.onload = () => {
      const result = String(reader.result ?? '');
      resolve(result.slice(result.indexOf(',') + 1));
    };
    reader.readAsDataURL(blob);
  });
}

export async function downscaleToJpeg(file: File): Promise<{ data: string; mimeType: 'image/jpeg' }> {
  const bitmap = await createImageBitmap(file);
  const { width, height } = fitWithin(bitmap.width, bitmap.height);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) {
    throw new Error('no canvas');
  }
  context.drawImage(bitmap, 0, 0, width, height);
  bitmap.close?.();
  for (const quality of [0.8, 0.65, 0.5, 0.35]) {
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (!blob) {
      throw new Error('encode failed');
    }
    const data = await blobToBase64(blob);
    if (data.length <= MAX_IMAGE_BASE64_CHARS) {
      return { data, mimeType: 'image/jpeg' };
    }
  }
  throw new Error('too big');
}
