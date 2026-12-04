// Pure geometry (no DOM) – unit tested in Node.
import { A4 } from './config.js';

export function normalizeRotation(deg) {
  return (((Math.round(deg / 90) * 90) % 360) + 360) % 360;
}

export function rotatedSize(width, height, rotation) {
  return normalizeRotation(rotation) % 180 === 0 ? { width, height } : { width: height, height: width };
}

// Largest rectangle with the source aspect inside the box, centred.
export function fitRect(srcW, srcH, boxW, boxH) {
  const scale = Math.min(boxW / srcW, boxH / srcH);
  const w = srcW * scale;
  const h = srcH * scale;
  return { x: (boxW - w) / 2, y: (boxH - h) / 2, w, h };
}

// Size that fits within maxSide on the long side; never enlarges.
export function scaleToFit(width, height, maxSide) {
  const scale = Math.min(1, maxSide / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

// PDF page size and image placement (points, origin bottom-left).
export function pdfPageLayout(imgW, imgH, pageSize) {
  if (pageSize === 'fit') {
    const scale = A4.height / Math.max(imgW, imgH);
    const w = imgW * scale;
    const h = imgH * scale;
    return { page: [w, h], image: { x: 0, y: 0, width: w, height: h } };
  }
  const landscape = imgW > imgH;
  const page = landscape ? [A4.height, A4.width] : [A4.width, A4.height];
  const r = fitRect(imgW, imgH, page[0], page[1]);
  return { page, image: { x: r.x, y: r.y, width: r.w, height: r.h } };
}
