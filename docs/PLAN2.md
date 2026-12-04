# PLAN2 – Scanner: paper detection, corner adjustment, perspective correction

**Goal:** the app automatically finds the sheet of paper on captured (and imported) pages, crops the background and corrects the perspective; the camera shows the detected outline live; if detection is wrong, the user adjusts the corners by hand.

Prerequisite: PLAN1 done (`CLAUDE.md` "Status"). Read `SPEC.md` §6.2–6.5, §8, §10.2 (rule 8), §14.1 ("Repro").

## Starting point after PLAN1 (check these first)
- **Precache**: the Dockerfile precaches every file under `vendor/`. Exclude `opencv.js` there (it must be cached at runtime only, SPEC §11).
- **Grid re-render vs. drag**: `ui/home.js` rebuilds the grid on every store change and cancels a running drag (`sortable.cancel()`). Background processing will emit updates, so update the affected tile in place or defer rendering while dragging; add a test.
- **Store events** are `{type, pageId}` with type `add`, `update`, `rotate`, `move`, `remove`, `clear`. `add` also fires when Undo restores a page – do not reprocess already processed pages.
- `geometry.js` currently has `normalizeRotation`, `rotatedSize`, `fitRect`, `scaleToFit`, `pdfPageLayout`; pages already carry `corners`, `detectedCorners`, `processed`, `status`, and `render.js` already prefers `processed`.
- Keep the `upload/` bypass in `sw.js`; the app listens on 8080 in the container, 8769 on this host.
- New spec files go into `testMatch` in `tests/playwright.config.js`. `tests/run.sh repro` does not exist yet.

---

## Definition of Done
- [ ] OpenCV.js loads in a worker after app start; the main thread never stalls; on load failure (incl. auth redirect) the app keeps working at P1 level.
- [ ] After capture / import a page appears straightened automatically (spinner on the thumbnail while processing).
- [ ] Live green outline on the camera, smoothed, no flicker.
- [ ] Corner editor: draggable corners, loupe, Reset / Full image / Cancel / Apply, invalid quads blocked; correct regardless of page rotation.
- [ ] Settings: "Auto crop" on/off (default on, `localStorage`); detector state shown.
- [ ] PDF export uses the straightened images.
- [ ] Detection accuracy on the synthetic `easy` fixtures: every corner error < 2 % of the image diagonal; `hard` fixtures are logged, never fail the test, but must return `null` or a valid quad.
- [ ] `tests/run.sh repro <photo>` works.
- [ ] SW caches `opencv.js` at runtime (offline detection after first load).
- [ ] Diagnostics shows the detector state and timings.
- [ ] `tests/run.sh` + `tests/run.sh auth` green, screenshots reviewed; `README.md` and `CLAUDE.md` updated; manual checklist handed over.

---

## Tasks (in order)

### 1. Vendor and worker basics
- [ ] `scripts/fetch-vendor.sh`: add `opencv.js` (SPEC §9; record sha256). Check that the file is self-contained (WASM embedded as base64) – if not, download the `.wasm` too and add it to nginx MIME / SW caching.
- [ ] `js/detect-worker.js` (classic worker): `importScripts('../vendor/opencv.js')` inside `try` (a redirect to the login page makes it throw → post `loadError`), `cvReady()` (SPEC §8), `ready` / `loadError`; handlers for `detect` and `warp`; every `Mat` deleted in `try/finally`.
- [ ] `js/detector.js`: lazy worker start (`init()` after app start via `requestIdleCallback`/`setTimeout(…, 1000)`), `ready()` promise, `detect(imageData)`, `warp(imageData, cornersPx, outW, outH)`, `isBusy()`, `state` (`idle|loading|ready|unavailable`), load time; request-id → promise map; timeouts (detect 5 s, warp 20 s); worker error → reject all pending, state `unavailable`, `log.error`, trigger the session probe (`pwa.js`).
- [ ] State UI: while loading, "Scanner loading…" in Settings and as the Crop button tooltip; on failure a one-time toast "Scanner unavailable – pages won't be cropped automatically".
- [ ] `sw.js`: `vendor/opencv.js` runtime cache-first (valid responses only, SPEC §11).

