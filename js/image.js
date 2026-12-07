// Blob <-> bitmap/canvas helpers.
import { MAX_STORE_SIDE, THUMB_SIDE, JPEG_QUALITY_STORE } from './config.js';
import { scaleToFit } from './geometry.js';
import { getDefaultFilter } from './settings.js';

// Decodes with EXIF orientation applied. The result has width/height and close().
export async function loadBitmap(blob) {
  try {
    return await createImageBitmap(blob, { imageOrientation: 'from-image' });
  } catch {
    // Fallback: <img> decoding (applies EXIF orientation by default).
    const url = URL.createObjectURL(blob);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      const canvas = createCanvas(img.naturalWidth, img.naturalHeight);
      canvas.getContext('2d').drawImage(img, 0, 0);
      canvas.close = () => releaseCanvas(canvas);
      return canvas;
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}

export function createCanvas(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

export function releaseCanvas(canvas) {
  canvas.width = 0;
  canvas.height = 0;
}

function drawInto(source, width, height) {
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error(`Canvas ${width}x${height} not available`);
  ctx.fillStyle = '#fff'; // transparent PNGs become white, not black, in JPEG
  ctx.fillRect(0, 0, width, height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, width, height);
  return canvas;
}

// Scales to fit maxSide; halves step-wise for large reductions (sharper).
export function drawScaled(source, maxSide) {
  const target = scaleToFit(source.width, source.height, maxSide);
  let current = source;
  let w = source.width;
  let h = source.height;
  while (w / 2 >= target.width && h / 2 >= target.height) {
    w = Math.round(w / 2);
    h = Math.round(h / 2);
    if (w === target.width && h === target.height) break;
    const next = drawInto(current, w, h);
    if (current !== source) releaseCanvas(current);
    current = next;
  }
  const result = drawInto(current, target.width, target.height);
  if (current !== source) releaseCanvas(current);
  return result;
}

export function canvasToJpeg(canvas, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('JPEG encoding failed'))), 'image/jpeg', quality);
  });
}

// Any image Blob -> the data of a new page. The result is the immutable "original".
export async function ingestImage(blob) {
  const bitmap = await loadBitmap(blob);
  let canvas;
  let thumbCanvas;
  try {
    canvas = drawScaled(bitmap, MAX_STORE_SIDE);
    bitmap.close?.();
    const original = await canvasToJpeg(canvas, JPEG_QUALITY_STORE);
    thumbCanvas = drawScaled(canvas, THUMB_SIDE);
    const thumb = await canvasToJpeg(thumbCanvas, 0.85);
    // status 'processing': the processing queue (paper detection) picks the new page up.
    return { original, thumb, width: canvas.width, height: canvas.height, status: 'processing', filter: getDefaultFilter() };
  } finally {
    bitmap.close?.();
    if (canvas) releaseCanvas(canvas);
    if (thumbCanvas) releaseCanvas(thumbCanvas);
  }
}

// A page from an editable copy (SPEC §7.4): the stored original as it is, plus its size and thumbnail.
export async function thumbnailOf(original) {
  const bitmap = await loadBitmap(original);
  let canvas;
  try {
    canvas = drawScaled(bitmap, THUMB_SIDE);
    return { thumb: await canvasToJpeg(canvas, 0.85), width: bitmap.width, height: bitmap.height };
  } finally {
    bitmap.close?.();
    if (canvas) releaseCanvas(canvas);
  }
}

// [P2] Pixels for the detector / warp: Blob, ImageBitmap, canvas or <video> -> {imageData, scale}.
// scale = imageData px / source px (divide detected coordinates by it to map them back).
// options.canvas: a canvas to reuse (live camera frames).
export async function imageDataFrom(source, maxSide, { canvas: reuse } = {}) {
  const owned = source instanceof Blob ? await loadBitmap(source) : null;
  const src = owned ?? source;
  const width = src.videoWidth || src.width;
  const height = src.videoHeight || src.height;
  if (!width || !height) throw new Error('image has no size');
  const target = scaleToFit(width, height, maxSide);
  let canvas = reuse;
  try {
    if (reuse) {
      if (reuse.width !== target.width || reuse.height !== target.height) {
        reuse.width = target.width;
        reuse.height = target.height;
      }
      reuse.getContext('2d', { willReadFrequently: true }).drawImage(src, 0, 0, target.width, target.height);
    } else {
      // drawScaled reads source.width, which a <video> does not have.
      const direct = src.videoWidth || (target.width === width && target.height === height);
      canvas = direct ? drawInto(src, target.width, target.height) : drawScaled(src, maxSide);
    }
    const imageData = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
    return { imageData, scale: canvas.width / width };
  } finally {
    owned?.close?.();
    if (canvas && canvas !== reuse) releaseCanvas(canvas);
  }
}

export async function imageDataToJpeg(imageData, quality) {
  const canvas = createCanvas(imageData.width, imageData.height);
  try {
    canvas.getContext('2d').putImageData(imageData, 0, 0);
    return await canvasToJpeg(canvas, quality);
  } finally {
    releaseCanvas(canvas);
  }
}
