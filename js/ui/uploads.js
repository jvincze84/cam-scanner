// "Uploaded files" screen: list the PDFs on the server, download and delete them, and import
// the editable copy (ZIP, SPEC §7.4) of a document to work on it again.
import { S } from '../strings.js';
import { log } from '../log.js';
import { listUploads, fetchUpload, deleteUpload, driveConfigured, driveSyncAll } from '../upload.js';
import { download } from '../share.js';
import { formatBytes, formatDateTime } from '../util.js';
import * as router from '../router.js';
import * as pwa from '../pwa.js';
import { $ } from './dom.js';
import { toast } from './toast.js';
import { confirmDialog } from './confirm.js';
import { openArchive } from './importer.js';
import { ArchiveError } from '../archive.js';
import { store } from '../store.js';
import { driveLog } from './drive-log.js';

let token = 0;
let syncLog = null;
let syncing = false;

function message(error) {
  if (error.kind === 'auth') {
    pwa.probe({ force: true });
    return S.filesAuth;
  }
  if (error.kind === 'offline') return S.filesOffline;
  if (error.kind === 'missing') return S.filesMissing;
  if (!error.kind) log.error('files', error);
  return S.filesFailed;
}

function status(text) {
  $('#files-status').textContent = text;
  $('#files-status').hidden = !text;
}

async function save(file, button) {
  button.disabled = true;
  button.textContent = S.downloading;
  try {
    download(await fetchUpload(file.name), file.name);
  } catch (error) {
    toast(message(error));
  } finally {
    button.disabled = false;
    button.textContent = S.download;
  }
}

// Deletes the row's files: the PDF and its editable copy (or a ZIP alone).
async function remove(file, item, button) {
  const both = file.zip && file.zip.name !== file.name;
  const question = both ? S.deleteDocConfirm(file.name, file.zip.name) : S.deleteFileConfirm(file.name);
  if (!(await confirmDialog(question, { confirm: S.labelDelete }))) return;
  button.disabled = true;
  try {
    for (const name of both ? [file.name, file.zip.name] : [file.name]) {
      try {
        await deleteUpload(name);
      } catch (error) {
        if (error.kind !== 'missing') throw error; // already gone: fine
      }
    }
    toast(S.fileDeleted);
  } catch (error) {
    toast(message(error));
    button.disabled = false;
    return;
  }
  item.remove();
  if (!$('#files').children.length) status(S.filesEmpty);
}

// Progress of an import inside its row: status text + bar. The download is the first
// DOWNLOAD_SHARE of the bar, preparing the pages the rest.
const DOWNLOAD_SHARE = 0.7;

function progressView(item) {
  const text = document.createElement('span');
  text.className = 'file-progress-text';
  text.setAttribute('role', 'status');
  const bar = document.createElement('progress');
  bar.className = 'progress';
  bar.max = 1;
  bar.value = 0;
  item.append(text, bar);
  return {
    set(label, fraction) {
      text.textContent = label;
      bar.value = Math.max(0, Math.min(1, fraction));
    },
    remove() {
      text.remove();
      bar.remove();
    },
  };
}

let importing = false;

// Import: the document of the ZIP replaces the current one (after a question if it has pages).
async function open(file, item, button) {
  if (importing) return;
  const count = store.count();
  if (count && !(await confirmDialog(S.openArchiveConfirm(count, file.zip.name), { confirm: S.discard }))) return;
  importing = true;
  button.disabled = true;
  button.textContent = S.openingArchive;
  const progress = progressView(item);
  progress.set(S.archiveDownloading(0, formatBytes(file.zip.size)), 0);
  try {
    const blob = await fetchUpload(file.zip.name, {
      sizeHint: file.zip.size,
      onProgress: (loaded, total) => {
        const fraction = total ? loaded / total : 0;
        progress.set(S.archiveDownloading(Math.round(fraction * 100), total ? formatBytes(total) : ''), fraction * DOWNLOAD_SHARE);
      },
    });
    const pdfName = file.zip.name.replace(/\.zip$/i, '.pdf');
    const pages = await openArchive(blob, pdfName, {
      onProgress: (n, total) => progress.set(S.archivePreparing(n, total), DOWNLOAD_SHARE + ((n - 1) / total) * (1 - DOWNLOAD_SHARE)),
    });
    progress.set(S.archivePreparing(pages, pages), 1);
    if (router.current() === 'uploads') router.back(); // the user may have left the screen meanwhile
    toast(S.archiveOpened(pages, file.zip.name));
  } catch (error) {
    if (error instanceof ArchiveError) {
      log.warn('archive.broken', { message: error.message });
      toast(S.archiveBroken(error.message));
    } else toast(message(error));
  } finally {
    importing = false;
    progress.remove();
    button.disabled = false;
    button.textContent = S.openArchive;
  }
}

function actionButton(label, className = '') {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `button ${className}`.trim();
  button.textContent = label;
  return button;
}

function row(file) {
  const item = document.createElement('li');
  const text = document.createElement('div');
  const name = document.createElement('span');
  name.className = 'file-name';
  name.textContent = file.name;
  const details = document.createElement('span');
  details.className = 'file-details';
  details.textContent = [formatDateTime(file.date), formatBytes(file.size), file.zip && file.zip.name !== file.name ? S.editable : ''].filter(Boolean).join(' · ');
  text.append(name, details);
  const actions = document.createElement('div');
  actions.className = 'file-actions';
  const erase = actionButton(S.labelDelete, 'danger-text');
  erase.onclick = () => remove(file, item, erase);
  actions.append(erase);
  if (file.zip) {
    const edit = actionButton(S.openArchive);
    edit.onclick = () => open(file, item, edit);
    actions.append(edit);
  }
  if (!/\.zip$/i.test(file.name)) {
    const get = actionButton(S.download);
    get.onclick = () => save(file, get);
    actions.append(get);
  }
  item.append(text, actions);
  return item;
}

function syncStatus(text) {
  $('#files-sync-status').textContent = text;
  $('#files-sync-status').hidden = !text;
}

// "Copy all to Google Drive": every uploaded PDF that is not on the Drive yet; the log is shown.
async function syncAll() {
  if (syncing) return;
  syncing = true;
  $('#files-sync').disabled = true;
  syncLog.clear();
  syncStatus(S.driveSyncing);
  let text;
  try {
    const outcome = await driveSyncAll(syncLog.add);
    text = outcome.ok ? S.driveSyncDone : S.driveSyncFailed(outcome.reason);
    syncLog.add(outcome.ok ? 'Done.' : `Failed: ${outcome.reason}`);
  } catch (error) {
    text = message(error);
    syncLog.add(text);
  }
  syncStatus(text);
  syncing = false;
  $('#files-sync').disabled = false;
}

async function showDrive() {
  let on = false;
  try {
    on = await driveConfigured();
  } catch {
    // the button just stays away
  }
  $('#files-drive').hidden = !on;
}

async function load() {
  const mine = ++token;
  $('#files').replaceChildren();
  status(S.filesLoading);
  try {
    const files = await listUploads();
    if (mine !== token) return;
    $('#files').replaceChildren(...files.map(row));
    status(files.length ? '' : S.filesEmpty);
  } catch (error) {
    if (mine === token) status(message(error));
  }
}

export function initUploads() {
  $('#files-back').onclick = router.back;
  $('#files-refresh').onclick = load;
  syncLog = driveLog($('#files-log'));
  $('#files-sync').onclick = syncAll;
  router.register('uploads', {
    element: $('[data-screen="uploads"]'),
    onShow() {
      showDrive();
      load();
    },
    onHide: () => token++,
  });
}
