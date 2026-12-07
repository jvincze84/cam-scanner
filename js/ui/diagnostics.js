// Diagnostics screen: what the user's device actually does (SPEC §14.3). No image data, no names.
import { APP_VERSION } from '../version.js';
import { S } from '../strings.js';
import { log } from '../log.js';
import { store } from '../store.js';
import * as camera from '../camera.js';
import * as pwa from '../pwa.js';
import * as detector from '../detector.js';
import { getAutoCrop, getLiveOutline, getDefaultFilter } from '../settings.js';
import * as router from '../router.js';
import { canShareFile } from '../share.js';
import { createCanvas } from '../image.js';
import { $ } from './dom.js';
import { toast } from './toast.js';

let reportText = '';

async function bitmapSupport() {
  const result = { resize: false, imageOrientation: false };
  try {
    const canvas = createCanvas(4, 4);
    canvas.getContext('2d').fillRect(0, 0, 4, 4);
    const resized = await createImageBitmap(canvas, { resizeWidth: 2, resizeHeight: 2 });
    result.resize = resized.width === 2;
    resized.close();
    const oriented = await createImageBitmap(canvas, { imageOrientation: 'from-image' });
    result.imageOrientation = true;
    oriented.close();
  } catch {
    // reported as unsupported
  }
  return result;
}

async function buildInfo() {
  try {
    const res = await fetch('version.json', { cache: 'no-store', redirect: 'manual' });
    if (res.ok) return await res.json();
    return { error: `${res.type} ${res.status}` };
  } catch (error) {
    return { error: error.message };
  }
}

// To debug bars pushed off screen on real devices.
function layoutInfo() {
  const unit = (height) => {
    const el = document.createElement('div');
    el.style.cssText = `position:fixed;visibility:hidden;height:${height}`;
    document.body.append(el);
    const px = Math.round(el.getBoundingClientRect().height);
    el.remove();
    return px;
  };
  const body = document.body.getBoundingClientRect();
  const view = window.visualViewport;
  return {
    inner: `${innerWidth}x${innerHeight}`,
    visualViewport: view ? { width: Math.round(view.width), height: Math.round(view.height), offsetTop: Math.round(view.offsetTop), scale: view.scale } : null,
    body: { top: Math.round(body.top), width: Math.round(body.width), height: Math.round(body.height), scrollTop: document.body.scrollTop },
    scroll: `${Math.round(scrollX)},${Math.round(scrollY)}`,
    units: { vh: unit('100vh'), dvh: unit('100dvh'), svh: unit('100svh'), lvh: unit('100lvh') },
    safeArea: { top: unit('env(safe-area-inset-top)'), bottom: unit('env(safe-area-inset-bottom)') },
    rootFontSize: getComputedStyle(document.documentElement).fontSize,
  };
}

export async function collectReport() {
  const media = (q) => matchMedia(q).matches;
  const server = await buildInfo();
  return {
    version: APP_VERSION,
    server,
    time: new Date().toISOString(),
    url: location.origin + location.pathname,
    environment: {
      userAgent: navigator.userAgent,
      userAgentData: navigator.userAgentData?.toJSON?.() ?? null,
      isSecureContext: window.isSecureContext,
      standalone: media('(display-mode: standalone)') || navigator.standalone === true,
      screen: `${screen.width}x${screen.height}`,
      viewport: `${innerWidth}x${innerHeight}`,
      devicePixelRatio,
      colorScheme: media('(prefers-color-scheme: dark)') ? 'dark' : 'light',
    },
    layout: layoutInfo(),
    capabilities: {
      getUserMedia: Boolean(navigator.mediaDevices?.getUserMedia),
      imageCapture: 'ImageCapture' in window,
      shareFiles: canShareFile(new File(['x'], 'a.pdf', { type: 'application/pdf' })),
      createImageBitmap: await bitmapSupport(),
      offscreenCanvas: 'OffscreenCanvas' in window,
      serviceWorker: 'serviceWorker' in navigator,
      storagePersist: Boolean(navigator.storage?.persist),
      barcodeDetector: 'BarcodeDetector' in window,
    },
    camera: camera.getInfo(),
    pwa: pwa.getState(),
    detector: { ...detector.getInfo(), autoCrop: getAutoCrop(), liveOutline: getLiveOutline(), filter: getDefaultFilter() },
    document: {
      pages: store.count(),
      pageSizes: store.getPages().map((p) => `${p.width}x${p.height} r${p.rotation} ${Math.round(p.original.size / 1024)}KB ${p.corners ? 'cropped' : 'full'} ${p.filter}${p.filtered ? '' : p.filter === 'original' ? '' : '(pending)'} ${p.status}`),
    },
    log: log.getEntries(),
  };
}

function readable(report) {
  const root = document.createDocumentFragment();
  for (const [key, value] of Object.entries(report)) {
    const section = document.createElement('section');
    const title = document.createElement('h2');
    title.textContent = key;
    const body = document.createElement('pre');
    if (key === 'log') {
      body.textContent = value
        .slice()
        .reverse()
        .map((e) => `${e.time.slice(11, 19)} ${e.level} ${e.event}${e.data ? ' ' + JSON.stringify(e.data) : ''}`)
        .join('\n');
    } else body.textContent = typeof value === 'object' ? JSON.stringify(value, null, 2) : String(value);
    section.append(title, body);
    root.append(section);
  }
  return root;
}

async function copy() {
  if (!reportText) return;
  try {
    await navigator.clipboard.writeText(reportText);
    toast(S.reportCopied);
  } catch (error) {
    log.warn('clipboard', error);
    const area = $('#diag-text');
    area.hidden = false;
    area.value = reportText;
    area.focus();
    area.select();
    toast(S.reportCopyManual);
  }
}

export function initDiagnostics() {
  $('#diag-back').onclick = router.back;
  $('#diag-copy').onclick = copy;
  router.register('diagnostics', {
    element: $('[data-screen="diagnostics"]'),
    async onShow() {
      reportText = '';
      $('#diag-text').hidden = true;
      $('#diag-content').textContent = S.collecting;
      await pwa.probe({ force: true });
      const report = await collectReport();
      reportText = JSON.stringify(report, null, 2);
      $('#diag-content').replaceChildren(readable(report));
    },
  });
}
