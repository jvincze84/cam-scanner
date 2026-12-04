// All tunable constants in one place.
export const MAX_STORE_SIDE = 3000; // long side of the stored original; below the iOS canvas limit
export const THUMB_SIDE = 400;
export const PREVIEW_SIDE = Math.min(
  2000,
  Math.round(
    Math.max(globalThis.screen?.width ?? 1000, globalThis.screen?.height ?? 1000) *
      (globalThis.devicePixelRatio ?? 1),
  ),
);
export const JPEG_QUALITY_STORE = 0.9;
export const EXPORT_PRESETS = {
  small: { maxSide: 1400, quality: 0.7 },
  standard: { maxSide: 2000, quality: 0.82 },
  high: { maxSide: 3000, quality: 0.9 },
};
export const LONG_PRESS_MS = 350; // hold a page this long to drag it (below Android's context menu)
export const LONG_PRESS_SLOP = 8; // px of movement that turns a hold into a swipe
export const DRAG_EDGE = 60; // px from the top / bottom of the grid area where dragging scrolls
export const DRAG_SCROLL_STEP = 10; // px per frame
export const A4 = { width: 595.28, height: 841.89 }; // PDF points
export const UNDO_TIMEOUT_MS = 5000;
export const TOAST_TIMEOUT_MS = 4000;
export const TAKE_PHOTO_TIMEOUT_MS = 3000;
export const PROBE_MIN_INTERVAL_MS = 60000;
export const DOWNLOAD_URL_TTL_MS = 60000;
export const LOG_BUFFER_SIZE = 100;
// The navigation timeout of the service worker lives in sw.js (it cannot import modules).
