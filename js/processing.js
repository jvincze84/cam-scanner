// Page processing queue: detect -> warp -> filter -> thumbnail (SPEC §6). One page at a time (memory), FIFO.
// New pages arrive with status 'processing' (ingestImage) and are picked up from the store's 'add'
// event; pages restored by Undo keep their status, so finished pages are not processed again.
import { DETECT_SIDE, MAX_STORE_SIDE, THUMB_SIDE, JPEG_QUALITY_STORE, DETECTOR_WAIT_MS } from './config.js';
import { log } from './log.js';
import { store } from './store.js';
import * as detector from './detector.js';
import { getAutoCrop } from './settings.js';
import { imageDataFrom, imageDataToJpeg } from './image.js';
import { renderPage } from './render.js';
import { pickBestQuad, normalizeQuad, denormalizeQuad, outputSize, toArrays, isBlurry } from './geometry.js';

const queue = []; // [{pageId, detect, warp}]
let current = null; // pageId being processed
let running = false;
let idleWaiters = [];

export const isQueued = (pageId) => current === pageId || queue.some((j) => j.pageId === pageId);

// detect: run paper detection first (new pages). false: only apply the page's corners (crop editor).
// warp: false when only the filter changed (the warped image is reused).
export function enqueue(pageId, { detect = true, warp = true } = {}) {
  const queued = queue.find((j) => j.pageId === pageId);
  if (queued) {
    queued.detect &&= detect; // corners set by the user win over a pending detection
    queued.warp ||= warp;
  } else queue.push({ pageId, detect, warp });
  if (store.getPage(pageId)?.status !== 'processing') store.updatePage(pageId, { status: 'processing' });
  run();
}

async function run() {
  if (running) return;
  running = true;
  try {
    while (queue.length) {
      const job = queue.shift();
      if (!store.getPage(job.pageId)) continue; // deleted meanwhile
      current = job.pageId;
      await processPage(job.pageId, job);
    }
  } finally {
    current = null;
    running = false;
    idleWaiters.forEach((resolve) => resolve());
    idleWaiters = [];
  }
}

export const isIdle = () => !running && queue.length === 0;
// Export waits for this, so the PDF gets the straightened pages.
export const whenIdle = () => (isIdle() ? Promise.resolve() : new Promise((resolve) => idleWaiters.push(resolve)));

async function detectCorners(pageId) {
  const page = store.getPage(pageId);
  if (!(await detector.ready(DETECTOR_WAIT_MS))) {
    log.warn('process.noDetector', { state: detector.getState() });
    return;
  }
  const before = page.corners;
  const { imageData } = await imageDataFrom(page.original, DETECT_SIDE);
  const { width, height } = imageData;
  const started = performance.now();
  const { candidates, sharpness } = await detector.detect(imageData);
  const best = pickBestQuad(candidates, width, height);
  const blurry = isBlurry(sharpness);
  detector.reportScore(best ? Number(best.score.toFixed(3)) : null);
  log.info('process.detect', {
    ms: Math.round(performance.now() - started),
    candidates: candidates.length,
    score: best ? Number(best.score.toFixed(3)) : null,
    source: best?.source ?? null,
    sharpness: sharpness ?? null,
  });
  if (!store.getPage(pageId)) return;
  if (blurry) store.updatePage(pageId, { blurry: true });
  if (!best) return;
  const corners = normalizeQuad(best.quad, width, height);
  // The user may have set corners in the editor meanwhile: keep them.
  const unchanged = store.getPage(pageId).corners === before;
  store.updatePage(pageId, unchanged ? { corners, detectedCorners: corners } : { detectedCorners: corners });
}

// corners -> processed (warped JPEG); null corners -> no processed image.
async function applyCorners(pageId) {
  const page = store.getPage(pageId);
  const { corners } = page;
  if (!corners) {
    if (page.processed) store.updatePage(pageId, { processed: null });
    return true;
  }
  if (!(await detector.ready(DETECTOR_WAIT_MS))) throw new Error(`scanner ${detector.getState()}`);
  const { imageData } = await imageDataFrom(page.original, MAX_STORE_SIDE);
  const px = denormalizeQuad(corners, imageData.width, imageData.height);
  const size = outputSize(px);
  const started = performance.now();
  const warped = await detector.warp(imageData, toArrays(px), size.width, size.height);
  const processed = await imageDataToJpeg(warped, JPEG_QUALITY_STORE);
  log.info('process.warp', { ms: Math.round(performance.now() - started), width: size.width, height: size.height });
  if (store.getPage(pageId) !== page || page.corners !== corners) return false; // changed meanwhile
  store.updatePage(pageId, { processed });
  return true;
}

// filter -> filtered (JPEG of processed ?? original); 'original' -> no filtered image.
// Without the scanner the page stays unfiltered (it is still usable).
async function applyFilter(pageId) {
  const page = store.getPage(pageId);
  const { filter } = page;
  if (!filter || filter === 'original') {
    if (page.filtered) store.updatePage(pageId, { filtered: null });
    return true;
  }
  if (!(await detector.ready(DETECTOR_WAIT_MS))) {
    log.warn('process.noFilter', { state: detector.getState() });
    if (page.filtered) store.updatePage(pageId, { filtered: null });
    return true;
  }
  const source = page.processed ?? page.original;
  const { imageData } = await imageDataFrom(source, MAX_STORE_SIDE);
  const started = performance.now();
  const out = await detector.filter(imageData, filter);
  const filtered = await imageDataToJpeg(out, JPEG_QUALITY_STORE);
  log.info('process.filter', { filter, ms: Math.round(performance.now() - started) });
  const now = store.getPage(pageId);
  if (!now || now.filter !== filter || (now.processed ?? now.original) !== source) return false; // changed meanwhile
  store.updatePage(pageId, { filtered });
  return true;
}

async function processPage(pageId, { detect, warp = true }) {
  try {
    if (detect && getAutoCrop()) await detectCorners(pageId);
    if (!store.getPage(pageId)) return;
    if (warp && !(await applyCorners(pageId))) return; // a newer job for this page follows
    if (!store.getPage(pageId)) return;
    if (!(await applyFilter(pageId))) return;
    const page = store.getPage(pageId);
    if (!page) return;
    const rotation = page.rotation;
    const thumb = await renderPage(page, { maxSide: THUMB_SIDE, quality: 0.85 });
    if (store.getPage(pageId) !== page) return;
    const again = queue.some((j) => j.pageId === pageId);
    store.updatePage(pageId, { thumb, thumbRotation: rotation, status: again ? 'processing' : 'ready' });
  } catch (error) {
    log.error('process.failed', error);
    if (store.getPage(pageId)) store.updatePage(pageId, { status: 'error' });
  } finally {
    // Deleted while processing and restored by Undo before this job gave up: start over.
    const page = store.getPage(pageId);
    if (page?.status === 'processing' && !queue.some((j) => j.pageId === pageId)) {
      queue.push({ pageId, detect: !page.detectedCorners && !page.corners });
    }
  }
}

export function initProcessing() {
  store.subscribe(({ type, pageId }) => {
    if (type !== 'add') return;
    const page = store.getPage(pageId);
    // New pages, and pages deleted (and restored) before they were finished.
    if (page?.status === 'processing' && !isQueued(pageId)) enqueue(pageId, { detect: !page.detectedCorners && !page.corners });
  });
}
