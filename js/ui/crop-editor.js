// Corner editor (SPEC §3.3): the page rotated but not cropped, 4 draggable corners, loupe.
// The SVG overlay has viewBox 0 0 1 1 over the exact image rectangle, so its coordinates are
// normalized view coordinates; geometry.quadToView / quadFromView map them to the stored corners.
import { S } from '../strings.js';
import { PREVIEW_SIDE, CROP_TOUCH_RADIUS, LOUPE_SIZE, LOUPE_ZOOM } from '../config.js';
import { log } from '../log.js';
import { store } from '../store.js';
import { renderPage } from '../render.js';
import { enqueue } from '../processing.js';
import * as detector from '../detector.js';
import { FULL_QUAD, fitRect, quadToView, quadFromView, isValidQuad, isFullQuad } from '../geometry.js';
import * as router from '../router.js';
import { $ } from './dom.js';
import { toast } from './toast.js';

let pageId = null;
let rotation = 0;
let quad = null; // view coordinates, TL TR BR BL
let imageUrl = null;
let drag = null; // {corner, pointerId, dx, dy}
let token = 0;

const box = () => $('#crop-box');
const stage = () => $('#crop-stage');
const image = () => $('#crop-image');
const clamp = (v) => Math.max(0, Math.min(1, v));
const copy = (q) => q.map((p) => ({ x: p.x, y: p.y }));

function setImage(url) {
  if (imageUrl) URL.revokeObjectURL(imageUrl);
  imageUrl = url;
  if (url) image().src = url;
  else image().removeAttribute('src');
}

// Places the stage exactly over the fitted image (like object-fit: contain).
function layout() {
  const img = image();
  if (!img.naturalWidth) return;
  const b = box();
  const style = getComputedStyle(b);
  const padX = parseFloat(style.paddingLeft);
  const padY = parseFloat(style.paddingTop);
  const r = fitRect(img.naturalWidth, img.naturalHeight, b.clientWidth - 2 * padX, b.clientHeight - 2 * padY);
  Object.assign(stage().style, { left: `${padX + r.x}px`, top: `${padY + r.y}px`, width: `${r.w}px`, height: `${r.h}px` });
}

const isValid = () => isValidQuad(quad);

function draw() {
  const points = quad.map((p) => `${p.x},${p.y}`).join(' ');
  $('.crop-quad', stage()).setAttribute('points', points);
  $('.crop-shade', stage()).setAttribute('d', `M0 0H1V1H0Z M${quad.map((p) => `${p.x} ${p.y}`).join(' L')} Z`);
  stage().querySelectorAll('.crop-handle').forEach((el, i) => {
    el.style.left = `${quad[i].x * 100}%`;
    el.style.top = `${quad[i].y * 100}%`;
    el.classList.toggle('active', drag?.corner === i);
  });
  const valid = isValid();
  $('#crop-svg').classList.toggle('invalid', !valid);
  $('#crop-apply').disabled = !valid;
  $('#crop-status').hidden = valid;
  $('#crop-status').textContent = valid ? '' : S.cropInvalid;
  stage().dataset.quad = JSON.stringify(quad.map((p) => [Number(p.x.toFixed(4)), Number(p.y.toFixed(4))])); // tests
}

function toNormalized(e) {
  const r = stage().getBoundingClientRect();
  return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height, r };
}

function drawLoupe(e) {
  const canvas = $('#loupe');
  const img = image();
  const corner = quad[drag.corner];
  const dpr = devicePixelRatio || 1;
  const px = Math.round(LOUPE_SIZE * dpr);
  if (canvas.width !== px) canvas.width = canvas.height = px;
  const stageRect = stage().getBoundingClientRect();
  const side = (LOUPE_SIZE / LOUPE_ZOOM) * (img.naturalWidth / stageRect.width); // source px shown
  const sx = corner.x * img.naturalWidth - side / 2;
  const sy = corner.y * img.naturalHeight - side / 2;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, px, px);
  ctx.drawImage(img, sx, sy, side, side, 0, 0, px, px);
  // The quad edges, then a crosshair on the corner.
  const map = (p) => [((p.x * img.naturalWidth - sx) / side) * px, ((p.y * img.naturalHeight - sy) / side) * px];
  ctx.lineWidth = 2 * dpr;
  ctx.strokeStyle = isValid() ? '#34c595' : '#ff5a4f';
  ctx.beginPath();
  quad.forEach((p, i) => (i ? ctx.lineTo(...map(p)) : ctx.moveTo(...map(p))));
  ctx.closePath();
  ctx.stroke();
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 1 * dpr;
  ctx.beginPath();
  ctx.moveTo(px / 2, 0);
  ctx.lineTo(px / 2, px);
  ctx.moveTo(0, px / 2);
  ctx.lineTo(px, px / 2);
  ctx.stroke();
  // Above the finger, below it near the top edge.
  const b = box().getBoundingClientRect();
  const x = e.clientX - b.left;
  const y = e.clientY - b.top;
  let top = y - LOUPE_SIZE - 48;
  if (top < 4) top = y + 48;
  canvas.style.left = `${Math.max(4, Math.min(b.width - LOUPE_SIZE - 4, x - LOUPE_SIZE / 2))}px`;
  canvas.style.top = `${Math.min(top, b.height - LOUPE_SIZE - 4)}px`;
  canvas.hidden = false;
}

