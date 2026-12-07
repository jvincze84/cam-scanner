// Camera screen.
import { S } from '../strings.js';
import { log } from '../log.js';
import { store } from '../store.js';
import * as camera from '../camera.js';
import * as router from '../router.js';
import * as detector from '../detector.js';
import { ingestImage, imageDataFrom, releaseCanvas } from '../image.js';
import { pickBestQuad, emaQuad } from '../geometry.js';
import { getAutoCrop, getLiveOutline } from '../settings.js';
import { BLURRY_TOAST_MS, LIVE_DETECT_SIDE, LIVE_DETECT_INTERVAL_MS, LIVE_DETECT_MAX_INTERVAL_MS, LIVE_SLOW_MS, LIVE_MISSES_TO_HIDE, LIVE_EMA_ALPHA } from '../config.js';
import { $ } from './dom.js';
import { thumbUrl, releaseThumb } from './thumbs.js';
import { pickImages, pickSystemCamera } from './importer.js';
import { toast } from './toast.js';

let active = false;
let session = [];
let pending = 0;
let insertChain = Promise.resolve();
let torchOn = false;
// Live paper outline (SPEC §6.4). gen invalidates a running tick when the loop is stopped.
const live = { gen: 0, timer: null, interval: LIVE_DETECT_INTERVAL_MS, quad: null, misses: 0, canvas: null, warned: false };

const video = () => $('#video');
const overlay = () => $('#camera-overlay');

function hideOverlay() {
  overlay().setAttribute('hidden', ''); // an SVG element has no .hidden property
  live.quad = null;
  live.misses = 0;
}

function drawOverlay() {
  const v = video();
  const svg = overlay();
  const box = `0 0 ${v.videoWidth} ${v.videoHeight}`;
  if (svg.getAttribute('viewBox') !== box) svg.setAttribute('viewBox', box);
  $('polygon', svg).setAttribute('points', live.quad.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' '));
  svg.removeAttribute('hidden');
}

async function liveTick(gen) {
  const v = video();
  // Only while visible and idle: the processing queue goes first, a busy worker drops the frame.
  if (detector.getState() === 'ready' && !detector.isBusy() && camera.isRunning() && v.videoWidth && !document.hidden) {
    try {
      live.canvas ??= document.createElement('canvas');
      const { imageData, scale } = await imageDataFrom(v, LIVE_DETECT_SIDE, { canvas: live.canvas });
      const started = performance.now();
      const { candidates } = await detector.detect(imageData);
      const ms = performance.now() - started;
      if (gen !== live.gen) return;
      if (ms > LIVE_SLOW_MS && live.interval < LIVE_DETECT_MAX_INTERVAL_MS) {
        live.interval = Math.min(live.interval * 2, LIVE_DETECT_MAX_INTERVAL_MS);
        log.info('live.slow', { ms: Math.round(ms), interval: live.interval });
      }
      const best = pickBestQuad(candidates, imageData.width, imageData.height);
      if (best) {
        live.misses = 0;
        live.quad = emaQuad(live.quad, best.quad.map((p) => ({ x: p.x / scale, y: p.y / scale })), LIVE_EMA_ALPHA);
        drawOverlay();
      } else if (++live.misses >= LIVE_MISSES_TO_HIDE) hideOverlay();
    } catch (error) {
      if (!live.warned) log.warn('live.detect', error);
      live.warned = true;
    }
  }
  if (gen === live.gen) live.timer = setTimeout(() => liveTick(gen), live.interval);
}

function startLive() {
  stopLive();
  if (!getAutoCrop() || !getLiveOutline()) return; // off by default; the outline promises a crop
  const gen = live.gen;
  live.timer = setTimeout(() => liveTick(gen), live.interval);
}

function stopLive() {
  live.gen++;
  clearTimeout(live.timer);
  live.interval = LIVE_DETECT_INTERVAL_MS;
  hideOverlay();
  if (live.canvas) releaseCanvas(live.canvas);
  live.canvas = null;
}

function updateCounter() {
  const added = session.filter((id) => store.getPage(id));
  const total = added.length + pending;
  const done = $('#camera-thumb');
  done.hidden = total === 0;
  $('#camera-count').textContent = total;
  done.classList.toggle('busy', pending > 0);
  const last = store.getPage(added.at(-1));
  const img = $('img', done);
  if (last) img.src = thumbUrl(last);
  else img.removeAttribute('src');
}

