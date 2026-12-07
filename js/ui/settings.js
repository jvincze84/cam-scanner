// Settings dialog: auto crop, live outline, filter for new pages, scanner (detector) state + Retry.
import { S } from '../strings.js';
import { log } from '../log.js';
import * as detector from '../detector.js';
import { getAutoCrop, setAutoCrop, getLiveOutline, setLiveOutline, getDefaultFilter, setDefaultFilter } from '../settings.js';
import * as router from '../router.js';
import { $ } from './dom.js';

const dialog = () => $('#settings-dialog');

export function scannerStateText() {
  const { state, loadMs } = detector.getInfo();
  if (state === 'ready') return S.scannerReady(loadMs);
  if (state === 'loading') return S.scannerLoading;
  if (state === 'unavailable') return S.scannerUnavailable;
  return S.scannerIdle;
}

function update() {
  $('#scanner-state').textContent = scannerStateText();
  $('#scanner-state').dataset.state = detector.getState();
  $('#scanner-retry').hidden = detector.getState() !== 'unavailable';
}

export function initSettings() {
  $('#setting-autocrop').addEventListener('change', (e) => {
    setAutoCrop(e.target.checked);
    log.info('settings.autoCrop', e.target.checked);
    if (e.target.checked) detector.init(); // no-op when already loaded
  });
  $('#setting-liveoutline').addEventListener('change', (e) => {
    setLiveOutline(e.target.checked);
    log.info('settings.liveOutline', e.target.checked);
  });
  $('#setting-filter').addEventListener('change', (e) => {
    setDefaultFilter(e.target.value);
    log.info('settings.filter', e.target.value);
    if (e.target.value !== 'original') detector.init(); // filters need the scanner
  });
  $('#settings-form').addEventListener('submit', (e) => e.preventDefault());
  $('#settings-close').onclick = router.back;
  $('#scanner-retry').onclick = () => detector.restart();
  detector.onStateChange(update);
  dialog().addEventListener('cancel', (e) => {
    e.preventDefault();
    router.back();
  });
  dialog().addEventListener('close', () => {
    if (router.current() === 'settings') router.back();
  });
  router.register('settings', {
    modal: true,
    onShow() {
      $('#setting-autocrop').checked = getAutoCrop();
      $('#setting-liveoutline').checked = getLiveOutline();
      $('#setting-filter').value = getDefaultFilter();
      update();
      dialog().showModal();
    },
    onHide() {
      if (dialog().open) dialog().close();
    },
  });
}
