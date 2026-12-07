// Files on the server (PDFs and their editable copies, ZIP): upload (nginx WebDAV PUT), list,
// download and delete (SPEC §7.1, §7.2, §7.4).
import { numberedFileName, archiveName, parseListing, parseDriveLine } from './util.js';
import { log } from './log.js';
import { DRIVE_POLL_MS, DRIVE_RUN_TIMEOUT_MS, DRIVE_POLL_FAILURES } from './config.js';

const MAX_ATTEMPTS = 20;

export class UploadError extends Error {
  constructor(kind, status = 0) {
    super(`server request failed: ${kind} ${status}`);
    this.name = 'UploadError';
    this.kind = kind; // 'auth' | 'offline' | 'too-large' | 'missing' | 'server'
    this.status = status;
  }
}

// PUT with upload progress: fetch() cannot report it, XMLHttpRequest can. XHR always follows
// redirects, so an auth proxy's redirect to its login page shows up as a different responseURL
// (same origin) or as a network error (login on another origin, CORS) -> sessionLost() decides.
function put(url, file, onProgress) {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    xhr.upload.onprogress = (e) => onProgress?.(e.loaded, e.lengthComputable ? e.total : file.size);
    xhr.onload = () => {
      const redirected = Boolean(xhr.responseURL) && new URL(xhr.responseURL).href !== new URL(url, location.href).href;
      resolve({ status: xhr.status, redirected });
    };
    xhr.onerror = xhr.onabort = xhr.ontimeout = () => resolve({ status: 0, redirected: false });
    xhr.send(file);
  });
}

// After a failed upload: is it the session (redirect / 401 / 403) or the network?
async function sessionLost() {
  try {
    const res = await fetch('upload/', { cache: 'no-store', redirect: 'manual' });
    return res.type === 'opaqueredirect' || res.status === 401 || res.status === 403;
  } catch {
    return false;
  }
}

// One PUT: true = stored, false = the name is taken (409); anything else throws UploadError.
async function putOnce(name, blob, onProgress) {
  const res = await put(`upload/${encodeURIComponent(name)}`, blob, onProgress);
  // Only these mean "stored": a login page answered with 200 must not count.
  if (!res.redirected && (res.status === 201 || res.status === 204)) return true;
  if (!res.redirected && res.status === 409) return false;
  log.warn('upload.rejected', { status: res.status, redirected: res.redirected });
  if (res.redirected || res.status === 401 || res.status === 403) throw new UploadError('auth', res.status);
  if (res.status === 0) throw new UploadError((await sessionLost()) ? 'auth' : 'offline');
  throw new UploadError(res.status === 413 ? 'too-large' : 'server', res.status);
}

// Uploads the PDF and, if given, the editable copy (ZIP, SPEC §7.4) under the same name:
// "a.pdf" + "a.zip". Existing files are never overwritten: a taken name of either file moves both
// to "a-2", "a-3"… Resolves to the PDF's name on the server. onProgress(loaded, total) in bytes,
// over both files. If the ZIP fails, the PDF just stored is deleted again (best effort), so a retry
// does not leave a PDF without its copy.
export async function uploadDocument(pdf, zip = null, { onProgress } = {}) {
  const total = pdf.size + (zip?.size ?? 0);
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const name = attempt === 1 ? pdf.name : numberedFileName(pdf.name, attempt);
    onProgress?.(0, total);
    if (!(await putOnce(name, pdf, (loaded) => onProgress?.(loaded, total)))) continue;
    if (zip) {
      let stored;
      try {
        stored = await putOnce(archiveName(name), zip, (loaded) => onProgress?.(pdf.size + loaded, total));
      } catch (error) {
        await deleteUpload(name).catch(() => {});
        throw error;
      }
      if (!stored) {
        await deleteUpload(name).catch(() => {}); // a ZIP of that name is left over: next number
        continue;
      }
    }
    log.info('upload.done', { bytes: total, attempt, zip: Boolean(zip) });
    return name;
  }
  throw new UploadError('server', 409);
}

// GET below upload/. A login page (redirect, 401 or a 200 HTML page) is never taken for data.
async function get(path, expectedType) {
  let res;
  try {
    res = await fetch(`upload/${path}`, { cache: 'no-store', redirect: 'manual' });
  } catch (error) {
    log.warn('files.network', error);
    throw new UploadError('offline');
  }
  const type = res.headers.get('content-type') ?? '';
  if (res.ok && type.includes(expectedType)) return res;
  log.warn('files.rejected', { status: res.status, type: res.type });
  if (res.type === 'opaqueredirect' || res.status === 401 || res.status === 403 || (res.ok && type.includes('text/html'))) {
    throw new UploadError('auth', res.status);
  }
  throw new UploadError(res.status === 404 ? 'missing' : 'server', res.status);
}

