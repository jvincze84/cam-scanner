// State: the current document and its pages (in memory). DOM-free.
// Emits 'change' events with detail {type, pageId}.
import { uid, defaultDocName } from './util.js';
import { normalizeRotation } from './geometry.js';

export function createStore(now = () => new Date()) {
  const events = new EventTarget();
  const pages = new Map();
  let doc = newDoc();

  // fileName: the PDF name the export dialog suggests (set for a document opened from its
  // editable copy, SPEC §7.4); null = a new date-based name.
  function newDoc({ name, fileName = null } = {}) {
    const date = now();
    return { id: uid(), name: name || defaultDocName(date), fileName, createdAt: date.getTime(), updatedAt: date.getTime(), pageIds: [] };
  }

  function emit(type, pageId) {
    doc.updatedAt = now().getTime();
    const event = new Event('change');
    event.detail = { type, pageId };
    events.dispatchEvent(event);
  }

  const clampIndex = (i) => Math.max(0, Math.min(doc.pageIds.length, i));

  const store = {
    get doc() {
      return doc;
    },
    subscribe(listener) {
      const handler = (e) => listener(e.detail);
      events.addEventListener('change', handler);
      return () => events.removeEventListener('change', handler);
    },
    count: () => doc.pageIds.length,
    getPages: () => doc.pageIds.map((id) => pages.get(id)),
    getPage: (id) => pages.get(id),
    indexOf: (id) => doc.pageIds.indexOf(id),

    addPage(data, index = doc.pageIds.length) {
      const page = {
        id: uid(),
        rotation: 0,
        thumbRotation: 0,
        corners: null,
        detectedCorners: null,
        processed: null,
        filter: 'original',
        filtered: null,
        status: 'ready',
        createdAt: now().getTime(),
        ...data,
      };
      pages.set(page.id, page);
      doc.pageIds.splice(clampIndex(index), 0, page.id);
      emit('add', page.id);
      return page;
    },
    updatePage(id, patch) {
      const page = pages.get(id);
      if (!page) return null;
      Object.assign(page, patch);
      emit('update', id);
      return page;
    },
    rotatePage(id, delta) {
      const page = pages.get(id);
      if (!page) return;
      page.rotation = normalizeRotation(page.rotation + delta);
      emit('rotate', id);
    },
    movePage(id, delta) {
      const from = doc.pageIds.indexOf(id);
      if (from < 0) return false;
      const to = Math.max(0, Math.min(doc.pageIds.length - 1, from + delta));
      if (to === from) return false;
      doc.pageIds.splice(from, 1);
      doc.pageIds.splice(to, 0, id);
      emit('move', id);
      return true;
    },
    // Returns what is needed to undo.
    removePage(id) {
      const index = doc.pageIds.indexOf(id);
      if (index < 0) return null;
      const page = pages.get(id);
      doc.pageIds.splice(index, 1);
      pages.delete(id);
      emit('remove', id);
      return { page, index, docId: doc.id };
    },
    restorePage({ page, index, docId }) {
      if (docId !== doc.id || pages.has(page.id)) return false;
      pages.set(page.id, page);
      doc.pageIds.splice(clampIndex(index), 0, page.id);
      emit('add', page.id);
      return true;
    },
    clear(props) {
      pages.clear();
      doc = newDoc(props);
      emit('clear');
    },
  };
  return store;
}

export const store = createStore();
