import type { AttachmentFile } from '../types';

const MAX_RAW_BYTES = 5 * 1024 * 1024;
const MAX_IMAGE_DIM = 1024;

export async function readAndOptimizeAttachment(
  file: File,
): Promise<{ ok: true; attachment: AttachmentFile } | { ok: false; error: string }> {
  if (file.size > MAX_RAW_BYTES) {
    return { ok: false, error: `"${file.name}" exceeds the 5 MB upload limit.` };
  }

  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(new Error('Could not read file.'));
    reader.readAsDataURL(file);
  }).catch(() => '');

  if (!rawDataUrl) {
    return { ok: false, error: `Failed to read "${file.name}". Please try again.` };
  }

  // Non-images (e.g. PDF) stay untouched
  if (!file.type.startsWith('image/')) {
    return {
      ok: true,
      attachment: {
        name: file.name,
        type: file.type,
        size: file.size,
        dataUrl: rawDataUrl,
      },
    };
  }

  // Compress images via offscreen canvas so multi-photo submissions never exceed localStorage quota
  const compressed = await new Promise<{ dataUrl: string; size: number; type: string }>((resolve) => {
    const img = new Image();
    img.onload = () => {
      let { width, height } = img;
      if (width > MAX_IMAGE_DIM || height > MAX_IMAGE_DIM) {
        if (width >= height) {
          height = Math.round((height * MAX_IMAGE_DIM) / width);
          width = MAX_IMAGE_DIM;
        } else {
          width = Math.round((width * MAX_IMAGE_DIM) / height);
          height = MAX_IMAGE_DIM;
        }
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve({ dataUrl: rawDataUrl, size: file.size, type: file.type });
        return;
      }
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);
      const outUrl = canvas.toDataURL('image/jpeg', 0.78);
      const approxBytes = Math.round((outUrl.length * 3) / 4);
      resolve({ dataUrl: outUrl, size: approxBytes, type: 'image/jpeg' });
    };
    img.onerror = () => resolve({ dataUrl: rawDataUrl, size: file.size, type: file.type });
    img.src = rawDataUrl;
  });

  return {
    ok: true,
    attachment: {
      name: file.name,
      type: compressed.type,
      size: compressed.size,
      dataUrl: compressed.dataUrl,
    },
  };
}

export function getTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}