### 2. Geometry (pure functions + unit tests)
- [ ] Extend `geometry.js`: `orderCorners`, `isConvex`, `quadArea`, `interiorAngles`, `scoreQuad`, `pickBestQuad`, `normalizeQuad`/`denormalizeQuad`, `toView`/`fromView` (SPEC §6.5 table), `quadToView`/`quadFromView` (per point + **re-ordering**), `outputSize`, `snapAspect`, `isValidQuad` (convex, not self-intersecting, minimum area), `emaQuad(prev, next, alpha)`.
- [ ] `tests/unit/geometry.test.mjs`: ordering from any input order and for slightly rotated quads; convex / concave / self-intersecting cases; `fromView(toView(p)) == p` for all 4 rotations; `quadToView` keeps TL top-left in the view; `outputSize` for a known rectangle; `scoreQuad` = 0 for too small areas; `snapAspect` for A4 and non-A4.

### 3. Detection in the worker
- [ ] `detect`: the two strategies of SPEC §6.2, return candidates with a `source` tag. No selection in the worker – `pickBestQuad` on the main thread does it.
- [ ] `warp`: SPEC §6.3.
- [ ] `js/image.js`: `imageDataFrom(blob|bitmap|video, maxSide)` → `{imageData, scale}` (to map pixel coordinates back).

### 4. Processing pipeline
- [ ] `js/processing.js`: `processPage(pageId)` – (1) if auto crop is on and the detector is ready: `imageDataFrom(original, DETECT_SIDE)` → `detect` → `pickBestQuad` → `corners` + `detectedCorners` (normalized) or `null`; (2) if `corners != null`: full-resolution `ImageData` → `warp` → JPEG → `processed`; (3) regenerate `thumb`; manage `status` (`processing` → `ready`/`error`). If the detector is still loading, wait for it (with the load timeout) instead of skipping.
- [ ] Queue: one page at a time (memory!), FIFO; skip deleted pages; the live camera detection gets no priority – if the worker is busy, the live frame is simply dropped.
- [ ] Triggered by the store `pageAdded` event (capture and import) and by corner editor "Apply" (warp only, no detect).
- [ ] UI: spinner on thumbnails in `processing`; `error` → small warning icon, the page stays usable with the original image.
- [ ] Log detect/warp durations and the chosen score (Diagnostics).

### 5. Live outline on the camera
- [ ] `js/ui/camera-view.js`: `<svg class="overlay">` over the video (SPEC §6.4), timer every `LIVE_DETECT_INTERVAL_MS` only while the camera screen is visible and the detector is ready; `emaQuad` smoothing; hide after 3 misses.
- [ ] Performance: reuse canvas and `ImageData` per frame; if a detect takes > 400 ms, double the interval (slow phones).

### 6. Corner editor (`js/ui/crop-editor.js`, `data-screen="crop"`)
- [ ] Param `pageId`. Image: `renderPage(page, {stage: 'original', maxSide: PREVIEW_SIDE})` (rotated, not cropped), fitted with `object-fit: contain`; an SVG overlay placed exactly over the image rectangle with `viewBox="0 0 1 1"` and `preserveAspectRatio="none"` (coordinates = normalized view coordinates).
- [ ] Initial corners: `quadToView(page.corners ?? page.detectedCorners ?? fullImage, rotation)`.
- [ ] Dragging: Pointer Events, `setPointerCapture`, `touch-action: none`; 48 px touch radius, the nearest corner moves; clamp to 0..1.
- [ ] Loupe: 120 px round canvas above the finger (below it if near the top), 2× zoom, crosshair.
- [ ] Buttons: Cancel (back, no change), Reset (`detectedCorners` if any, else full image), Full image (`corners = null`), Apply (`quadFromView` → `isValidQuad` → `store.updatePage({corners})` → `processPage` warp path → back).
- [ ] Invalid quad: red outline, Apply disabled.
- [ ] Entry: "Crop" button in the page editor (disabled while the detector is unavailable, because warp needs OpenCV).

