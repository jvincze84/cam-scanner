// Camera screen.
import { S } from '../strings.js';
import { log } from '../log.js';
import { store } from '../store.js';
import * as camera from '../camera.js';
import * as router from '../router.js';
import { ingestImage } from '../image.js';
import { $ } from './dom.js';
import { thumbUrl } from './thumbs.js';
import { pickImages, pickSystemCamera } from './importer.js';
import { toast } from './toast.js';

let active = false;
let session = [];
let pending = 0;
let insertChain = Promise.resolve();
let torchOn = false;

const video = () => $('#video');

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

function shoot() {
  flash();
  pending++;
  updateCounter();
  const docId = store.doc.id;
  const mine = session;
  const data = camera.capture().then(ingestImage);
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
    if (document.visibilityState === 'hidden') camera.stop();
    else if (!camera.isRunning()) startCamera();
  });
  window.addEventListener('pagehide', camera.stop);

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
      if (pending === 0) return camera.stop();
      // Let photos already requested finish before the stream goes away.
      camera.pendingCaptures().then(() => {
        if (!active) camera.stop();
      });
    },
  });
}
