// Web Share API and download.
import { DOWNLOAD_URL_TTL_MS } from './config.js';
import { log } from './log.js';

export function canShareFile(file) {
  try {
    return Boolean(navigator.share && navigator.canShare?.({ files: [file] }));
  } catch {
    return false;
  }
}

// Must be called directly from a user gesture.
export async function shareFile(file, title) {
  try {
    await navigator.share({ files: [file], title });
    log.info('share.done');
  } catch (error) {
    if (error?.name === 'AbortError') return; // the user closed the share sheet
    log.error('share.failed', error);
    throw error;
  }
}

export function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), DOWNLOAD_URL_TTL_MS);
  log.info('download.started');
}