### 7. Settings
- [ ] Simple `<dialog>` from the header menu: "Auto crop" toggle (`localStorage` `autoCrop`), detector state (Loading / Ready / Unavailable + "Retry" which restarts the worker).

### 8. Tests and verification tools
- [ ] Extend `tests/fixtures/generate.sh`: at least 8 synthetic images (1600×1200 and 1200×1600 mixed) – `easy`: white paper with text on a dark / medium background, 0–25° rotation, mild perspective; `hard`: light background, strong shadow, a corner outside the frame, crumpled texture. `fixtures.json`: `{file, corners: [[x,y]×4] (px, TL-TR-BR-BL), difficulty}`. Plus `paper-perspective.y4m` for the fake camera.
- [ ] `tests/e2e/detect.spec.js`: for each fixture in the browser (`page.evaluate`, modules imported): `imageDataFrom` → `detector.detect` → `pickBestQuad` → compare: `easy` → every corner error < 2 % of the diagonal; `hard` → log a table, assert `null` or valid quad.
- [ ] `tests/run.sh repro <photo>` + `tests/e2e/repro.spec.js` (SPEC §14.1 "Repro"): draws candidates and the chosen quad onto the photo → `tests/output/repro-<name>.png`, prints scores. `tests/repro/README.md` explains how to drop photos there.
- [ ] `tests/e2e/scanner.spec.js`:
  1. Fake camera (perspective paper) → overlay polygon appears.
  2. Shot → page gets `processed`, thumbnail aspect ≈ paper aspect (±5 %).
  3. Corner editor: drag a corner (`page.mouse`) → Apply → thumbnail aspect changes.
  4. Rotated (90°) page: in the editor the visible TL handle is in the top-left quadrant.
  5. Full image → `corners === null`, image has the original aspect.
  6. Auto crop off → new shot is not cropped.
  7. Detector failure (`page.route` blocks `vendor/opencv.js`) → app still captures and exports, Crop disabled, toast shown, Diagnostics says `unavailable`.
  8. Export → PDF pages have the straightened aspect.
  9. Offline after the first full load → detection still works (opencv from the SW cache).
- [ ] Auth suite addition: session expired before opencv loads → detector `unavailable` + session banner, no crash.
- [ ] New `shot` scenarios: `crop`, `crop-invalid`, `camera-overlay`, `grid-processing`, `settings`. Review the screenshots.

### 9. Wrap-up
- [ ] `README.md`, `CLAUDE.md` "Status", this checklist. Record the final `MIN_QUAD_SCORE` and Canny/Otsu parameters in the SPEC.
- [ ] Hand over the manual checklist (below). Ask the user to send badly detected photos (they can go to `tests/repro/`, then `tests/run.sh repro`), so detection can be tuned against real images.

---

## Manual checklist for the user
1. White A4 sheet on a dark desk, from above → green outline stable? Photo appears straightened?
2. Same at a steep angle → straight and readable?
3. On a light desk / white cloth → found? If not, can the corner editor fix it?
4. Sheet with a shadow (the phone's own shadow) → detected?
5. Receipt / business card (small paper) → detected? (Small areas probably not – then crop by hand.)
6. Corner editor by finger: is the loupe precise? Does the page scroll while dragging (it must not)?
7. Crop a rotated page afterwards → corners in the right place?
8. 10 pages quickly → processing keeps up, app doesn't freeze?
9. After the first start, how long until the scanner is ready (Settings shows it)? Also on a weaker phone.
10. Installed app, airplane mode (after it was used online once) → detection still works?
11. Problems → Diagnostics report + the photo if possible.

## Risks, tips
- OpenCV.js may take 1–5 s to load and use 100+ MB of memory; watch weak iPhones. If it is a problem, a custom build with only the needed modules is an option (do not start with that).
- If the 4.10.0 build exposes `cv` as a Promise, `cv.Mat` exists only after `await` – `cvReady()` handles it.
- `warpPerspective` on a 3000 px image takes 0.3–1.5 s on a phone; acceptable in the queue.
- Detection on light backgrounds often fails – expected; the corner editor is the answer. Don't spend too long on perfect detection; more important is that it **rarely returns a wrong quad** (prefer `null`).
