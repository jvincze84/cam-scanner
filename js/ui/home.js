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

function tile(page, index) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'tile';
  button.dataset.pageId = page.id;
  button.setAttribute('aria-label', S.openPage(index + 1));
  const img = document.createElement('img');
  img.alt = '';
  img.src = thumbUrl(page);
  const rotation = pendingRotation(page);
  if (rotation) img.style.transform = `rotate(${rotation}deg)${rotation % 180 ? ' scale(0.7)' : ''}`;
  const number = document.createElement('span');
  number.className = 'tile-number';
  number.textContent = index + 1;
  button.append(img, number);
  button.onclick = () => router.show('page', { pageId: page.id });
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
  const pages = store.getPages();
  $('#doc-name').textContent = pages.length ? store.doc.name : S.appName;
  $('#empty').hidden = pages.length > 0;
  const grid = $('#grid');
  grid.hidden = pages.length === 0;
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
  $('#menu-diagnostics').onclick = () => router.show('diagnostics');
  const updateInstall = () => ($('#menu-install').hidden = !pwa.canInstall());
  pwa.onInstallChange(updateInstall);
  updateInstall();

  window.addEventListener('beforeunload', (e) => {
    if (!store.count() || pwa.isUnloadAllowed()) return;
    e.preventDefault();
    e.returnValue = '';
  });

  store.subscribe(render);
  router.register('home', { element: $('[data-screen="home"]'), onShow: render, onHide: () => setMenu(false) });
}
