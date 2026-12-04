// "Uploaded files" screen: list the PDFs on the server and download them.
import { S } from '../strings.js';
import { log } from '../log.js';
import { listUploads, fetchUpload } from '../upload.js';
import { download } from '../share.js';
import { formatBytes, formatDateTime } from '../util.js';
import * as router from '../router.js';
import * as pwa from '../pwa.js';
import { $ } from './dom.js';
import { toast } from './toast.js';

let token = 0;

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
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'button';
  button.textContent = S.download;
  button.onclick = () => save(file, button);
  item.append(text, button);
  return item;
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
  router.register('uploads', {
    element: $('[data-screen="uploads"]'),
    onShow: load,
    onHide: () => token++,
  });
}