function onDown(e) {
  if (!quad || drag || !e.isPrimary || stage().hidden) return;
  const { x, y, r } = toNormalized(e);
  let best = -1;
  let bestDist = CROP_TOUCH_RADIUS;
  quad.forEach((p, i) => {
    const d = Math.hypot((p.x - x) * r.width, (p.y - y) * r.height);
    if (d <= bestDist) (best = i), (bestDist = d);
  });
  if (best < 0) return;
  e.preventDefault();
  box().setPointerCapture(e.pointerId);
  drag = { corner: best, pointerId: e.pointerId, dx: quad[best].x - x, dy: quad[best].y - y };
  draw();
  drawLoupe(e);
}

function onMove(e) {
  if (drag?.pointerId !== e.pointerId) return;
  const { x, y } = toNormalized(e);
  quad[drag.corner] = { x: clamp(x + drag.dx), y: clamp(y + drag.dy) };
  draw();
  drawLoupe(e);
}

function onUp(e) {
  if (drag?.pointerId !== e.pointerId) return;
  drag = null;
  $('#loupe').hidden = true;
  draw();
}

function save(corners) {
  const page = store.getPage(pageId);
  if (!page) return router.back();
  const same = JSON.stringify(corners) === JSON.stringify(page.corners);
  if (!same) {
    // processed and filtered belong to the old corners (SPEC §5 cache invalidation).
    store.updatePage(pageId, { corners, processed: null, filtered: null, status: 'processing' });
    enqueue(pageId, { detect: false });
    log.info('crop.apply', { full: corners === null });
  }
  router.back();
}

function apply() {
  if (!isValid()) return;
  const corners = quadFromView(quad, rotation).map((p) => ({ x: clamp(p.x), y: clamp(p.y) }));
  save(isFullQuad(corners) ? null : corners);
}

async function open(page) {
  const mine = ++token;
  detector.init(); // Apply needs it for the warp (not loaded yet when auto crop is off)
  pageId = page.id;
  rotation = page.rotation;
  quad = copy(quadToView(page.corners ?? page.detectedCorners ?? FULL_QUAD, rotation));
  stage().hidden = true;
  $('#crop-status').hidden = true;
  setImage(null);
  try {
    const blob = await renderPage(page, { stage: 'original', maxSide: PREVIEW_SIDE });
    if (mine !== token) return;
    setImage(URL.createObjectURL(blob));
    await image().decode();
    if (mine !== token) return;
    stage().hidden = false;
    layout();
    draw();
    stage().dataset.ready = 'true';
  } catch (error) {
    log.error('crop.render', error);
    toast(S.unexpectedError);
  }
}

export function initCropEditor() {
  $('#crop-back').onclick = router.back;
  $('#crop-cancel').onclick = router.back;
  $('#crop-apply').onclick = apply;
  $('#crop-full').onclick = () => save(null);
  $('#crop-reset').onclick = () => {
    const page = store.getPage(pageId);
    if (!page) return;
    quad = copy(quadToView(page.detectedCorners ?? FULL_QUAD, rotation));
    draw();
  };
  const b = box();
  b.addEventListener('pointerdown', onDown);
  b.addEventListener('pointermove', onMove);
  b.addEventListener('pointerup', onUp);
  b.addEventListener('pointercancel', onUp);
  b.addEventListener('lostpointercapture', onUp);
  b.addEventListener('contextmenu', (e) => e.preventDefault());
  new ResizeObserver(layout).observe(b);

  router.register('crop', {
    element: $('[data-screen="crop"]'),
    onShow(params) {
      const page = store.getPage(params.pageId);
      if (!page) return queueMicrotask(() => router.replace('home'));
      open(page);
    },
    onHide() {
      token++;
      drag = null;
      $('#loupe').hidden = true;
      delete stage().dataset.ready;
      setImage(null);
    },
  });
}
