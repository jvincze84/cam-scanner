// Page editor: preview (swipe to the next / previous page), filter, rotate, move, delete.
import { S } from '../strings.js';
import { PREVIEW_SIDE, UNDO_TIMEOUT_MS, SWIPE_SLOP_PX, SWIPE_DISTANCE, SWIPE_FLICK_PX, SWIPE_FLICK_MS } from '../config.js';
import { log } from '../log.js';
import { store } from '../store.js';
import { renderPage } from '../render.js';
import * as detector from '../detector.js';
import * as router from '../router.js';
import { $ } from './dom.js';
import { releaseThumb } from './thumbs.js';
import { toast } from './toast.js';
import { enqueue } from '../processing.js';

let pageId = null;
let previewUrl = null;
let shown = null; // {pageId, rotation, source} of the image on screen
let renderToken = 0;

const image = () => $('#preview');

function setPreview(url) {
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = url;
  if (url) image().src = url;
  else image().removeAttribute('src');
}

// Rotate the old preview with CSS until the new one is rendered.
function previewTransform(page) {
  const img = image();
  const delta = shown?.pageId === page.id ? (page.rotation - shown.rotation + 360) % 360 : 0;
  if (!delta) return (img.style.transform = '');
  const box = img.parentElement.getBoundingClientRect();
  const scale = delta % 180 && img.width && img.height ? Math.min(box.width / img.height, box.height / img.width, 1) : 1;
  img.style.transform = `rotate(${delta}deg) scale(${scale})`;
}

const sourceOf = (page) => page.filtered ?? page.processed ?? page.original;

async function renderPreview(page) {
  const token = ++renderToken;
  const { id, rotation } = page;
  const source = sourceOf(page);
  try {
    const blob = await renderPage(page, { maxSide: PREVIEW_SIDE });
    if (token !== renderToken) return;
    const url = URL.createObjectURL(blob);
    await new Promise((resolve) => {
      const probe = new Image();
      probe.onload = probe.onerror = resolve;
      probe.src = url;
    });
    if (token !== renderToken) return URL.revokeObjectURL(url);
    image().style.transform = '';
    setPreview(url);
    shown = { pageId: id, rotation, source };
    image().dataset.pageId = id;
    image().dataset.rotation = rotation;
  } catch (error) {
    log.error('preview.render', error);
    toast(S.unexpectedError);
  }
}

function updateCrop() {
  const state = detector.getState();
  const crop = $('#crop');
  crop.disabled = state === 'unavailable';
  crop.title = state === 'loading' || state === 'idle' ? S.scannerLoading : state === 'unavailable' ? S.cropUnavailable : '';
}

function updateStatus(page) {
  const status = $('#preview-status');
  const blurry = page.status === 'ready' && Boolean(page.blurry);
  status.hidden = page.status === 'ready' && !blurry;
  status.textContent = page.status === 'processing' ? S.processing : page.status === 'error' ? S.processingFailed : blurry ? S.blurryPage : '';
  status.classList.toggle('error', page.status === 'error');
  status.classList.toggle('warn', blurry);
}

function updateFilters(page) {
  for (const chip of document.querySelectorAll('#filters [data-filter]')) {
    chip.setAttribute('aria-pressed', String(chip.dataset.filter === (page.filter ?? 'original')));
  }
  $('#filter-all').disabled = store.count() < 2;
}

// The filtered image belongs to the old filter (SPEC §5 cache invalidation); the warp is reused.
function setFilter(id, filter) {
  const page = store.getPage(id);
  if (!page || page.filter === filter) return false;
  store.updatePage(id, { filter, filtered: null, status: 'processing' });
  enqueue(id, { detect: false, warp: false });
  return true;
}

function chooseFilter(filter) {
  if (setFilter(pageId, filter)) log.info('filter.set', filter);
}

function filterAll() {
  const filter = store.getPage(pageId)?.filter ?? 'original';
  let n = 0;
  for (const id of store.doc.pageIds) if (setFilter(id, filter)) n++;
  log.info('filter.all', { filter, pages: n });
  toast(S.filterAppliedAll(store.count()));
}

function updateBar() {
  const index = store.indexOf(pageId);
  const total = store.count();
  $('#page-title').textContent = S.pageOf(index + 1, total);
  $('#page-prev').disabled = index <= 0;
  $('#page-next').disabled = index >= total - 1;
  $('#move-back').disabled = index <= 0;
  $('#move-forward').disabled = index >= total - 1;
}

function go(delta) {
  const id = store.doc.pageIds[store.indexOf(pageId) + delta];
  if (id) router.replace('page', { pageId: id });
}

