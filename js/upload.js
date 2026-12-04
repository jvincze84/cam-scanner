// PDFs on the server: upload (nginx WebDAV PUT), list and download (SPEC §7.1, §7.2).
import { numberedFileName, parseListing } from './util.js';
import { log } from './log.js';

const MAX_ATTEMPTS = 20;

export class UploadError extends Error {
  constructor(kind, status = 0) {
    super(`server request failed: ${kind} ${status}`);
    this.name = 'UploadError';
    this.kind = kind; // 'auth' | 'offline' | 'too-large' | 'missing' | 'server'
    this.status = status;
  }
}

// Resolves to the name the file got on the server (existing files are never overwritten).
export async function uploadFile(file) {
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const name = attempt === 1 ? file.name : numberedFileName(file.name, attempt);
    let res;
    try {
      res = await fetch(`upload/${encodeURIComponent(name)}`, { method: 'PUT', body: file, redirect: 'manual' });
    } catch (error) {
      log.warn('upload.network', error);
      throw new UploadError('offline');
    }
    // Only these mean "stored": a login page answered with 200 must not count.
    if (res.status === 201 || res.status === 204) {
      log.info('upload.done', { bytes: file.size, attempt });
      return name;
    }
    if (res.status === 409) continue; // the name is taken
    log.warn('upload.rejected', { status: res.status, type: res.type });
    if (res.type === 'opaqueredirect' || res.status === 401) throw new UploadError('auth', res.status);
    throw new UploadError(res.status === 413 ? 'too-large' : 'server', res.status);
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

export async function fetchUpload(name) {
  const res = await get(encodeURIComponent(name), 'application/pdf');
  try {
    return await res.blob();
  } catch (error) {
    log.warn('files.network', error);
    throw new UploadError('offline');
  }
}
