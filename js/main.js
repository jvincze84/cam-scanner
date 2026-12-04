// Boot and global error handling.
import { APP_VERSION } from './version.js';
import { S } from './strings.js';
import { log } from './log.js';
import * as router from './router.js';
import * as pwa from './pwa.js';
import { applyStrings } from './ui/dom.js';
import { toast } from './ui/toast.js';
import { initThumbs } from './ui/thumbs.js';
import { initImporter } from './ui/importer.js';
import { initHome } from './ui/home.js';
import { initCameraView } from './ui/camera-view.js';
import { initPageEditor } from './ui/page-editor.js';
import { initExportDialog } from './ui/export-dialog.js';
import { initDiagnostics } from './ui/diagnostics.js';
import { initUploads } from './ui/uploads.js';

function report(event, error) {
  log.error(event, error);
  toast(S.unexpectedError);
}
window.addEventListener('error', (e) => report('window.error', e.error ?? { name: 'Error', message: e.message, stack: `${e.filename}:${e.lineno}` }));
window.addEventListener('unhandledrejection', (e) => report('unhandledrejection', e.reason));

applyStrings();
document.querySelector('#version').textContent = APP_VERSION;
initThumbs();
initImporter();
initHome();
initCameraView();
initPageEditor();
initExportDialog();
initDiagnostics();
initUploads();
router.start();
document.documentElement.dataset.ready = 'true';
log.info('app.start', { version: APP_VERSION });
pwa.init().catch((error) => log.error('pwa.init', error));
