// PDF export with pdf-lib (loaded lazily from vendor/).
import { EXPORT_PRESETS } from './config.js';
import { pdfPageLayout } from './geometry.js';
import { renderPage } from './render.js';
import { APP_VERSION } from './version.js';
import { log } from './log.js';

export class PdfLibUnavailable extends Error {
  constructor() {
    super('pdf-lib could not be loaded');
    this.name = 'PdfLibUnavailable';
  }
}

let loading = null;

export function loadPdfLib() {
  if (window.PDFLib) return Promise.resolve(window.PDFLib);
  loading ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'vendor/pdf-lib.min.js';
    const fail = () => {
      loading = null;
      script.remove();
      reject(new PdfLibUnavailable());
    };
    script.onload = () => (window.PDFLib ? resolve(window.PDFLib) : fail());
    script.onerror = fail;
    document.head.append(script);
  });
  return loading;
}

export async function buildPdf(pages, { pageSize = 'a4', preset = 'standard', name, onProgress, isCancelled } = {}) {
  const started = performance.now();
  const { PDFDocument } = await loadPdfLib();
  const { maxSide, quality } = EXPORT_PRESETS[preset];
  const pdf = await PDFDocument.create();
  pdf.setTitle(name);
  pdf.setCreator('Cam Scanner PWA');
  pdf.setProducer(`Cam Scanner PWA ${APP_VERSION}`);
  for (const [i, page] of pages.entries()) {
    if (isCancelled?.()) return null;
    onProgress?.(i + 1, pages.length);
    const jpeg = await renderPage(page, { maxSide, quality });
    const image = await pdf.embedJpg(await jpeg.arrayBuffer());
    const layout = pdfPageLayout(image.width, image.height, pageSize);
    pdf.addPage(layout.page).drawImage(image, layout.image);
  }
  const blob = new Blob([await pdf.save()], { type: 'application/pdf' });
  log.info('pdf.built', { pages: pages.length, pageSize, preset, bytes: blob.size, ms: Math.round(performance.now() - started) });
  return blob;
}
