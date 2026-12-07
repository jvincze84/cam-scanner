// Long press + drag reordering of the page grid (Pointer Events).
// A quick swipe still scrolls: the drag starts only if the finger rests on a tile first.
// The dragged tile itself is never moved in the DOM (that would break the running touch
// sequence); its siblings are moved around it instead.
import { LONG_PRESS_MS, LONG_PRESS_SLOP, DRAG_EDGE, DRAG_SCROLL_STEP } from '../config.js';
import { log } from '../log.js';

const ITEM = '.tile[data-page-id]';

export function makeSortable(grid, { scroller, onDrop, onEnd }) {
  let press = null; // finger down, waiting for the long press
  let drag = null;
  let ignoreClickUntil = 0;

  const items = () => [...grid.querySelectorAll(ITEM)];

  function forget() {
    if (press) clearTimeout(press.timer);
    press = null;
  }

  function start() {
    const { tile, pointerId, x, y } = press;
    forget();
    if (!tile.isConnected || items().length < 2) return;
    const rect = tile.getBoundingClientRect();
    const ghost = tile.cloneNode(true);
    ghost.removeAttribute('data-page-id');
    ghost.setAttribute('aria-hidden', 'true');
    ghost.classList.add('tile-ghost');
    ghost.style.width = `${rect.width}px`;
    ghost.style.height = `${rect.height}px`;
    document.body.append(ghost);
    tile.classList.add('tile-source');
    grid.classList.add('sorting');
    drag = { tile, ghost, pointerId, x, y, dx: x - rect.left, dy: y - rect.top, from: items().indexOf(tile), frame: 0 };
    // Vibration is only allowed once the user has tapped something (Chrome logs an error otherwise).
    if (navigator.userActivation?.hasBeenActive) navigator.vibrate?.(15);
    place();
    drag.frame = requestAnimationFrame(autoScroll);
  }

  // Moves the dragged tile to `to` by moving the tiles in between to its other side.
  function moveTo(to) {
    const list = items();
    const at = list.indexOf(drag.tile);
    if (to > at) drag.tile.before(...list.slice(at + 1, to + 1));
    else if (to < at) drag.tile.after(...list.slice(to, at));
    else return;
    items().forEach((tile, i) => (tile.querySelector('.tile-number').textContent = i + 1));
    drag.ghost.querySelector('.tile-number').textContent = items().indexOf(drag.tile) + 1;
  }

  function place() {
    const { ghost, x, y, dx, dy } = drag;
    ghost.style.left = `${x - dx}px`;
    ghost.style.top = `${y - dy}px`;
    const under = document.elementFromPoint(x, y)?.closest('.tile');
    if (!under || under.parentElement !== grid) return;
    const list = items();
    // The "add page" tile stands for "after the last page".
    moveTo(under.matches(ITEM) ? list.indexOf(under) : list.length - 1);
  }

  function autoScroll() {
    const box = scroller.getBoundingClientRect();
    const step = drag.y < box.top + DRAG_EDGE ? -DRAG_SCROLL_STEP : drag.y > box.bottom - DRAG_EDGE ? DRAG_SCROLL_STEP : 0;
    if (step) {
      const before = scroller.scrollTop;
      scroller.scrollTop += step;
      if (scroller.scrollTop !== before) place();
    }
    drag.frame = requestAnimationFrame(autoScroll);
  }

  function finish(commit) {
    forget();
    if (!drag) return;
    const { tile, ghost, from, frame } = drag;
    const to = items().indexOf(tile);
    if (!commit) moveTo(from);
    drag = null;
    cancelAnimationFrame(frame);
    ghost.remove();
    tile.classList.remove('tile-source');
    grid.classList.remove('sorting');
    ignoreClickUntil = performance.now() + 400;
    if (commit && to !== from) {
      log.info('pages.reorder', `${from + 1} -> ${to + 1}`);
      onDrop(tile.dataset.pageId, to);
    }
    onEnd?.();
  }

  grid.addEventListener('pointerdown', (e) => {
    if (!e.isPrimary || e.button !== 0 || drag) return;
    ignoreClickUntil = 0;
    const tile = e.target.closest(ITEM);
    if (!tile) return;
    forget();
    press = { tile, pointerId: e.pointerId, x: e.clientX, y: e.clientY, timer: setTimeout(start, LONG_PRESS_MS) };
  });

  window.addEventListener('pointermove', (e) => {
    if (drag?.pointerId === e.pointerId) {
      drag.x = e.clientX;
      drag.y = e.clientY;
      place();
    } else if (press?.pointerId === e.pointerId && Math.hypot(e.clientX - press.x, e.clientY - press.y) > LONG_PRESS_SLOP) {
      forget(); // a swipe or a sloppy tap, not a long press
    }
  });
  window.addEventListener('pointerup', (e) => {
    if (drag?.pointerId === e.pointerId) finish(true);
    else if (press?.pointerId === e.pointerId) forget();
  });
  window.addEventListener('pointercancel', (e) => {
    if (drag?.pointerId === e.pointerId) finish(false);
    else if (press?.pointerId === e.pointerId) forget();
  });
  window.addEventListener('keydown', (e) => e.key === 'Escape' && finish(false));
  document.addEventListener('visibilitychange', () => document.hidden && finish(false));
  scroller.addEventListener('scroll', () => forget(), { passive: true });

  // Must be non-passive and registered up front, otherwise the page scrolls under the drag.
  grid.addEventListener('touchmove', (e) => drag && e.cancelable && e.preventDefault(), { passive: false });
  // Android opens a context menu on long press.
  grid.addEventListener('contextmenu', (e) => e.target.closest(ITEM) && e.preventDefault());
  grid.addEventListener('dragstart', (e) => e.preventDefault());

  return {
    cancel: () => finish(false),
    isDragging: () => Boolean(drag),
    // True for the click that the browser may fire right after a drag.
    isDragClick: () => performance.now() < ignoreClickUntil,
  };
}
