// The one and only page pipeline: previews, thumbnails and export all go through here.
import { loadBitmap, drawScaled, createCanvas, releaseCanvas, canvasToJpeg } from './image.js';
import { rotatedSize, normalizeRotation } from './geometry.js';

// stage: 'final' (default) | 'original' (skip crop/filter).
// Returns a JPEG Blob, or a canvas with as: 'canvas' (the caller releases it).
export async function renderPage(page, { maxSide, quality = 0.9, as = 'blob', stage = 'final' }) {
  const source = stage === 'original' ? page.original : (page.filtered ?? page.processed ?? page.original);
  const rotation = normalizeRotation(page.rotation);
  const bitmap = await loadBitmap(source);
  let canvas;
  try {
    canvas = drawScaled(bitmap, maxSide);
  } finally {
    bitmap.close?.();
  }
  if (rotation !== 0) {
    const size = rotatedSize(canvas.width, canvas.height, rotation);
    const rotated = createCanvas(size.width, size.height);
    const ctx = rotated.getContext('2d');
    ctx.translate(size.width / 2, size.height / 2);
    ctx.rotate((rotation * Math.PI) / 180);
    ctx.drawImage(canvas, -canvas.width / 2, -canvas.height / 2);
    releaseCanvas(canvas);
    canvas = rotated;
  }
  if (as === 'canvas') return canvas;
  try {
    return await canvasToJpeg(canvas, quality);
  } finally {
    releaseCanvas(canvas);
  }
}