function showMessage(text, { fallbacks = false } = {}) {
  $('#camera-message').hidden = !text;
  $('#camera-message-text').textContent = text ?? '';
  $('#camera-fallbacks').hidden = !fallbacks;
}

async function startCamera() {
  $('#shutter').disabled = true;
  $('#torch').hidden = true;
  torchOn = false;
  showMessage(S.cameraStarting);
  try {
    if (!(await camera.start(video()))) return;
    showMessage(null);
    $('#shutter').disabled = false;
    $('#torch').hidden = !camera.torchSupported();
    $('#torch').setAttribute('aria-pressed', 'false');
    if (active) startLive();
  } catch (error) {
    log.warn('camera.error', { kind: error.kind, message: error.message });
    const text = { denied: S.cameraDenied, notfound: S.cameraNotFound, insecure: S.cameraInsecure }[error.kind];
    showMessage(text ?? S.cameraOther, { fallbacks: true });
  }
}

function flash() {
  const el = $('#flash');
  el.classList.remove('run');
  void el.offsetWidth; // restart the animation
  el.classList.add('run');
}

// "Hold still" from the tap until the camera has the picture (takePhoto() takes 0.5–1 s on some
// phones; moving the phone meanwhile blurs the photo). The flash marks the end.
let capturing = 0;
function setCapturing(delta) {
  capturing += delta;
  $('#shutter').classList.toggle('capturing', capturing > 0);
  $('#camera-hold').hidden = capturing === 0;
}

function shoot() {
  pending++;
  updateCounter();
  const docId = store.doc.id;
  const mine = session;
  setCapturing(1);
  const taken = camera.capture().finally(() => setCapturing(-1));
  taken.then(flash, () => {});
  const data = taken.then(ingestImage);
  data.catch(() => {});
  // Pages are inserted in the order of the taps, even if processing finishes out of order.
  insertChain = insertChain.then(async () => {
    try {
      const page = await data;
      if (store.doc.id === docId) mine.push(store.addPage(page).id);
    } catch (error) {
      log.error('camera.capture.failed', error);
      toast(S.captureFailed);
    } finally {
      pending--;
      updateCounter();
    }
  });
}

const warned = new Set();
function warnBlurry(pageId) {
  const page = store.getPage(pageId);
  if (!page?.blurry || warned.has(pageId)) return;
  warned.add(pageId);
  toast(S.blurryShot(store.indexOf(pageId) + 1), {
    action: S.labelDelete,
    timeout: BLURRY_TOAST_MS,
    onAction: () => {
      if (store.removePage(pageId)) releaseThumb(pageId);
      updateCounter();
    },
  });
}

async function toggleTorch() {
  try {
    await camera.setTorch(!torchOn);
    torchOn = !torchOn;
    $('#torch').setAttribute('aria-pressed', String(torchOn));
  } catch (error) {
    log.warn('camera.torch', error);
  }
}

export function initCameraView() {
  $('#shutter').onclick = shoot;
  $('#torch').onclick = toggleTorch;
  $('#camera-close').onclick = router.back;
  $('#camera-done').onclick = router.back;
  $('#camera-thumb').onclick = router.back;
  $('#camera-system').onclick = () => pickSystemCamera(router.back);
  $('#camera-import').onclick = () => pickImages(router.back);
  $('#camera-retry').onclick = startCamera;

  document.addEventListener('visibilitychange', () => {
    if (!active) return;
    if (document.visibilityState === 'hidden') {
      stopLive();
      camera.stop();
    } else if (!camera.isRunning()) startCamera();
  });
  window.addEventListener('pagehide', camera.stop);
  // The corner thumbnail follows background processing; a shaken photo is reported right away.
  store.subscribe(({ type, pageId }) => {
    if (!active || type !== 'update' || !session.includes(pageId)) return;
    updateCounter();
    warnBlurry(pageId);
  });

  router.register('camera', {
    element: $('[data-screen="camera"]'),
    onShow() {
      active = true;
      session = [];
      updateCounter();
      startCamera();
    },
    onHide() {
      active = false;
      stopLive();
      if (pending === 0) return camera.stop();
      // Let photos already requested finish before the stream goes away.
      camera.pendingCaptures().then(() => {
        if (!active) camera.stop();
      });
    },
  });
}