export async function listUploads() {
  const res = await get('', 'application/json');
  return parseListing(await res.json());
}

// onProgress(loaded, total) in bytes while the body arrives; total from Content-Length, else the
// size from the listing (sizeHint), else 0 (unknown).
export async function fetchUpload(name, { onProgress, sizeHint = 0 } = {}) {
  const type = /\.zip$/i.test(name) ? 'application/zip' : 'application/pdf';
  const res = await get(encodeURIComponent(name), type);
  try {
    if (!onProgress || !res.body) return await res.blob();
    const total = Number(res.headers.get('content-length')) || sizeHint;
    const reader = res.body.getReader();
    const chunks = [];
    let loaded = 0;
    onProgress(0, total);
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      loaded += value.length;
      onProgress(loaded, Math.max(total, loaded));
    }
    return new Blob(chunks, { type });
  } catch (error) {
    log.warn('files.network', error);
    throw new UploadError('offline');
  }
}

export async function deleteUpload(name) {
  let res;
  try {
    res = await fetch(`upload/${encodeURIComponent(name)}`, { method: 'DELETE', redirect: 'manual' });
  } catch (error) {
    log.warn('files.network', error);
    throw new UploadError('offline');
  }
  // Only 204 means "deleted": a login page answered with 200 must not count.
  if (res.status === 204) return log.info('upload.deleted');
  log.warn('files.rejected', { status: res.status, type: res.type });
  if (res.type === 'opaqueredirect' || res.status === 401 || res.status === 403 || res.ok) throw new UploadError('auth', res.status);
  throw new UploadError(res.status === 404 ? 'missing' : 'server', res.status);
}

// Google Drive copy (SPEC §7.3). Is the feature configured on the server? (drive/status.json)
export async function driveConfigured() {
  let res;
  try {
    res = await fetch('drive/status.json', { cache: 'no-store', redirect: 'manual' });
  } catch (error) {
    log.warn('drive.network', error);
    throw new UploadError('offline');
  }
  const type = res.headers.get('content-type') ?? '';
  if (!res.ok || !type.includes('application/json')) {
    if (res.type === 'opaqueredirect' || res.status === 401 || res.status === 403 || type.includes('text/html')) throw new UploadError('auth', res.status);
    throw new UploadError('server', res.status);
  }
  try {
    return Boolean((await res.json()).configured);
  } catch {
    throw new UploadError('server', res.status);
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// POST drive/<path> starts a job on the server; its log (drive/log/<id>.txt) is polled and
// onLine(text) gets every new line. The log ends with "::done ok" / "::done error <reason>".
// Resolves to { ok, reason }; throws UploadError when the server cannot be used at all.
async function driveRun(path, onLine) {
  let res;
  try {
    res = await fetch(`drive/${path}`, { method: 'POST', cache: 'no-store', redirect: 'manual' });
  } catch (error) {
    log.warn('drive.network', error);
    throw new UploadError('offline');
  }
  const type = res.headers.get('content-type') ?? '';
  if (res.status === 400 && type.includes('application/json')) {
    return { ok: false, reason: (await res.json().catch(() => ({}))).error || 'the server refused the request' };
  }
  if (!res.ok || !type.includes('application/json')) {
    log.warn('drive.rejected', { status: res.status, type: res.type });
    if (res.type === 'opaqueredirect' || res.status === 401 || res.status === 403 || type.includes('text/html')) throw new UploadError('auth', res.status);
    throw new UploadError('server', res.status);
  }
  const { id } = await res.json();

  const started = Date.now();
  let seen = 0;
  let failures = 0;
  while (Date.now() - started < DRIVE_RUN_TIMEOUT_MS) {
    await sleep(DRIVE_POLL_MS);
    let text;
    try {
      const r = await fetch(`drive/log/${encodeURIComponent(id)}.txt`, { cache: 'no-store', redirect: 'manual' });
      if (!r.ok || !(r.headers.get('content-type') ?? '').includes('text/plain')) throw new Error(`status ${r.status}`);
      text = await r.text();
      failures = 0;
    } catch (error) {
      log.warn('drive.poll', error);
      if (++failures >= DRIVE_POLL_FAILURES) return { ok: false, reason: 'the connection was lost' };
      continue;
    }
    const lines = text.split('\n').slice(0, -1); // the last piece is a line still being written
    for (const line of lines.slice(seen)) {
      const parsed = parseDriveLine(line.replace(/\r$/, ''));
      if (parsed.done) {
        log.info('drive.done', { ok: parsed.ok });
        return parsed;
      }
      if (parsed.text) onLine(parsed.text);
    }
    seen = lines.length;
  }
  return { ok: false, reason: 'it took too long' };
}

export const driveCopy = (name, onLine) => driveRun(`copy?name=${encodeURIComponent(name)}`, onLine);
export const driveSyncAll = (onLine) => driveRun('sync', onLine);
