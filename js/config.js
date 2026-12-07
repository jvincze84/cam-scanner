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
export const DRIVE_POLL_MS = 700; // how often the log of a Drive copy is fetched
export const DRIVE_RUN_TIMEOUT_MS = 30 * 60 * 1000; // a Drive copy that takes longer is given up
export const DRIVE_POLL_FAILURES = 5; // failed log fetches in a row before the connection counts as lost
export const DRIVE_LOG_LINES = 300; // lines kept in a Drive log view
export const DOWNLOAD_URL_TTL_MS = 60000;
export const LOG_BUFFER_SIZE = 100;
// The navigation timeout of the service worker lives in sw.js (it cannot import modules).

// [P2] Scanner (paper detection, warp). Tuned against tests/fixtures/detect (SPEC §6.2).
export const DETECT_SIDE = 800; // still-image detection resolution (long side)
export const LIVE_DETECT_SIDE = 360; // live camera overlay resolution
export const LIVE_DETECT_INTERVAL_MS = 200;
export const LIVE_DETECT_MAX_INTERVAL_MS = 1600; // slow phones: the interval doubles up to this
export const LIVE_SLOW_MS = 400; // a live detect slower than this doubles the interval
export const LIVE_MISSES_TO_HIDE = 3;
export const LIVE_EMA_ALPHA = 0.5;
// Motion blur warning: gradient energy along x vs y in the middle of the photo (min/max).
// Sharp documents measured >= 0.13 (tables), a shaken photo 0.04 (tests/repro).
export const BLUR_MAX_ANISOTROPY = 0.07;
export const BLUR_MIN_ENERGY = 15; // below: an almost blank picture, nothing to judge
export const BLURRY_TOAST_MS = 8000;
export const MIN_QUAD_SCORE = 0.35; // below this pickBestQuad returns null (no crop); tuned on tests/repro + fixtures
export const MIN_QUAD_AREA = 0.15; // candidate area / image area (SPEC: start 0.2; 0.15 after tuning); = MIN_AREA in detect-worker.js
export const DETECTOR_START_DELAY_MS = 1000; // OpenCV starts loading this long after app start
export const DETECTOR_LOAD_TIMEOUT_MS = 120000; // then the detector counts as unavailable
export const DETECTOR_WAIT_MS = 30000; // how long a new page waits for a loading detector
export const DETECT_TIMEOUT_MS = 5000;
export const WARP_TIMEOUT_MS = 20000;
export const CROP_TOUCH_RADIUS = 48; // px around a corner handle that grabs it
export const LOUPE_SIZE = 120; // px
export const LOUPE_ZOOM = 2;
// Page editor swipe: direction decided after SWIPE_SLOP_PX; a page change needs SWIPE_DISTANCE of
// the preview width, or a quick flick (> SWIPE_FLICK_PX within SWIPE_FLICK_MS).
export const SWIPE_SLOP_PX = 10;
export const SWIPE_DISTANCE = 0.2;
export const SWIPE_FLICK_PX = 30;
export const SWIPE_FLICK_MS = 250;
