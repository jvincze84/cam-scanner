# PLAN3 (optional) – Comfort: saved documents, filters, full offline, extras

**Start only if the user asks.** The parts are mostly independent; ask which ones are wanted. Suggested order: **A) Saved documents** → **B) Filters** → **C) Offline polish** → **D) Extras**.
(Installability and the auth-safe service worker are already done in PLAN1; runtime caching of OpenCV in PLAN2.)

Already done in PLAN1: server upload and "Browse uploaded" (SPEC §7.1–7.2), drag reordering.
Prerequisite: PLAN1 and PLAN2 done. Read `SPEC.md` §6.6, §11, §12.

---

## Definition of Done – for the requested parts
- [ ] A) Documents survive restarts; Library screen (open, rename, delete, export); automatic saving; no more unsaved-pages warnings before reloads.
- [ ] B) Per-page filter (Original / Enhanced / Grayscale / B&W), "Apply to all", default filter in Settings; export uses the filtered image.
- [ ] C) Storage persistence and usage display; update and sign-in reloads lose nothing.
- [ ] `tests/run.sh` + `tests/run.sh auth` green, screenshots reviewed, `README.md` and `CLAUDE.md` updated, manual checklist handed over.

---

## A) Saved documents
- [ ] `js/db.js` (SPEC §12): `open()`, `tx(stores, mode, fn)`, `get/put/delete/getAllByIndex`, error handling (`QuotaExceededError` → toast "Storage full").
- [ ] Make `store.js` persistent: debounced (300 ms) save after every change, including the page Blobs (`original`, `processed`, `thumb`; `filtered` optional – see risks). The public API stays the same (UI code must not know about the DB).
- [ ] Multiple documents: `store.openDocument(id)`, `store.newDocument()`, `store.listDocuments()`, `store.renameDocument()`, `store.deleteDocument()` (with its pages, in one transaction).
- [ ] Router: `library` becomes the start screen; the open document id is in the history state and the URL hash (`#/doc/<id>`), so a reload (e.g. after sign-in or update) continues there.
- [ ] `js/ui/library.js`: list (first page thumbnail, name, page count, modified date), "+ New scan", ⋮ menu: Rename, Export, Delete (with confirmation). Empty state.
- [ ] Remove the `beforeunload` warning and the unsaved-pages warning of SPEC §10.4 (everything is saved) – but flush pending debounced saves before any reload.
- [ ] Decide whether settings move from `localStorage` to the `settings` store (simplest: keep `localStorage`); record it in the SPEC.
- [ ] Diagnostics: number of documents/pages, storage estimate.
- [ ] Tests: create a document → reload → still there (pages, order, rotation, corners); switching between two documents; delete removes the pages from the DB; rename; export from the Library; auth suite: session expired → sign in → the open document is restored.

## B) Filters
- [ ] Worker: `filter` message type, algorithms of SPEC §6.6.
- [ ] `processing.js`: produce the `filtered` cache (`processed ?? original` → filter); invalidation per SPEC §5.
- [ ] Page editor: filter strip with 4 small previews (computed from the thumbnail for speed), "Apply to all pages".
- [ ] Settings: default filter for new pages (default `original`).
- [ ] Tests: switching the filter creates `filtered`; `bw` output contains only near-black/white pixels (histogram check); "Apply to all"; export uses the filtered image; screenshot of the filter strip.

## C) Offline polish
- [ ] `navigator.storage.persist()` on first save; usage in Settings.
- [ ] iOS in-browser hint on the Library screen: "Install the app to keep your documents safe" (and that browser and installed app have separate storage).
- [ ] Update flow: since documents are saved, "Reload" applies the update immediately (flush saves first).
- [ ] Tests: offline start shows the Library with saved documents; update keeps documents.

## D) Extras (only if asked)
- [ ] "Export as images" (share / download JPEGs).
- [x] Drag-to-reorder in the grid (long press + drag, Pointer Events). Done in PLAN1 (user request).
- [ ] Retake a page from the editor, keeping its position.
- [ ] Add pages to an existing document from the Library.
- [ ] Share Target (receive images from other apps) – Android only; manifest `share_target` + SW handling. Note: a POST share target goes through the auth proxy – check it with the auth suite.

---

## Manual checklist for the user
1. Create 2 documents → close the app (also from the task switcher) → reopen → both there.
2. Let the session expire while a document is open → sign in → back in the same document, nothing lost?
3. Filters on a shadowed, crumpled sheet: is B&W more readable?
4. Deploy a new version → "Update available" → after reload all documents still there?
5. After many documents: storage usage visible in Settings?

## Risks, tips
- On iOS the browser and the installed app have **separate** storage – documents scanned in the browser do not appear after installation. Mention it in the install hint.
- Blobs in IndexedDB take space (per page original + processed + filtered ≈ 1–3 MB); `filtered` can be kept in memory only and recomputed if space is tight.
- Service-worker bugs are hard to debug: during development use Chrome DevTools "Update on reload"; the auth suite must stay green.
