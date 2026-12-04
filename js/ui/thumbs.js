// Thumbnail object URLs and regeneration after rotation.
import { THUMB_SIDE } from '../config.js';
import { store } from '../store.js';
import { renderPage } from '../render.js';
import { log } from '../log.js';

const urls = new Map(); // pageId -> {blob, url}

export function thumbUrl(page) {
  const entry = urls.get(page.id);
  if (entry?.blob === page.thumb) return entry.url;
  if (entry) URL.revokeObjectURL(entry.url);
  const url = URL.createObjectURL(page.thumb);
  urls.set(page.id, { blob: page.thumb, url });
  return url;
}

// Call when a removal can no longer be undone.
export function releaseThumb(pageId) {
  if (store.getPage(pageId)) return;
  const entry = urls.get(pageId);
  if (entry) URL.revokeObjectURL(entry.url);
  urls.delete(pageId);
}

export function releaseAllThumbs() {
  for (const { url } of urls.values()) URL.revokeObjectURL(url);
  urls.clear();
}

// CSS rotation needed until the regenerated thumbnail arrives.
export const pendingRotation = (page) => (page.rotation - page.thumbRotation + 360) % 360;

async function regenerate(pageId) {
  const page = store.getPage(pageId);
  if (!page) return;
  const rotation = page.rotation;
  const thumb = await renderPage(page, { maxSide: THUMB_SIDE, quality: 0.85 });
  if (store.getPage(pageId) === page && page.rotation === rotation) {
    store.updatePage(pageId, { thumb, thumbRotation: rotation });
  }
}

export function initThumbs() {
  store.subscribe(({ type, pageId }) => {
    if (type === 'rotate') regenerate(pageId).catch((error) => log.error('thumb.render', error));
    // A page restored by Undo may still have a stale thumbnail.
    if (type === 'add' && pendingRotation(store.getPage(pageId))) {
      regenerate(pageId).catch((error) => log.error('thumb.render', error));
    }
  });
}
