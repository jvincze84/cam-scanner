// "Import from gallery" and "Use system camera" (hidden file inputs).
import { S } from '../strings.js';
import { log } from '../log.js';
import { store } from '../store.js';
import { ingestImage } from '../image.js';
import { $ } from './dom.js';
import { toast, hideToast } from './toast.js';

let queue = Promise.resolve();
let afterPick = null;

async function importFiles(files) {
  const docId = store.doc.id;
  let failed = 0;
  toast(S.importing, { timeout: 60000 });
  for (const file of files) {
    try {
      const data = await ingestImage(file);
      if (store.doc.id !== docId) return;
      store.addPage(data);
    } catch (error) {
      failed++;
      log.error('import.failed', { type: file.type, size: file.size, message: error.message });
    }
  }
  log.info('import.done', { count: files.length - failed, failed });
  if (failed) toast(S.importFailed(failed));
  else hideToast();
}

function pick(input, then) {
  afterPick = then ?? null;
  input.value = '';
  input.click();
}

export const pickImages = (then) => pick($('#import-input'), then);
export const pickSystemCamera = (then) => pick($('#system-camera-input'), then);

export function initImporter() {
  for (const input of [$('#import-input'), $('#system-camera-input')]) {
    input.addEventListener('change', () => {
      const files = [...input.files];
      if (!files.length) return;
      const then = afterPick;
      afterPick = null;
      queue = queue.then(() => importFiles(files)).catch((error) => log.error('import', error));
      then?.();
    });
  }
}
