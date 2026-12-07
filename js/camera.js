// getUserMedia, still capture, torch.
import { JPEG_QUALITY_STORE, TAKE_PHOTO_TIMEOUT_MS } from './config.js';
import { createCanvas, releaseCanvas, canvasToJpeg } from './image.js';
import { log } from './log.js';

export class CameraError extends Error {
  constructor(kind, cause) {
    super(cause?.message ?? kind);
    this.name = 'CameraError';
    this.kind = kind; // 'denied' | 'notfound' | 'insecure' | 'other'
  }
}

let stream = null;
let video = null;
let imageCapture = null;
let generation = 0;
let captureQueue = Promise.resolve();
const info = { settings: null, capabilities: null, focusMode: null, capturePath: null, captureMs: null, photoSize: null };

const CONSTRAINTS = [
  { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } },
  { facingMode: 'environment' },
  true,
];

function toCameraError(error) {
  if (error?.name === 'NotAllowedError' || error?.name === 'SecurityError') return new CameraError('denied', error);
  if (error?.name === 'NotFoundError') return new CameraError('notfound', error);
  return new CameraError('other', error);
}

async function openStream() {
  let lastError;
  for (const constraints of CONSTRAINTS) {
    try {
      return await navigator.mediaDevices.getUserMedia({ audio: false, video: constraints });
    } catch (error) {
      lastError = error;
      if (error?.name !== 'OverconstrainedError') break;
    }
  }
  throw toCameraError(lastError);
}

// Resolves to false if stop() was called while starting.
export async function start(videoElement) {
  stop();
  const mine = generation;
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) throw new CameraError('insecure');
  const opened = await openStream();
  if (mine !== generation) {
    opened.getTracks().forEach((t) => t.stop());
    return false;
  }
  stream = opened;
  video = videoElement;
  video.srcObject = stream;
  try {
    await video.play();
  } catch (error) {
    if (mine !== generation) return false;
    log.warn('camera.play', error);
  }
  if (mine !== generation) return false;
  const track = stream.getVideoTracks()[0];
  info.settings = track.getSettings?.() ?? null;
  info.capabilities = track.getCapabilities?.() ?? null;
  await setContinuousFocus(track);
  if (mine !== generation) return false;
  imageCapture = 'ImageCapture' in window ? new ImageCapture(track) : null;
  log.info('camera.start', {
    width: info.settings?.width,
    height: info.settings?.height,
    facingMode: info.settings?.facingMode,
    imageCapture: Boolean(imageCapture),
  });
  return true;
}

// Some Android cameras start in a fixed-focus mode: ask for continuous autofocus when offered.
async function setContinuousFocus(track) {
  const modes = info.capabilities?.focusMode;
  info.focusMode = track.getSettings?.().focusMode ?? null;
  if (!Array.isArray(modes) || !modes.includes('continuous') || info.focusMode === 'continuous') return;
  try {
    await track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] });
    info.focusMode = track.getSettings?.().focusMode ?? 'continuous';
  } catch (error) {
    log.warn('camera.focus', error);
  }
}

export function stop() {
  generation++;
  if (stream) {
    stream.getTracks().forEach((t) => t.stop());
    log.info('camera.stop');
  }
  if (video) video.srcObject = null;
  stream = null;
  video = null;
  imageCapture = null;
}

export const isRunning = () => Boolean(stream);

export function torchSupported() {
  return Boolean(stream?.getVideoTracks()[0]?.getCapabilities?.().torch);
}

export async function setTorch(on) {
  await stream?.getVideoTracks()[0]?.applyConstraints({ advanced: [{ torch: on }] });
}

async function frameToBlob(element) {
  if (!element?.videoWidth) throw new Error('No video frame available');
  const canvas = createCanvas(element.videoWidth, element.videoHeight);
  try {
    canvas.getContext('2d').drawImage(element, 0, 0);
    return await canvasToJpeg(canvas, JPEG_QUALITY_STORE);
  } finally {
    releaseCanvas(canvas);
  }
}

function withTimeout(promise, ms) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`timeout after ${ms} ms`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

// Mean absolute difference (0..255) of two consecutive tiny grey frames: how much the picture moves.
// No waiting before the shot: a "steady shutter" (D28) always ran into its 0.8 s limit on a real
// phone (the preview's noise counts as motion), and the extra delay made people move (D32).
async function takeOne() {
  const started = performance.now();
  let blob = null;
  let path = 'imagecapture';
  if (imageCapture) {
    try {
      blob = await withTimeout(imageCapture.takePhoto(), TAKE_PHOTO_TIMEOUT_MS);
    } catch (error) {
      log.warn('camera.takePhoto', error);
    }
  }
  if (!blob?.size) {
    path = 'canvas';
    blob = await frameToBlob(video);
  }
  info.capturePath = path;
  info.captureMs = Math.round(performance.now() - started);
  info.photoSize = blob.size;
  log.info('camera.capture', { path, ms: info.captureMs, bytes: blob.size });
  return blob;
}

// Captures are serialized: concurrent takePhoto() calls fail on some devices.
// Resolves with the photo Blob as soon as the picture is taken.
export function capture() {
  const result = captureQueue.then(takeOne);
  captureQueue = result.catch(() => {});
  return result;
}

export const pendingCaptures = () => captureQueue;

export const getInfo = () => ({ ...info, running: isRunning() });
