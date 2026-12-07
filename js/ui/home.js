// Document screen: page grid, header menu, bottom bar.
import { S } from '../strings.js';
import { store } from '../store.js';
import * as router from '../router.js';
import * as pwa from '../pwa.js';
import { $ } from './dom.js';
import { thumbUrl, pendingRotation, releaseAllThumbs } from './thumbs.js';
import { pickImages } from './importer.js';
import { confirmDialog } from './confirm.js';
import { hideToast } from './toast.js';
import { makeSortable } from './sortable.js';

let sortable;
let stale = false; // a structural change arrived during a drag

// Thumbnail, rotation and processing state of a tile; also used to update a tile in place.
function fillTile(button, page) {
  const img = button.querySelector('img');
  const url = thumbUrl(page);
  if (img.getAttribute('src') !== url) img.src = url;
  const rotation = pendingRotation(page);
  img.style.transform = rotation ? `rotate(${rotation}deg)${rotation % 180 ? ' scale(0.7)' : ''}` : '';
  button.classList.toggle('processing', page.status === 'processing');
  button.classList.toggle('failed', page.status === 'error');
  // Red: processing failed. Amber: the photo looks shaken (SPEC §6.6).
  const badge = button.querySelector('.tile-badge');
  const failed = page.status === 'error';
  badge.hidden = !failed && !page.blurry;
  badge.classList.toggle('warn', !failed && Boolean(page.blurry));
  badge.title = failed ? S.processingFailed : page.blurry ? S.blurryPage : '';
}

function tile(page, index) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'tile';
  button.dataset.pageId = page.id;
  button.setAttribute('aria-label', S.openPage(index + 1));
  const img = document.createElement('img');
  img.alt = '';
  const number = document.createElement('span');
  number.className = 'tile-number';
  number.textContent = index + 1;
  const badge = document.createElement('span');
  badge.className = 'tile-badge';
  badge.textContent = '!';
  button.append(img, number, badge);
  fillTile(button, page);
  button.onclick = () => sortable.isDragClick() || router.show('page', { pageId: page.id });
  return button;
}

function scanTile() {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'tile tile-add';
  button.textContent = S.scanTile;
  button.onclick = openCamera;
  return button;
}

const openCamera = () => router.show('camera');

function render() {
  // Rebuilding the grid would cancel a running drag: wait for its end.
  if (sortable.isDragging()) return (stale = true);
  stale = false;
  const pages = store.getPages();
  $('#doc-name').textContent = pages.length ? store.doc.name : S.appName;
  $('#empty').hidden = pages.length > 0;
  const grid = $('#grid');
  grid.hidden = pages.length === 0;
  $('#grid-hint').hidden = pages.length < 2;
  grid.replaceChildren(...(pages.length ? [...pages.map(tile), scanTile()] : []));
  $('#home-export').disabled = pages.length === 0;
  $('#menu-new').disabled = pages.length === 0;
}

const setMenu = (open) => {
  $('#menu').hidden = !open;
  $('#menu-button').setAttribute('aria-expanded', String(open));
};

async function newDocument() {
  const count = store.count();
  if (!count || !(await confirmDialog(S.newDocumentConfirm(count), { confirm: S.discard }))) return;
  hideToast();
  store.clear();
  releaseAllThumbs();
}

export function initHome() {
  sortable = makeSortable($('#grid'), {
    scroller: $('#grid').closest('.content'),
    onDrop: (pageId, index) => store.movePage(pageId, index - store.indexOf(pageId)),
    onEnd: () => stale && render(),
  });
  $('#home-scan').onclick = openCamera;
  $('#empty-scan').onclick = openCamera;
  $('#home-import').onclick = () => pickImages();
  $('#empty-import').onclick = () => pickImages();
  $('#home-export').onclick = () => router.show('export');

  $('#menu-button').onclick = (e) => {
    e.stopPropagation();
    setMenu($('#menu').hidden);
  };
  document.addEventListener('click', () => setMenu(false));
  $('#menu-new').onclick = newDocument;
  $('#menu-install').onclick = () => pwa.promptInstall();
  $('#empty-browse').onclick = () => router.show('uploads');
  $('#menu-uploads').onclick = () => router.show('uploads');
  $('#menu-diagnostics').onclick = () => router.show('diagnostics');
  $('#menu-settings').onclick = () => router.show('settings');
  const updateInstall = () => ($('#menu-install').hidden = !pwa.canInstall());
  pwa.onInstallChange(updateInstall);
  updateInstall();

  window.addEventListener('beforeunload', (e) => {
    if (!store.count() || pwa.isUnloadAllowed()) return;
    e.preventDefault();
    e.returnValue = '';
  });

  // Background processing updates pages often: patch the tile instead of rebuilding the grid.
  store.subscribe(({ type, pageId }) => {
    const button = (type === 'update' || type === 'rotate') && $(`#grid .tile[data-page-id="${pageId}"]`);
    if (button && store.getPage(pageId)) fillTile(button, store.getPage(pageId));
    else render();
  });
  router.register('home', { element: $('[data-screen="home"]'), onShow: render, onHide: () => {
    sortable.cancel();
    setMenu(false);
  } });
}
