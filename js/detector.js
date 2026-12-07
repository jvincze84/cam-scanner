// Promise-based client for detect-worker.js (OpenCV). Loads lazily after app start;
// if loading fails (network, memory, expired session) the app keeps working without it.
import { DETECTOR_START_DELAY_MS, DETECTOR_LOAD_TIMEOUT_MS, DETECT_TIMEOUT_MS, WARP_TIMEOUT_MS } from './config.js';
import { log } from './log.js';
import * as pwa from './pwa.js';

let worker = null;
let state = 'idle'; // idle | loading | ready | unavailable
let nextId = 1;
let loadTimer = null;
let loadStarted = 0;
let unloading = false;
window.addEventListener('pagehide', () => (unloading = true));
window.addEventListener('pageshow', () => (unloading = false));
const pending = new Map(); // id -> {resolve, reject, timer, type}
const listeners = new Set();
const info = { loadMs: null, error: null, lastDetectMs: null, lastWarpMs: null, lastFilterMs: null, lastScore: null, detects: 0, warps: 0, filters: 0 };

function setState(next) {
  if (state === next) return;
  state = next;
  listeners.forEach((l) => l(state));
}

export const getState = () => state;
export const isBusy = () => pending.size > 0;
export const getInfo = () => ({ state, ...info, pending: pending.size });
export function onStateChange(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
// The processing queue reports the score it chose (Diagnostics).
export const reportScore = (score) => (info.lastScore = score);

function rejectAll(message) {
  for (const { reject, timer } of pending.values()) {
    clearTimeout(timer);
    reject(new Error(message));
  }
  pending.clear();
}

function fail(message) {
  clearTimeout(loadTimer);
  info.error = message;
  // A reload / navigation aborts the load: not worth an error.
  if (unloading) log.info('detector.aborted', { message });
  else log.error('detector.unavailable', { message });
  worker?.terminate();
  worker = null;
  rejectAll(`scanner unavailable: ${message}`);
  setState('unavailable');
  if (!unloading) pwa.probe({ force: true }).catch(() => {}); // an expired session shows its banner
}

function onMessage({ data }) {
  if (data.type === 'ready') {
    clearTimeout(loadTimer);
    info.loadMs = Math.round(performance.now() - loadStarted);
    info.error = null;
    log.info('detector.ready', { ms: info.loadMs, workerMs: data.loadMs });
    setState('ready');
    return;
  }
  if (data.type === 'loadError') return fail(data.message);
  const request = pending.get(data.id);
  if (!request) return; // timed out meanwhile
  pending.delete(data.id);
  clearTimeout(request.timer);
  if (data.ok) request.resolve(data.result);
  else request.reject(new Error(data.error));
}

export function init() {
  if (worker || state === 'ready') return;
  loadStarted = performance.now();
  info.error = null;
  setState('loading');
  log.info('detector.loading');
  try {
    worker = new Worker('js/detect-worker.js');
  } catch (error) {
    return fail(`${error.name}: ${error.message}`);
  }
  worker.onmessage = onMessage;
  worker.onerror = (e) => {
    e.preventDefault();
    fail(e.message || 'worker error');
  };
  loadTimer = setTimeout(() => state === 'loading' && fail('load timeout'), DETECTOR_LOAD_TIMEOUT_MS);
}

// Starts loading when the app is idle, not on the first photo.
export function scheduleInit(delay = DETECTOR_START_DELAY_MS) {
  setTimeout(() => {
    if (window.requestIdleCallback) requestIdleCallback(init, { timeout: 2000 });
    else init();
  }, delay);
}

// Settings → Retry.
export function restart() {
  clearTimeout(loadTimer);
  worker?.terminate();
  worker = null;
  rejectAll('scanner restarted');
  setState('idle');
  init();
}

// Resolves true when ready, false when unavailable or after timeoutMs.
export function ready(timeoutMs = DETECTOR_LOAD_TIMEOUT_MS) {
  if (state === 'idle') init();
  if (state === 'ready') return Promise.resolve(true);
  if (state === 'unavailable') return Promise.resolve(false);
  return new Promise((resolve) => {
    const finish = (value) => {
      clearTimeout(timer);
      off();
      resolve(value);
    };
    const timer = setTimeout(() => finish(false), timeoutMs);
    const off = onStateChange((s) => (s === 'ready' || s === 'unavailable') && finish(s === 'ready'));
  });
}

function request(type, payload, transfer, timeoutMs) {
  if (state !== 'ready' || !worker) return Promise.reject(new Error(`scanner ${state}`));
  const id = nextId++;
  const started = performance.now();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      log.warn('detector.timeout', { type, ms: timeoutMs });
      reject(new Error(`${type} timeout`));
    }, timeoutMs);
    pending.set(id, { resolve, reject, timer, type });
    worker.postMessage({ id, type, ...payload }, transfer);
  }).finally(() => {
    const ms = Math.round(performance.now() - started);
    if (type === 'detect') (info.lastDetectMs = ms), info.detects++;
    else if (type === 'warp') (info.lastWarpMs = ms), info.warps++;
    else (info.lastFilterMs = ms), info.filters++;
  });
}

// ImageData (its buffer is transferred) -> {candidates}
// debug: the worker also returns its intermediate maps (repro tool).
export const detect = (image, { debug = false } = {}) => request('detect', { image, debug }, [image.data.buffer], DETECT_TIMEOUT_MS);

// Full-resolution ImageData, pixel corners [[x,y]×4] -> straightened ImageData
export const warp = (image, corners, outW, outH) =>
  request('warp', { image, corners, outW, outH }, [image.data.buffer], WARP_TIMEOUT_MS);
// filter: 'enhance' | 'gray' | 'bw' (SPEC §6.6).
export const filter = (image, name) => request('filter', { image, filter: name }, [image.data.buffer], WARP_TIMEOUT_MS);