// Swipe on the preview: left = next page, right = previous. The image follows the finger (with
// resistance at the first / last page); a vertical drag is ignored. Uses the CSS `translate`
// property, so it does not interfere with the rotation preview (`transform`).
function initSwipe() {
  const box = $('[data-screen="page"] .preview-box');
  let swipe = null;
  const canGo = (dx) => Boolean(store.doc.pageIds[store.indexOf(pageId) + (dx < 0 ? 1 : -1)]);
  box.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || swipe) return;
    swipe = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), horizontal: null };
  });
  box.addEventListener('pointermove', (e) => {
    if (swipe?.id !== e.pointerId) return;
    const dx = e.clientX - swipe.x;
    const dy = e.clientY - swipe.y;
    if (swipe.horizontal === null && Math.hypot(dx, dy) > SWIPE_SLOP_PX) {
      swipe.horizontal = Math.abs(dx) > Math.abs(dy);
      if (swipe.horizontal) {
        box.setPointerCapture(e.pointerId);
        box.classList.add('swiping');
      }
    }
    if (swipe.horizontal) image().style.translate = `${canGo(dx) ? dx : dx / 4}px 0`;
  });
  const end = (e) => {
    if (swipe?.id !== e.pointerId) return;
    const { x, t, horizontal } = swipe;
    swipe = null;
    box.classList.remove('swiping');
    image().style.translate = '';
    if (!horizontal || e.type === 'pointercancel') return;
    const dx = e.clientX - x;
    const flick = Math.abs(dx) > SWIPE_FLICK_PX && performance.now() - t < SWIPE_FLICK_MS;
    if ((Math.abs(dx) > box.clientWidth * SWIPE_DISTANCE || flick) && canGo(dx)) go(dx < 0 ? 1 : -1);
  };
  box.addEventListener('dragstart', (e) => e.preventDefault()); // a mouse drag must not drag the <img>
  box.addEventListener('pointerup', end);
  box.addEventListener('pointercancel', end);
}

function rotate(delta) {
  store.rotatePage(pageId, delta);
  const page = store.getPage(pageId);
  previewTransform(page);
  renderPreview(page);
}

function remove() {
  const removed = store.removePage(pageId);
  if (!removed) return;
  const next = store.doc.pageIds[Math.min(removed.index, store.count() - 1)];
  if (next) router.replace('page', { pageId: next });
  else router.back();
  toast(S.pageDeleted, {
    action: S.undo,
    timeout: UNDO_TIMEOUT_MS,
    onAction: () => {
      // In the editor, show the page that came back.
      if (store.restorePage(removed) && router.current() === 'page') router.replace('page', { pageId: removed.page.id });
    },
    onClose: () => releaseThumb(removed.page.id),
  });
}

export function initPageEditor() {
  $('#page-back').onclick = router.back;
  $('#page-prev').onclick = () => go(-1);
  $('#page-next').onclick = () => go(1);
  initSwipe();
  $('#rotate-left').onclick = () => rotate(-90);
  $('#rotate-right').onclick = () => rotate(90);
  $('#move-back').onclick = () => store.movePage(pageId, -1);
  $('#move-forward').onclick = () => store.movePage(pageId, 1);
  $('#delete').onclick = remove;
  $('#crop').onclick = () => router.show('crop', { pageId });
  for (const chip of document.querySelectorAll('#filters [data-filter]')) chip.onclick = () => chooseFilter(chip.dataset.filter);
  $('#filter-all').onclick = filterAll;
  detector.onStateChange(updateCrop);

  store.subscribe(({ type, pageId: changed }) => {
    const page = store.getPage(pageId);
    if (router.current() !== 'page' || !page) return;
    updateBar();
    if (changed !== pageId) return;
    updateStatus(page);
    updateFilters(page);
    // Background processing finished (or the corners changed): show the new image.
    if (type === 'update' && shown?.pageId === pageId && shown.source !== sourceOf(page)) renderPreview(page);
  });

  router.register('page', {
    element: $('[data-screen="page"]'),
    onShow(params) {
      const page = store.getPage(params.pageId);
      if (!page) return queueMicrotask(() => router.replace('home'));
      pageId = page.id;
      if (shown?.pageId !== page.id) {
        setPreview(null);
        shown = null;
        image().style.transform = '';
      }
      updateBar();
      updateCrop();
      updateStatus(page);
      updateFilters(page);
      renderPreview(page);
    },
    onHide() {
      renderToken++;
      setPreview(null);
      shown = null;
    },
  });
}
