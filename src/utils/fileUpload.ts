import type { AttachmentFile } from '../types';

const MAX_RAW_BYTES = 5 * 1024 * 1024;
const MAX_IMAGE_DIM = 1024;
const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
]);

const SAFE_DATA_URL_RE = /^data:(image\/(jpeg|jpg|png|webp)|application\/pdf);base64,[A-Za-z0-9+/=\s]+$/i;
const SAFE_API_ATTACHMENT_RE = /^\/api\/attachments\/[A-Za-z0-9._~%-]+(\?download=1)?$/;

/**
 * Validates that an attachment URL is either a same-origin backend attachment endpoint
 * or a safe base64 JPEG/PNG/WebP/PDF data URI (blocks javascript:, text/html, and SVG XSS).
 */
export function isSafeAttachmentUrl(url: string | null | undefined): boolean {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  return SAFE_API_ATTACHMENT_RE.test(trimmed) || SAFE_DATA_URL_RE.test(trimmed);
}

export async function readAndOptimizeAttachment(
  file: File,
): Promise<{ ok: true; attachment: AttachmentFile } | { ok: false; error: string }> {
  if (file.size > MAX_RAW_BYTES) {
    return { ok: false, error: `"${file.name}" exceeds the 5 MB upload limit.` };
  }
  if (!ALLOWED_MIME_TYPES.has(file.type)) {
    return {
      ok: false,
      error: `"${file.name}" has an unsupported format. Only JPEG, PNG, WebP images and PDF files are allowed.`,
    };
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
