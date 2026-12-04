// Uploads a finished PDF to the server (nginx WebDAV PUT, SPEC §7.1).
import { numberedFileName } from './util.js';
import { log } from './log.js';

const MAX_ATTEMPTS = 20;

export class UploadError extends Error {
  constructor(kind, status = 0) {
    super(`upload failed: ${kind} ${status}`);
    this.name = 'UploadError';
    this.kind = kind; // 'auth' | 'offline' | 'too-large' | 'server'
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
