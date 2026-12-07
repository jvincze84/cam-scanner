// Export dialog: options -> progress -> Share / Download.
import { S } from '../strings.js';
import { log } from '../log.js';
import { store } from '../store.js';
import { buildPdf, PdfLibUnavailable } from '../pdf.js';
import { canShareFile, shareFile, download } from '../share.js';
import { uploadDocument, driveConfigured, driveCopy } from '../upload.js';
import { buildArchive } from '../archive.js';
import { isIdle, whenIdle } from '../processing.js';
import { makeFileName, sanitizeFileName, formatBytes, archiveName } from '../util.js';
import * as router from '../router.js';
import * as pwa from '../pwa.js';
import { $ } from './dom.js';
import { toast } from './toast.js';
import { driveLog } from './drive-log.js';

let result = null; // File
let token = 0;
let busy = false;
let serverName = null; // name on the server once uploaded
let action = null; // null | 'upload' | 'drive' (running)
let driveDone = false;
let driveAvailable = false; // Google Drive copy is configured on the server (drive/status.json)
let console_ = null; // the log view of the Drive copy

const dialog = () => $('#export-dialog');
const value = (name) => $(`input[name="${name}"]:checked`, dialog()).value;

// progress: 0..1 shows the bar (PDF creation, upload); null hides it.
function setState(state, text = '', progress = null) {
  dialog().dataset.state = state; // 'options' | 'busy' | 'done'
  $('#export-status').textContent = text;
  $('#export-status').hidden = !text;
  const bar = $('#export-progress');
  bar.hidden = progress === null;
  if (progress !== null) bar.value = Math.max(0, Math.min(1, progress));
  $('#export-create').hidden = state === 'done';
  $('#export-create').disabled = state === 'busy';
  $('#export-download').hidden = state !== 'done';
  $('#export-share').hidden = state !== 'done' || !canShareFile(result);
  $('#export-upload').hidden = state !== 'done';
  $('#export-upload').disabled = action !== null || serverName !== null;
  showDriveButton(state);
  $('#export-drive').disabled = action !== null || driveDone;
  for (const field of dialog().querySelectorAll('fieldset')) field.disabled = state === 'busy';
}

function showDriveButton(state = dialog().dataset.state) {
  $('#export-drive').hidden = state !== 'done' || !driveAvailable;
}

// Any option change invalidates a finished PDF.
function reset() {
  token++;
  busy = false;
  result = null;
  serverName = null;
  action = null;
  driveDone = false;
  console_?.clear();
  setState('options');
}

async function create() {
  if (busy) return;
  busy = true;
  const mine = ++token;
  const fileName = sanitizeFileName($('#export-name').value, makeFileName().replace(/\.pdf$/, ''));
  try {
    if (!isIdle()) {
      setState('busy', S.processing); // pages still being straightened
      await whenIdle();
      if (mine !== token) return;
    }
    setState('busy', S.creating(1, store.count()), 0);
    const blob = await buildPdf(store.getPages(), {
      pageSize: value('pageSize'),
      preset: value('quality'),
      name: fileName.replace(/\.pdf$/i, ''),
      onProgress: (n, total) => mine === token && setState('busy', S.creating(n, total), (n - 1) / total),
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

// "Upload" (kind 'upload') and "Save to Google Drive" (kind 'drive'): the second one first puts
// the PDF on the server, if it is not there yet, and then copies that one file to the Drive.
// It shows a log view of what happens.
async function send(kind) {
  const mine = token;
  const file = result;
  action = kind;
  const onProgress = (loaded, total) => {
    if (mine !== token) return;
    const fraction = total ? loaded / total : 0;
    setState('done', S.uploading(Math.round(fraction * 100), formatBytes(total)), fraction);
  };
  const line = (text) => mine === token && kind === 'drive' && console_.add(text);
  let message;
  try {
    if (!serverName) {
      // The PDF goes with the editable copy of the document (SPEC §7.4).
      const zip = await buildArchive(store.getPages(), { name: store.doc.name });
      line(S.driveLogUploading(file.name, archiveName(file.name)));
      setState('done', S.uploading(0, formatBytes(file.size + zip.size)), 0);
      const name = await uploadDocument(file, zip, { onProgress });
      if (mine === token) serverName = name;
      line(S.driveLogUploaded(name, archiveName(name)));
    }
    const name = serverName ?? file.name;
    message = S.uploaded(name, archiveName(name));
    if (kind === 'drive' && mine === token) {
      setState('done', S.driveCopying(name));
      const outcome = await driveCopy(name, line);
      if (outcome.ok) {
        driveDone = mine === token;
        message = S.driveSaved(name);
      } else message = S.driveFailed(name, outcome.reason);
      line(outcome.ok ? 'Done.' : `Failed: ${outcome.reason}`);
    }
  } catch (error) {
    message = uploadMessage(error);
    line(message);
    if (error.kind === 'auth') pwa.probe({ force: true });
  }
  if (mine === token) action = null;
  // The dialog may have been closed meanwhile.
  if (mine === token) setState('done', message);
  else toast(message);
}

async function checkDrive() {
  try {
    driveAvailable = await driveConfigured();
  } catch {
    driveAvailable = false;
  }
  showDriveButton();
}

export function initExportDialog() {
  console_ = driveLog($('#export-log'));
  $('#export-form').addEventListener('submit', (e) => {
    e.preventDefault();
    create();
  });
  $('#export-form').addEventListener('input', reset);
  $('#export-close').onclick = router.back;
  $('#export-upload').onclick = () => send('upload');
  $('#export-drive').onclick = () => send('drive');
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
      $('#export-name').value = store.doc.fileName ?? makeFileName(new Date());
      reset();
      dialog().showModal();
      checkDrive();
    },
    onHide() {
      reset();
      if (dialog().open) dialog().close();
    },
  });
}
