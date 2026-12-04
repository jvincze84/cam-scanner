// Page editor: preview, rotate, move, delete.
import { S } from '../strings.js';
import { PREVIEW_SIDE, UNDO_TIMEOUT_MS } from '../config.js';
import { log } from '../log.js';
import { store } from '../store.js';
import { renderPage } from '../render.js';
import * as router from '../router.js';
import { $ } from './dom.js';
import { releaseThumb } from './thumbs.js';
import { toast } from './toast.js';

let pageId = null;
let previewUrl = null;
let shown = null; // {pageId, rotation} of the image on screen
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

async function renderPreview(page) {
  const token = ++renderToken;
  const { id, rotation } = page;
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
    shown = { pageId: id, rotation };
    image().dataset.pageId = id;
    image().dataset.rotation = rotation;
  } catch (error) {
    log.error('preview.render', error);
    toast(S.unexpectedError);
  }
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
  $('#rotate-left').onclick = () => rotate(-90);
  $('#rotate-right').onclick = () => rotate(90);
  $('#move-back').onclick = () => store.movePage(pageId, -1);
  $('#move-forward').onclick = () => store.movePage(pageId, 1);
  $('#delete').onclick = remove;

  store.subscribe(() => {
    if (router.current() === 'page' && store.getPage(pageId)) updateBar();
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
      renderPreview(page);
    },
    onHide() {
      renderToken++;
      setPreview(null);
      shown = null;
    },
  });
}
