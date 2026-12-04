// Export dialog: options -> progress -> Share / Download.
import { S } from '../strings.js';
import { log } from '../log.js';
import { store } from '../store.js';
import { buildPdf, PdfLibUnavailable } from '../pdf.js';
import { canShareFile, shareFile, download } from '../share.js';
import { uploadFile } from '../upload.js';
import { makeFileName, sanitizeFileName, formatBytes } from '../util.js';
import * as router from '../router.js';
import * as pwa from '../pwa.js';
import { $ } from './dom.js';
import { toast } from './toast.js';

let result = null; // File
let token = 0;
let busy = false;
let uploadState = null; // null | 'busy' | 'done'

const dialog = () => $('#export-dialog');
const value = (name) => $(`input[name="${name}"]:checked`, dialog()).value;

function setState(state, text = '') {
  dialog().dataset.state = state; // 'options' | 'busy' | 'done'
  $('#export-status').textContent = text;
  $('#export-status').hidden = !text;
  $('#export-create').hidden = state === 'done';
  $('#export-create').disabled = state === 'busy';
  $('#export-download').hidden = state !== 'done';
  $('#export-share').hidden = state !== 'done' || !canShareFile(result);
  $('#export-upload').hidden = state !== 'done';
  $('#export-upload').disabled = uploadState !== null;
  for (const field of dialog().querySelectorAll('fieldset')) field.disabled = state === 'busy';
}

// Any option change invalidates a finished PDF.
function reset() {
  token++;
  busy = false;
  result = null;
  uploadState = null;
  setState('options');
}

async function create() {
  if (busy) return;
  busy = true;
  const mine = ++token;
  const fileName = sanitizeFileName($('#export-name').value, makeFileName().replace(/\.pdf$/, ''));
  setState('busy', S.creating(1, store.count()));
  try {
    const blob = await buildPdf(store.getPages(), {
      pageSize: value('pageSize'),
      preset: value('quality'),
      name: fileName.replace(/\.pdf$/i, ''),
      onProgress: (n, total) => mine === token && setState('busy', S.creating(n, total)),
      isCancelled: () => mine !== token,
    });
    if (mine !== token) return;
    result = new File([blob], fileName, { type: 'application/pdf' });
    setState('done', S.pdfReady(store.count(), formatBytes(blob.size)));
  } catch (error) {
    log.error('export.failed', error);
    if (mine !== token) return;
    if (error instanceof PdfLibUnavailable) {
      setState('options', S.exportUnavailable);
      pwa.probe({ force: true });
    } else setState('options', S.exportFailed);
  } finally {
    if (mine === token) busy = false;
  }
}

function uploadMessage(error) {
  if (error.kind === 'auth') return S.uploadAuth;
  if (error.kind === 'offline') return S.uploadOffline;
  if (error.kind === 'too-large') return S.uploadTooLarge;
  return S.uploadFailed(error.status);
}

async function upload() {
  const mine = token;
  const file = result;
  uploadState = 'busy';
  setState('done', S.uploading);
  let message;
  try {
    message = S.uploaded(await uploadFile(file));
    if (mine === token) uploadState = 'done';
  } catch (error) {
    message = uploadMessage(error);
    if (mine === token) uploadState = null;
    if (error.kind === 'auth') pwa.probe({ force: true });
  }
  // The dialog may have been closed meanwhile.
  if (mine === token) setState('done', message);
  else toast(message);
}

export function initExportDialog() {
  $('#export-form').addEventListener('submit', (e) => {
    e.preventDefault();
    create();
  });
  $('#export-form').addEventListener('input', reset);
  $('#export-close').onclick = router.back;
  $('#export-upload').onclick = upload;
  $('#export-download').onclick = () => download(result, result.name);
  $('#export-share').onclick = () => shareFile(result, result.name.replace(/\.pdf$/i, '')).catch(() => toast(S.shareFailed));
  dialog().addEventListener('cancel', (e) => {
    e.preventDefault();
    router.back();
  });
  dialog().addEventListener('close', () => {
    if (router.current() === 'export') router.back();
  });

  router.register('export', {
    modal: true,
    onShow() {
      if (!store.count()) return queueMicrotask(router.back);
      $('#export-name').value = makeFileName(new Date());
      reset();
      dialog().showModal();
    },
    onHide() {
      reset();
      if (dialog().open) dialog().close();
    },
  });
}
