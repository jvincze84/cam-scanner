// "Uploaded files" screen: list the PDFs on the server, download and delete them.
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

async function remove(file, item, button) {
  if (!(await confirmDialog(S.deleteFileConfirm(file.name), { confirm: S.labelDelete }))) return;
  button.disabled = true;
  try {
    await deleteUpload(file.name);
    toast(S.fileDeleted);
  } catch (error) {
    toast(message(error));
    if (error.kind !== 'missing') {
      button.disabled = false;
      return;
    }
  }
  item.remove();
  if (!$('#files').children.length) status(S.filesEmpty);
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
  details.textContent = `${formatDateTime(file.date)} · ${formatBytes(file.size)}`;
  text.append(name, details);
  const actions = document.createElement('div');
  actions.className = 'file-actions';
  const erase = actionButton(S.labelDelete, 'danger-text');
  erase.onclick = () => remove(file, item, erase);
  const get = actionButton(S.download);
  get.onclick = () => save(file, get);
  actions.append(erase, get);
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
