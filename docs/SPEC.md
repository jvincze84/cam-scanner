# Cam Scanner PWA – Specification

This document describes the whole application (all three phases). Implementation steps are in `PLAN1.md`, `PLAN2.md`, `PLAN3.md`; development rules are in `../CLAUDE.md`.

Notation: **[P1]**, **[P2]**, **[P3]** = the phase in which a part is built.

---

## 1. Goal and scope

A document scanner that runs in the phone's browser:
1. The user shoots several pages in a row with the phone camera.
2. The app detects the sheet of paper, crops the background and corrects the perspective. [P2]
3. Per page the user can rotate, reorder, delete, and adjust the corners by hand. [P2]
4. The result is downloaded, shared (e-mail, Drive, messengers…) or uploaded to the server as a PDF.

**Principles**
- Private and offline-capable: **no application backend**, all processing on the device. The server serves static files and, on explicit user action, stores uploaded PDFs (§7.1).
- Fast and simple: few buttons, large touch targets (min 44×44 px), one-handed use.
- Robust: if something is unsupported (`ImageCapture`, torch, Web Share…) fall back silently to a simpler path.
- Works behind an authenticating reverse proxy (NetBird locally, oauth2-proxy in Kubernetes later) – see §10.

**Non-goals:** OCR, cloud sync, user accounts, in-app authentication, multi-language UI, auto-capture, native app, desktop-optimized UI, Kubernetes manifests (until the user asks).

---

## 2. Target platforms

| Platform | Expectation |
|---|---|
| Android, Chrome (current) | Primary. In the browser and installed. |
| iOS / iPadOS Safari 16.4+ | Primary. In the browser and "Added to Home Screen". |
| Desktop Chrome / Firefox | Must work (development, e2e tests) with a webcam or file import. |
| Samsung Internet, Firefox Android | Should be usable; not tested specifically. |

Without a secure context (HTTPS or `localhost`) the camera is unavailable: the app must say so and offer file import.

---

## 3. User flows

### 3.1 Scan a new document (main flow)
1. Open the app → **Document** screen (empty state: big "Scan" button + "Import from gallery").
2. "Scan" → **Camera** screen with live preview. [P2] The detected paper outline is drawn in green.
3. Shutter → short flash animation, the thumbnail appears in the corner with a counter ("3"). The user can keep shooting immediately (processing happens in the background).
4. "Done" (or Android back) → back to the Document screen, pages in a grid.
5. [P2] Pages being processed show a small spinner; when done the thumbnail switches to the straightened image.
6. "Export PDF" → **Export** dialog (file name, page size, quality) → "Create PDF" → done → "Share", "Upload" or "Download".

### 3.2 Edit a page
- Document screen: holding a page and dragging it moves it (`js/ui/sortable.js`). The other pages make room, the grid scrolls near its top / bottom edge, Escape or an interrupted touch cancels. A short tap opens the page.
- Tap a thumbnail → **Page editor**: large preview, toolbar at the bottom:
  - ⟲ / ⟳ rotate by 90° (visible immediately),
  - ◀ / ▶ move the page backward/forward in the order,
  - 🗑 delete (no confirmation, but a 5 s "Undo" toast),
  - [P2] ✂ **Crop** → Corner editor,
  - [P3] filter strip (Original / Enhanced / Grayscale / B&W).
- Top: back arrow, "Page 2 / 5", previous/next buttons. Swipe on the preview (as built 2026-12-05, user request): left = next, right = previous; the image follows the finger (with resistance at the first / last page); a page change needs 20 % of the width or a quick flick; vertical drags are ignored (`touch-action: pan-y pinch-zoom` on the preview).

### 3.3 Corner editor [P2]
- Full screen; the image (rotated according to the page rotation) fitted; outside the quad a translucent dark overlay; 4 draggable corner handles.
- While dragging, a loupe shows the corner area at 2× above the finger.
- Buttons: "Cancel", "Reset" (detected corners), "Full image" (no crop), "Apply".
- Invalid quad (non-convex / self-intersecting): red outline, "Apply" disabled.

### 3.4 Import from gallery
- "Import" → `<input type="file" accept="image/*" multiple>` → selected images become new pages at the end, in selection order. [P2] They go through paper detection too.

### 3.5 Fallback camera (system camera)
- If `getUserMedia` is unavailable or denied: "Use system camera" → `<input type="file" accept="image/*" capture="environment">`; the phone's own camera app opens, the result becomes one page.

### 3.6 Diagnostics [P1]
- Menu → "Diagnostics": app version, environment, capabilities, camera settings, service-worker state, auth probe, recent errors. "Copy report" copies a JSON report the user can paste into the chat. Purpose: let the developer (model) see what the user's phone actually does. Details: §14.3.

### 3.7 Saved documents [P3]
- **Library** screen: documents list (first page thumbnail, name, page count, date). Open, rename, delete, export. Every change is saved automatically.
- In P1–P2 there is a single in-memory document; if it has pages, reloading/closing triggers the browser warning (`beforeunload`). "New document" (with confirmation) clears it.

---

## 4. Screens and UI

A single `index.html`; every screen is a `<section data-screen="...">`, one visible at a time. `router.js` handles switching and **history**:
each screen change does `history.pushState({screen})`, `popstate` goes back. So the Android back button and the iOS back swipe behave as expected and do not close the app.

| Screen | `data-screen` | Phase |
|---|---|---|
| Document (page grid) | `home` | P1 |
| Camera | `camera` | P1 (P2: outline overlay) |
| Page editor | `page` | P1 (P2: Crop button, filters, swipe) |
| Export dialog | `export` (modal `<dialog>`) | P1 |
| Diagnostics | `diagnostics` | P1 |
| Uploaded files | `uploads` | P1 |
| Corner editor | `crop` | P2 |
| Settings | `settings` (simple `<dialog>`) | P2 (auto-crop toggle), extended in P3 |
| Library | `library` | P3 |

**Visual direction**: dark camera screen; the rest follows the system theme (`prefers-color-scheme`); every colour is a CSS variable (`:root` + `@media (prefers-color-scheme: dark)`). System font. Inline SVG icons (no icon font). Bottom toolbars near the thumb, respecting `env(safe-area-inset-*)` (notch / home indicator). `viewport-fit=cover`.

**Document screen**: header (document name, menu: New document, Settings [P2], Install app, Browse uploaded, Diagnostics), 2–3 column grid of A4-ratio thumbnails (`object-fit: contain`) with page numbers, last tile "+ Scan", below it the reorder hint (2+ pages) and the version. Empty state: Scan, Import from gallery, Browse uploaded. Bottom bar: "Scan", "Import", "Export PDF" (disabled without pages).

**Camera screen**: full-screen `<video>` with **`object-fit: contain`** (black bars – what you see is what is captured, and the P2 overlay mapping is trivial). Bottom: thumbnail + counter (tap = Done), large round shutter, torch button (only if supported). Top: close (X).

**Toast**: bottom, 3–5 s, optional action button ("Undo", "Reload"). One at a time.

**Banner** (top, persistent until dismissed): used for "Session expired" and "Update available" (§10.4, §11).

---

## 5. Data model

```js
// Document
{
  id: string,            // crypto.randomUUID()
  name: string,          // default: "Scan 2026-12-04 15:30"
  createdAt: number,     // Date.now()
  updatedAt: number,
  pageIds: string[]      // order
}

// Page
{
  id: string,
  original: Blob,        // JPEG, long side <= MAX_STORE_SIDE, EXIF orientation applied; NEVER changes
  width: number, height: number,   // size of original in px
  rotation: 0|90|180|270,          // clockwise, applied AFTER the warp
  corners: null | [{x,y},{x,y},{x,y},{x,y}],  // [P2] normalized (0..1), relative to the UNROTATED original; order TL,TR,BR,BL; null = full image
  detectedCorners: null | [...],   // [P2] result of auto detection ("Reset" goes back to this)
  processed: Blob|null,            // [P2] warped JPEG (cache, regenerable from corners); null = no crop or still processing
  filter: 'original'|'enhance'|'gray'|'bw',   // [P2, D31] new pages: Settings default
  filtered: Blob|null,             // [P2] cache
  thumb: Blob,                     // THUMB_SIDE JPEG, output of the full pipeline (incl. rotation)
  status: 'ready'|'processing'|'error',
  createdAt: number
}
```

- P1–P2: `store.js` keeps everything in memory (`Map` + `pageIds` array). P3: the same in IndexedDB (`db.js`), see §12.
- `store` is a simple `EventTarget`: `change` events with `{type, pageId}` detail; the UI re-renders on these – UI modules do not call each other.
- Cache invalidation: `corners` changes → `processed`, `filtered`, `thumb`; `filter` changes → `filtered`, `thumb`; `rotation` changes → `thumb` only.

### Constants (`js/config.js`)
| Name | Value | Note |
|---|---|---|
| `MAX_STORE_SIDE` | 3000 | long side of the stored original; stays below the iOS canvas limit (16.7 MP) |
| `THUMB_SIDE` | 400 | thumbnail |
| `PREVIEW_SIDE` | screen long side × `devicePixelRatio`, max 2000 | editor preview |
| `DETECT_SIDE` | 800 | [P2] still-image detection resolution |
| `LIVE_DETECT_SIDE` | 360 | [P2] live overlay resolution |
| `LIVE_DETECT_INTERVAL_MS` | 200 | [P2] doubles (up to 1600) while a live detect takes > `LIVE_SLOW_MS` = 400 |
| `MIN_QUAD_SCORE`, `MIN_QUAD_AREA` | 0.35, 0.15 | [P2] tuned with `tests/fixtures/detect` and real photos in `tests/repro` (D26) |
| `FILTER_*` (worker) | 200 px, 7 %, ±25 %, ×1.08 | [P2] filters (§6.6, D31); tuned with `tests/run.sh filter` |
| `BLUR_MAX_ANISOTROPY`, `BLUR_MIN_ENERGY` | 0.07, 15 | [P2] motion blur warning (§6.7, D29) |
| `DETECTOR_START_DELAY_MS`, `DETECTOR_WAIT_MS`, `DETECTOR_LOAD_TIMEOUT_MS` | 1000, 30000, 120000 | [P2] start after app start; how long a new page waits for a loading scanner; then `unavailable` |
| `DETECT_TIMEOUT_MS`, `WARP_TIMEOUT_MS` | 5000, 20000 | [P2] |
| `CROP_TOUCH_RADIUS`, `LOUPE_SIZE`, `LOUPE_ZOOM` | 48 px, 120 px, 2 | [P2] corner editor |
| `JPEG_QUALITY_STORE` | 0.9 | |
| `EXPORT_PRESETS` | `small: {maxSide: 1400, quality: 0.7}`, `standard: {maxSide: 2000, quality: 0.82}`, `high: {maxSide: 3000, quality: 0.9}` | |
| `UNDO_TIMEOUT_MS` | 5000 | |
| `NAV_NETWORK_TIMEOUT_MS` | 4000 | SW navigation network-first timeout (§11); defined in `sw.js` |
| `LOG_BUFFER_SIZE` | 100 | diagnostics ring buffer |
| `LONG_PRESS_MS`, `LONG_PRESS_SLOP` | 350, 8 px | start of a drag in the grid |
| `DRAG_EDGE`, `DRAG_SCROLL_STEP` | 60 px, 10 px/frame | auto-scroll while dragging |
| `UNDO_TIMEOUT_MS`, `TOAST_TIMEOUT_MS` | 5000, 4000 | |
| `TAKE_PHOTO_TIMEOUT_MS` | 3000 | |
| `PROBE_MIN_INTERVAL_MS` | 60000 | session probe |
| `DOWNLOAD_URL_TTL_MS` | 60000 | |

---

## 6. Image pipeline

```
original (Blob)
  └─[P2] corners != null → perspective warp (worker, OpenCV) → processed (Blob)
       └─[P3] filter != 'original' → filter (worker) → filtered (Blob)
            └─ rotation → canvas rotate → output (preview / thumb / PDF page)
```

`render.js`:
```js
// Returns a JPEG Blob (or a canvas if opts.as === 'canvas') – the pipeline output,
// long side <= opts.maxSide. Source: page.filtered ?? page.processed ?? page.original.
// opts.stage: 'final' (default) | 'original' (skip crop/filter – used by the corner editor)
export async function renderPage(page, { maxSide, quality = 0.9, as = 'blob', stage = 'final' }) {}
```
- If a required cache is missing (e.g. `processed` still being computed) use the previous level's image (the UI shows the `processing` state).
- Rotation: canvas `translate` + `rotate`; for 90/270 width and height swap.
- Resizing: `createImageBitmap(blob, {resizeWidth, resizeHeight, resizeQuality: 'high'})`; where unsupported (older Safari) canvas `drawImage` with step-wise halving (sharper for large reductions).

### 6.1 Capturing a photo (`camera.js`) [P1]
```js
getUserMedia({ audio: false, video: {
  facingMode: { ideal: 'environment' },
  width: { ideal: 3840 }, height: { ideal: 2160 }
}})
```
- `OverconstrainedError` → retry with `{ video: { facingMode: 'environment' } }`, then `{ video: true }`.
- `NotAllowedError` → message ("Camera access was denied…") + "Use system camera" and "Import" buttons.
- `NotFoundError` / insecure context → same.
- Capture: if `ImageCapture` exists (Android Chrome), `takePhoto()` → full sensor resolution Blob; on error/absence/3 s timeout draw the video frame on a canvas (`videoWidth × videoHeight`). `takePhoto()` can be slow (1–2 s) on some phones: do not disable the shutter meanwhile; reserve a sequence number on tap and insert the page at that position when done.
- After capture: `createImageBitmap(blob, { imageOrientation: 'from-image' })` (EXIF), resize to `MAX_STORE_SIDE`, JPEG `JPEG_QUALITY_STORE`, thumbnail → `store.addPage()`.
- Torch: if `track.getCapabilities?.().torch` → torch button, `track.applyConstraints({ advanced: [{ torch: on }] })`.
- Stop: `stream.getTracks().forEach(t => t.stop())` when leaving the screen and when `document.visibilityState === 'hidden'`; restart when coming back.
- Record the actual track settings (`track.getSettings()`: width, height, facingMode) and capture path (ImageCapture / canvas) in the log for Diagnostics.
- Autofocus [P2]: if `getCapabilities().focusMode` offers `continuous` and it is not active, `applyConstraints({ advanced: [{ focusMode: 'continuous' }] })` (Diagnostics: `camera.focusMode`).
- **Shutter** [P2, D32]: the photo is taken at once on tap. `takePhoto()` takes 0.5–1 s on some phones (Honor 600 Pro: 0.7 s), so from the tap until the Blob arrives the shutter pulses and "Hold still…" is shown; the white flash marks the end. (A "steady shutter" that first waited for a calm preview was removed – D28 → D32.)

### 6.2 Paper detection [P2]
Done by `detect-worker.js` (classic worker, `importScripts('../vendor/opencv.js')`). Input: `ImageData` scaled to `DETECT_SIDE` or `LIVE_DETECT_SIDE` long side (buffer passed as *transferable*). Output: **a list of candidate quads** in pixel coordinates; selection and ordering happen on the main thread in `geometry.js` (testable).

Algorithm (as built after tuning on real photos, D26). `k` = long side / 60 (odd), at `DETECT_SIDE` = 800 → 13 px.
1. **Maps**: grey; `clean` = grey `morphologyEx(CLOSE, k×k)` + blur (text, table rules and thin texture vanish, the sheet becomes one flat area – a table border can no longer be mistaken for the sheet); `median` = `medianBlur(grey, k)` (patterned backgrounds such as lace turn flat grey); `satClean` = HSV saturation `OPEN(k×k)` + blur (paper is grey/white, desks are often coloured); `texture` = blur(|grey − median|) (busy background vs. smooth paper margin).
2. **Contour candidates**: Canny on `clean` (40/120, 12/36), `median` (20/60) and `satClean` (30/90, 10/30) → dilate → a 1 px **frame** is drawn so a sheet leaving the photo still closes → `findContours(RETR_LIST)`; Otsu (both polarities) on `clean`, `median`, `satClean` + `OPEN(k×k)` and the smooth region of `texture` → `RETR_EXTERNAL`. Per map the 6 largest contours (10–98.5 % of the image) → **convex hull** → `approxPolyDP` with ε = 1, 2, 3.5, 5, 8 % of the perimeter until 4 corners (the hull ignores dents: shadows, fingers, folded corners).
3. **Line candidates**: the union of the high-threshold Canny maps, dilated → `HoughLinesP` (votes 15 %, min length 20 % of the short side, gap 2 %) → near-horizontal / near-vertical (≤ 30° tilt) groups, duplicates merged, the 8 best per group by length × min(1, max(0.3, brightness step / 40)) – the step is the median-map difference 2 % of the diagonal to both sides; edges of text blocks have paper on both sides and would otherwise crowd the real top / bottom edge out (D35) → every pair × pair intersected (corners may lie ≤ 2 % outside, then clamped). Finds sheets whose outline touches clutter or a patterned background and never closes.
4. **Filter + measurements** (worker): convex, ≥ 15 % area, interior angles 45°…135°, near-duplicates (1 %) once; a coarse edge support (12 samples per side) for all, the 40 best get the full measurements:
   - `support[i]` 0..1: share of 48 samples along side *i* with a Sobel response ≥ 32 **across** the side (searched ± long side / 120), counted per polarity (a real sheet edge is brighter / less saturated on the same side all along; texture flips). A side on the photo border counts 0.5.
   - `contrast[i]` = `{bright, busy, sat, tex, lum, out, outTex}`: median brightness difference of the strips 2 % of the diagonal inside / outside (`median` map), the same for `texture`, the saturation inside, the texture and brightness inside (`tex`, `lum`), the brightness and texture outside (`out`, `outTex`). `bright`/`busy`/`out`/`outTex` are `null` for a side at the photo border.
- `geometry.js`:
  - `orderCorners(pts)`: clockwise by angle around the centroid, starting at min(x + y) – one rule for every case.
  - `scoreQuad(quad, imgW, imgH)` → 0..1 = area × angle × aspect − border: area ratio < 15 % or > 97 % (the frame itself) → 0, else 0.5 … 1 (rising up to 85 %, so of two convincing outlines – the sheet and a table on it – the larger wins); angle score 1 − Σ max(0, |a − 90°| − 30°) / 30°; aspect (short / long side) < 0.2 → 0, full from 0.4; −0.1 per corner within 2 px of the border; convexity required.
  - `sideQuality(support, contrast)` per side = support × separation × desk: separation = 0.1 + 0.9 × min(1, bright / 30) (a fold, a table rule or a shadow line has paper on both sides); desk = 1 … 0.2 when the inner strip is more than 25 more saturated than the least saturated side's (a strip of coloured desk included); × (1 − 0.8 × busy × dark) for **background inside** (D35): busy = inner `tex` more than 6 above the smoothest side's (full at +12), dark = inner `lum` more than 40 below the brightest side's (full at +30) – a table border below the sheet or a stack of sheets beside it has lace / cloth inside, while dense text near the edge is busy but still bright; × (1 − 0.6 × inside) for a side **inside the sheet** (D35): the outer strip is smooth (`outTex` ≤ smoothest `tex` + 6) and brighter than the inner one by more than 15 (full at +30) and the inner `lum` is more than 20 below the brightest – the top of a grey header box with the paper margin beyond it. `supportFactor` = ½ mean + ½ min of the four.
  - `rankQuads` score = `scoreQuad` × `supportFactor`; `pickBestQuad` → the best, or `null` if its score < `MIN_QUAD_SCORE` = 0.35.
  - Results after D35 (2026-12-07): synthetic fixtures – every easy and hard case (incl. a grey header box) < 1 % corner error except "corner outside the frame" (`null`); real photos 40 annotated: mean IoU 0.948 (0.913 before D35 on the same set), 38 ≥ 0.9.
  - Results before D35: synthetic fixtures – every easy and hard case < 0.25 % corner error except "corner outside the frame" (`null`). Real photos (`tests/repro`, 16 annotated sheets on wood, lace and patterned cloth incl. folded, wrinkled, shadowed ones + 8 crops without a sheet): the top-ranked candidate is right (IoU ≥ 0.92) on all 16; 15 pass the threshold (the 16th scores 0.25 → no crop, fix in the corner editor); no false positive on the 8 empty crops (max 0.31).
  - Detection takes ~0.5–0.8 s at 800 px in desktop Chromium (Docker) – it runs in the background after the shot; the live outline uses 360 px.
- Stored normalized (`/ width`, `/ height`) in `page.corners` and `page.detectedCorners`. `null` → no crop (full image).
- Priority: rather return `null` than a wrong quad.

### 6.3 Perspective correction (warp) [P2]
- Corners are clamped to 0..1; a quad equal to the full image is stored as `null`. Changing corners clears `processed` at once and sets `status: 'processing'`.
- `geometry.outputSize(cornersPx)`: width = max(|TL–TR|, |BL–BR|), height = max(|TL–BL|, |TR–BR|), scaled proportionally to fit `MAX_STORE_SIDE`. Optional `snapAspect`: if within 3 % of A4 (1:√2) or Letter, snap to it.
- Worker: `getPerspectiveTransform(src, dst)` → `warpPerspective(INTER_LINEAR, BORDER_REPLICATE)` on the **full-resolution** original → `ImageData` back → main thread: canvas → JPEG → `page.processed`.
- Every `cv.Mat` is `delete()`d (`try/finally`).

### 6.4 Live outline on the camera [P2]
- **Off by default** (Settings → "Live outline", `localStorage.liveOutline`, D27): detection runs on the still after every shot anyway; the preview loop costs battery and CPU and the outline was confusing when it differed from the final crop.
- Every `LIVE_DETECT_INTERVAL_MS`, **only if the worker is idle**: video frame → `LIVE_DETECT_SIDE` canvas → `ImageData` → detect.
- Smoothing: per-corner exponential moving average (α = 0.5); after 3 consecutive misses the overlay hides.
- Drawing: an `<svg>` over the video, `viewBox` = intrinsic video size, `preserveAspectRatio="xMidYMid meet"` – this matches `object-fit: contain` exactly, no extra coordinate math.
- The live result is **not** used for the captured image: after the shot, detection runs again on the still at `DETECT_SIDE`.
- No outline while auto crop is off. A fresh `ImageData` per frame is unavoidable (`getImageData` always allocates and the buffer is transferred to the worker); the canvas is reused.

### 6.5 Rotation vs. corners [P2]
Corners are always stored relative to the unrotated original. The corner editor shows the rotated view, so `geometry.js` maps normalized points:
| rotation | `toView(x, y)` | `fromView(u, v)` |
|---|---|---|
| 0 | (x, y) | (u, v) |
| 90 | (1−y, x) | (v, 1−u) |
| 180 | (1−x, 1−y) | (1−u, 1−v) |
| 270 | (y, 1−x) | (1−v, u) |

Unit test: `fromView(toView(p)) == p` for every rotation. Mapping a whole quad also requires **re-ordering** (after rotation the TL corner is a different point).

### 6.7 Motion blur warning [P2, D29]
- The worker also returns `sharpness = {energy, anisotropy}` for the middle 60 % of the detection image: RMS Sobel energy along x and y; anisotropy = min / max of the two. Text has edges in every direction; shaking smears them along one axis.
- `geometry.isBlurry`: energy ≥ `BLUR_MIN_ENERGY` (15, below that the picture is almost blank) and anisotropy < `BLUR_MAX_ANISOTROPY` (0.07). Measured: a shaken real page 0.04; sharp pages ≥ 0.135 (pages full of horizontal table rules are the lowest). Only computed when detection runs (auto crop on).
- `page.blurry = true` → amber "!" badge on the tile, a note under the editor preview, and – while the camera screen is open – a toast "Page N looks blurry … Delete it and shoot again?" with a Delete action.

### 6.6 Filters [P2, brought forward from P3 – D31]
Per page `filter`: `original` | `enhance` (default for new pages, Settings → "Filter for new pages") | `gray` | `bw`. In the worker (`filter` message), on `processed ?? original` at `MAX_STORE_SIDE` → `filtered` JPEG. Without the scanner the page stays unfiltered.
- **Printed fills** (D36): a grey area printed on the page (a header box with white lettering) is not a shadow. On the 200 px copy: median 5 of V (thin dark text and thin light lettering vanish) below 0.92 × paper level → close 5 → eroded twice → components ≥ 1 % of the page; a component is print when more than 2 % of its interior is lettering (lighter than its median by ≥ max(16, ½ of the way to the paper)) **and** it does not touch the page edge (shadows are cast from outside and enter over the edge; 6 px of the small copy) unless it is a clean rectangle (core area / bounding box ≥ 0.8; shadows measured 0.55–0.76). The mask is dilated back and grown sideways row by row while the median stays below 0.96 × paper (a fill lit unevenly is only partly below 0.92). Inside the mask the background is **interpolated from the paper around it** (normalized Gaussian over 35 % of the long side) × the paper gain 1.08 – the fill keeps its real tone (the gain would burn a light fill white), and a shadow across the area is still compensated. Measured: header boxes 6–17 % lettering; the faint corner shadows of the user's 2026-12-07 19:08 pages 5–6 % but touching the edge (that version made them stay visible on pages 2–7).
- **Paper background** (all three): on a 200 px copy, V = max(R, G, B) (coloured print is bright in its own channel, so it is not mistaken for shadow) → morphological `CLOSE` with a disc of 7 % of the long side (removes text, rules, signatures; keeps the position of a shadow edge) → light blur (k / 3). The same per channel gives the local paper colour, limited to ±25 % around the global paper colour (mean of the pixels close to the estimate) – shadows under daylight are bluish, lamp light is warm, but a large coloured band must not be whitened. Upscaled linearly.
- `enhance`: each channel / its background × 255 × 1.08 (paper texture and noise clip to white) → black point: the darkest 1 % → 0 (at most 110).
- `gray`: the same, then grey + black point.
- `bw`: `gray` → blur 3×3 (halftone dots of grey cells) → black where darker than the local mean − 22 (`adaptiveThreshold(MEAN_C, block ≈ long side / 40)`) or below 60. Grey table cells turn white with black text.
- Measured on the user's pages (`tests/run.sh filter`): hand, phone and window shadows disappear, a faint trace remains along sharp shadow edges; the lamp's orange cast is removed; a saturated blue logo band gets somewhat lighter. ~0.4–0.8 s per page in desktop Chromium (Docker).
- Page editor: a chip row Original / Enhanced / Grey / B&W + "All pages" (applies the current page's filter to every page). Changing the filter re-runs only the filter step (`enqueue(id, {detect: false, warp: false})`); new corners clear `processed` and `filtered`.

---

## 7. PDF export (`pdf.js`, `share.js`) [P1]

- Library: `pdf-lib` (`vendor/pdf-lib.min.js`, UMD → `window.PDFLib`), loaded lazily on first use by injecting a `<script>`.
- Per page: `renderPage(page, preset)` → JPEG bytes → `pdfDoc.embedJpg()` (no re-encoding) → page.
- Page size options:
  - **A4** (default): 595.28 × 841.89 pt, orientation per page matches the image aspect, image scaled to fit and centred, white margin only where the aspect differs.
  - **Fit to image**: page has exactly the image aspect, long side 841.89 pt (physically about A4).
- Metadata: `setTitle(name)`, `setCreator('Cam Scanner PWA')`, `setProducer('Cam Scanner PWA ' + APP_VERSION)`.
- File name: pure function → `"2026-12-04_15-30-05.pdf"` (`YYYY-MM-DD_HH-MM-SS`); editable; `sanitizeFileName` replaces forbidden characters (`/\:*?"<>|` and control chars), ensures `.pdf`.
- Progress: "Page 3 / 10". Process page by page and release intermediate Blobs.
- Sharing (`share.js`), after the PDF is ready, buttons (plus "Upload", §7.1):
  - "Share" – only if `navigator.canShare?.({ files: [file] })` → `navigator.share({ files: [file], title: name })`. `AbortError` (user closed the sheet) is not an error.
  - "Download" – always: `URL.createObjectURL` + `<a download>`; `revokeObjectURL` after 60 s.
  - **Important**: never call `share()` automatically right after generation – the user activation has expired by then (especially on iOS). A separate tap is required.
- Optional (if cheap): "Export as images" – share/download JPEGs per page.

### 7.1 Upload to the server (`upload.js`)
- Third button after the PDF is ready: `PUT upload/<encoded file name>` (relative URL, `redirect: 'manual'`), followed by the editable copy of the document `PUT upload/<same name>.zip` (§7.4, user request 2026-12-07).
- nginx (`dav_methods PUT`) writes to `/data/upload` (volume). Only `*.pdf` / `*.zip` names without slashes / leading dot; max 200 MB per file; files are world-readable.
- Never overwrites: existing name → 409 → the client retries as `name-2.pdf` … `name-20.pdf`. The ZIP always gets the PDF's name; if only the ZIP's name is taken (a left-over ZIP), the PDF just stored is deleted again and both move to the next number. If the ZIP upload fails, the PDF is deleted again (best effort) and the error is shown, so a retry does not leave a PDF without its copy. Progress and size cover both files.
- Success is only 201/204. Redirect or 401 → "session expired" + probe; network error, 413, other statuses → message, the button stays usable.
- Progress (as built 2026-12-05, user request): the PUT uses `XMLHttpRequest` (`upload.onprogress`; `fetch` cannot report upload progress) → a bar under the status line and "Uploading… 37 % of 128 KB". XHR follows redirects, so a redirect is recognized by `responseURL` ≠ the request URL (same-origin login page); a network error (login on another origin, CORS) is followed by `fetch('upload/', {redirect: 'manual'})` to tell an expired session from being offline. The same bar shows the PDF creation (page n / total).
- The published port without the auth proxy allows anonymous listing, download, upload and deletion – documented in README.

### 7.2 Browse uploaded files (`ui/uploads.js`)
- Screen `uploads`, opened with "Browse uploaded" (empty Document screen, below Import; also in the menu).
- List: `GET upload/` (nginx `autoindex_format json`), one row per document, newest first: the PDF's name, date, size (+ "editable" if `<name>.zip` exists), "Delete", "Import" (only with a ZIP, §7.4) and "Download". A ZIP without a PDF is a row of its own (Delete, Import). Other files are not shown. Refresh button; states loading / empty / error.
- Download: `GET upload/<name>` with `redirect: 'manual'`, accepted only as `application/pdf`, then saved from a Blob – an expired session shows the session banner instead of saving a login page or leaving the app (pages in memory survive).
- Delete (user request 2026-12-05): confirmation dialog naming the file (and its editable copy: both are deleted), then `DELETE upload/<name>` (`redirect: 'manual'`, success only 204); the row is removed, also if the file was already gone (404). Redirect / 401 → "session expired". No undo, no rename.
- The service worker never intercepts or caches `upload/`.

### 7.3 Copy to Google Drive (`drive/`, `upload.js` `driveCopy()` / `driveSyncAll()`) [user request 2026-12-06, D33]
Two separate actions, both **on request** (there is no background sync), both with a live log view:
1. **Save to Google Drive** in the export dialog (next to Upload): copies **only the PDF just made**. It first uploads the PDF to the server (skipped when "Upload" already did) and then copies `upload/<name>` to the Drive.
2. **Copy all to Google Drive** on the "Uploaded files" screen: copies every PDF on the server that is not on the Drive yet.
- **Same container as nginx** (user request): the image contains the static `rclone` binary (from the pinned official image `rclone/rclone:1.76.0`), `fcgiwrap` (apk) and the scripts in `drive/`. The entrypoint hook `40-drive.sh` writes `/tmp/drive/env` and `/tmp/drive/status.json` (`{"configured":true|false}`) and, if configured, starts `fcgiwrap`.
- **API** (nginx → fcgiwrap → `copy.cgi` / `sync.cgi`; POST only, exactly these two scripts):
  - `POST drive/copy?name=<percent-encoded file>.pdf` and `POST drive/sync` start a **background job** and answer `{"id":"…"}`; a refused request (name that is no plain `*.pdf` / has a path / leading dot / is not on the server) answers `400 {"error":"…"}`.
  - The job writes rclone's log to `/tmp/drive/jobs/<id>.log`, served as `drive/log/<id>.txt` (`no-store`); the last line is `::done ok` or `::done error <reason>`. Old logs (> 24 h) are removed when a job starts. Jobs run one at a time (`flock`; a waiting job logs "Another Google Drive copy is running, waiting…").
  - Why polling, not a streamed response: `fcgiwrap` buffers its output (measured: a log line written at t = 0 arrived at t = 4 s), and a job also survives a phone that goes to sleep or loses the connection. The app fetches the log every 0.7 s and shows new lines; 5 failed fetches in a row = "the connection was lost"; 30 min = give up.
  - `drive/status.json` (static file) tells the app whether to show the buttons; without it nginx answers `{"configured":false}` with status 200 (a 404 would be a console error in the browser). The service worker never intercepts `drive/`.
- **Copy only**: `rclone copy` / `copyto --ignore-existing` never deletes or changes anything on the Drive (a file deleted from the server stays on the Drive, an existing Drive file is not overwritten).
- Credentials: `secret/rclone.conf` (git- and docker-ignored, mounted read-only at `/secret`, **readable by uid 101**) with an OAuth remote (default name `gdrive`, `DRIVE_REMOTE`) of the user's own account, scope `drive`. **A service account cannot be used**: it has no storage quota, so the Drive answers `403 storageQuotaExceeded` when it creates a file in a normal My Drive folder (only Shared Drives work; tried 2026-12-06). The target folder is `DRIVE_FOLDER_ID` (`.env`). rclone works on a private copy of the config in `/tmp` (it rewrites it when it refreshes the token).
- UI: the log is a `<pre role="log">` (`ui/drive-log.js`, last 300 lines) that appears when an action starts: in the export dialog under the status line, on the Uploaded files screen under the button. The export dialog's log also shows the upload to the server; any option change (= new PDF) clears it.
- Tests: `tests/run.sh drive` starts the real image with an rclone `alias` remote standing in for the Drive and checks over HTTP (one file / accented name / no overwrite / refused names / POST only / sync / no delete / later files / lock + log readable while the job runs / broken Drive / unconfigured); `e2e/drive.spec.js` answers the endpoints itself; scenarios `export-drive-log`, `uploads-drive-log`.

- The editable copies (ZIP, §7.4) are **not** copied to the Drive (only `*.pdf`; D34).

### 7.4 Editable copy of a document (`archive.js`, `zip.js`) [user request 2026-12-07, D34]
- **Upload** (and "Save to Google Drive", which uploads first) stores next to `<name>.pdf` a `<name>.zip` with everything needed to make the document again:
  - `document.json`: `{ format: "cam-scanner-document", version: 1, app, name, createdAt, pages: [{ file, rotation, corners, detectedCorners, filter, blurry? }] }` (corners normalized to the unrotated original, as in §5);
  - `page-001.jpg` …: the pages' **originals** as stored in the app (JPEG, max 3000 px, EXIF orientation already applied) – not the cropped / filtered images, so the crop and filter can be changed again.
  - Entries are stored uncompressed (JPEGs do not get smaller); `zip.js` is a small writer / reader of our own (no new vendor library); the reader also accepts deflated entries (`DecompressionStream`), UTF-8 names, CRC-checked. No ZIP64 (< 4 GB).
- **Import** on the "Uploaded files" screen: `GET upload/<name>.zip` (accepted only as `application/zip`), then the document **replaces** the current one – if there are pages, a confirmation first ("Discard the 2 pages you have now and import a.zip?"). The pages get their original, rotation, corners, filter and blur flag; thumbnails come from the originals and the processing queue derives the warped / filtered images (no new detection when corners are known). The document is named after the file, and the export dialog suggests `<name>.pdf` (a new upload becomes `<name>-2.pdf` / `.zip`, nothing is overwritten). Then back to the Document screen with a toast "a.zip: 2 pages imported".
- Import progress (user request 2026-12-07): inside the row, a status line and a bar – "Downloading… 37 % of 391 KB" (streamed `fetch` body, total from `Content-Length` or the listing) for the first 70 % of the bar, then "Preparing page 3 / 16" (thumbnails) for the rest. The Import button shows "Loading…" and one import runs at a time; if the user left the screen meanwhile, the import still finishes (toast) without navigating.
- A ZIP that is no such copy (not a zip, no `document.json`, newer format version, missing page image, bad corners) → toast "This file cannot be imported: <reason>." and the current pages stay.
- Tests: `tests/unit/archive.test.mjs` (ZIP round trip, a deflated ZIP made by Python, CRC, manifest validation), `e2e/upload.spec.js` (both files stored, left-over ZIP, Import restores pages / rotation / filter / corners / name, import progress on a throttled connection, foreign ZIP refused, Delete removes both).

---

## 8. Modules and responsibilities

| Module | Responsibility | DOM? | Unit test |
|---|---|---|---|
| `main.js` | boot, register screens, global error handler (`error`, `unhandledrejection` → toast + `log.js`) | yes | – |
| `router.js` | `show(screen, params)`, `back()`, history | yes | e2e |
| `config.js`, `strings.js`, `version.js` | constants, texts, `APP_VERSION` | no | – |
| `log.js` | `log.info/warn/error(event, data)`, ring buffer (`LOG_BUFFER_SIZE`), `getEntries()`; also mirrors to `console` | no | yes |
| `store.js` | document + pages: `addPage`, `updatePage`, `removePage` (returns data for undo), `restorePage`, `movePage`, `rotatePage`, `clear`; `change` events | no (EventTarget) | yes (Node 22 has EventTarget) |
| `camera.js` | `start(videoEl)`, `capture()` → Blob, `stop()`, `torchSupported()`, `setTorch()`, `getInfo()` | yes | e2e (fake camera) |
| `image.js` | `loadBitmap(blob)`, `createCanvas`, `releaseCanvas`, `drawScaled(source, maxSide)`, `canvasToJpeg(canvas, q)`, `ingestImage(blob)`, `imageDataFrom(src, maxSide)` [P2] | yes (canvas) | e2e |
| `render.js` | `renderPage()` | yes (canvas) | e2e |
| `geometry.js` | `rotatedSize`, `fitRect`, `scaleToFit`, `pdfPageLayout`, `normalizeRotation`; [P2] `orderCorners`, `isConvex`, `isValidQuad`, `quadArea`, `interiorAngles`, `scoreQuad`, `pickBestQuad`, `normalizeQuad`/`denormalizeQuad`, `toView`/`fromView`, `quadToView`/`quadFromView`, `outputSize`, `snapAspect`, `emaQuad` | **no** | **yes** |
| `util.js` | `makeFileName(date)`, `numberedFileName`, `archiveName`, `sanitizeFileName`, `defaultDocName(date)`, `formatDateTime`, `formatBytes`, `parseListing`, `debounce`, `uid` | no | yes |
| `pdf.js` | `buildPdf(pages, {pageSize, preset, name, onProgress})` → Blob | no (uses render) | e2e (PDF checked with pdf-lib in Node) |
| `zip.js` | `createZip(entries)` → Blob, `readZip(blob)` → Map, `crc32` | no | yes |
| `archive.js` | `buildArchive(pages, {name})` → ZIP Blob, `readArchive(blob)`, `parseManifest`, `ArchiveError` (§7.4) | no | yes |
| `upload.js` | `uploadDocument(pdf, zip)` → stored PDF name, `listUploads()`, `fetchUpload(name)`, `deleteUpload(name)`, `UploadError` | no | e2e (`upload`, `auth`) |
| `share.js` | `canShareFile(file)`, `shareFile(file)`, `download(blob, name)` | yes | e2e (download path) |
| `pwa.js` | SW registration, update detection, `beforeinstallprompt`, iOS install hint, auth probe (§10.4) | yes | e2e (`auth` suite) |
| `ui/diagnostics.js` | collects and renders the report (§14.3), "Copy report" | yes | e2e |
| `detector.js` [P2] | worker lifecycle (lazy start), `ready()`, `detect(imageData)`, `warp(imageData, corners, w, h)`, request-id promises, timeouts, `state` | yes (Worker) | e2e |
| `detect-worker.js` [P2] | load OpenCV, `detect`, `warp`, [P3] `filter` | worker | e2e with fixtures |
| `processing.js` [P2] | per-page queue: detect → warp → thumb | yes | e2e |
| `ui/sortable.js` | long press + drag reordering of the grid (§3.2) | yes | e2e (`reorder`) |
| `ui/*.js` | per screen: DOM, event handlers, store subscription (`home`, `camera-view`, `page-editor`, `export-dialog`, `uploads`, `diagnostics`; helpers `dom`, `toast`, `confirm`, `importer`, `thumbs`) | yes | e2e |

Processing [P2]: `ingestImage` returns new pages with `status: 'processing'`; `processing.js` picks them up from the store's `add` event (a page restored by Undo keeps its status, so finished pages are not processed again). Export waits for the queue (`whenIdle`), so the PDF gets the straightened pages. The home grid patches a tile in place on `update` / `rotate` events and postpones a full rebuild until a running drag ends.

Worker message protocol [P2]:
```js
// main → worker
{ id: 7, type: 'detect', image: ImageData }                    // image.data.buffer transferable
{ id: 8, type: 'warp', image: ImageData, corners: [[x,y]×4], outW, outH }
{ id: 9, type: 'filter', image: ImageData, filter: 'bw' }      // [P3]
// worker → main
{ type: 'ready', version: cv.getBuildInformation ? '4.x' : '' } | { type: 'loadError', message }
{ id: 7, ok: true, result: { candidates: [{ points: [[x,y]×4], source: 'canny'|'otsu'|'sat'|'texture'|'lines', support: [4×0..1], contrast: [4×{bright, busy, sat}] }], sharpness: { energy, anisotropy } } }
// { type: 'detect', debug: true } also returns maps: [{name, width, height, data}] (repro --maps)
{ id: 8, ok: true, result: ImageData }
{ id: 7, ok: false, error: 'message' }
```

OpenCV initialization in the worker (as built, D21):
```js
importScripts('../vendor/opencv.js');
function cvReady() {   // never `await cv`: 4.10.0's Module.then() hands over a thenable -> endless loop
  return new Promise((resolve) => {
    if (self.cv?.Mat) return resolve();
    if (typeof self.cv?.then === 'function') self.cv.then((m) => { if (m?.Mat) self.cv = m; resolve(); });
    else self.cv.onRuntimeInitialized = resolve;
  });
}
```
Start loading OpenCV after app start, when idle (`requestIdleCallback` / `setTimeout`), not on the first photo. If it fails (network, memory, auth redirect) the app keeps working at P1 level: no auto crop, Crop button disabled, toast "Scanner unavailable".

---

## 9. Container and local run

- **Image**: `nginxinc/nginx-unprivileged:alpine` (non-root, port **8080**). Multi-stage `Dockerfile`:
  1. `alpine` + `curl` → `scripts/fetch-vendor.sh` (pinned versions + sha256; mismatch fails the build); compute `VERSION` = first 12 chars of a sha256 over all app files + vendor (+ build arg `VERSION_SUFFIX`, tests only); generate the SW precache list; `sed` `__VERSION__` into `sw.js`, `js/version.js` and `index.html`; write `version.json` (`{"version": "...", "builtAt": "<UTC ISO>"}`).
  2. nginx-unprivileged: copy the result + `nginx.conf` (`/etc/nginx/conf.d/default.conf`).
- **nginx.conf**:
  - `listen 8080;` root `/usr/share/nginx/html`.
  - MIME: `application/manifest+json` for `.webmanifest`, `application/javascript` for `.js`/`.mjs`, `application/wasm` for `.wasm`.
  - `Cache-Control: no-cache` for `index.html`, `sw.js`, `manifest.webmanifest`, `version.json`, `js/version.js`; others `max-age=3600` (the service worker handles updates).
  - `Service-Worker-Allowed` not needed (sw.js is at the root of the app).
  - `Permissions-Policy: camera=(self)`; no header that blocks the camera.
  - `location = /healthz { return 200 "ok"; }` (relative to the server root; used by the compose healthcheck and later Kubernetes probes).
  - gzip for js/css/html/json (opencv.js compresses to ~3 MB).
  - No `try_files` fallback to `index.html` for missing assets (a 404 must stay a 404 so the SW never caches HTML as JS).
  - `absolute_redirect off` (a redirect must not leak the internal host / port behind a proxy).
  - `location = /upload/` (GET: JSON listing) and `/upload/<name>.pdf|.zip` (GET, DELETE, PUT without overwrite → 409, max 200 MB, `Content-Disposition: attachment`), both `no-store`, root `/data` (§7.1–7.2).
- **docker-compose.yml**:
  ```yaml
  services:
    app:
      build: .
      image: cam-scanner-pwa:local
      ports:
        - "${PORT:-8769}:8080"
      read_only: true # rehearsal for Kubernetes readOnlyRootFilesystem
      tmpfs:
        - /tmp # nginx-unprivileged writes pid/cache here
      volumes:
        # Uploaded PDFs. UPLOAD_DIR=/some/host/dir uses a host directory (must be writable by uid 101).
        - "${UPLOAD_DIR:-uploads}:/data/upload"
      healthcheck:
        test: ["CMD", "wget", "-qO-", "http://127.0.0.1:8080/healthz"]
        interval: 30s
        timeout: 3s
        start_period: 10s
        start_interval: 1s
      restart: unless-stopped

  volumes:
    uploads:
  ```
- `/data/upload` is a volume (compose: named volume `uploads`, or a host directory via `UPLOAD_DIR`, writable by uid 101; Kubernetes later: a PVC). The image creates it owned by uid 101.
- No environment variables are needed. The container must not require root or a writable root fs.

### Vendor versions (sha256 recorded in `scripts/fetch-vendor.sh`)
| File | Source | Version |
|---|---|---|
| `vendor/pdf-lib.min.js` | `https://unpkg.com/pdf-lib@1.17.1/dist/pdf-lib.min.js` | 1.17.1 |
| `vendor/opencv.js` [P2] | `https://docs.opencv.org/4.10.0/opencv.js` (10.4 MB, WASM embedded as base64 – no `.wasm` file; sha256 `e9aa9515…ea724`) | 4.10.0 |

`fetch-vendor.sh` format: one `name url sha256` line per file; compute the sha256 on first download (`sha256sum`), write it in, and tell the user.

---

## 10. Deployment behind an authenticating proxy

### 10.1 Environments
| Stage | HTTPS + auth | App |
|---|---|---|
| Local dev / tests | none (`http://localhost:8769`), or the fake auth proxy in `tests/authproxy/` | compose |
| Local phone testing (after PLAN1 v1) | **NetBird reverse proxy** (HTTPS + SSO login) → `http://<docker-host>:8769` | compose |
| Production (later) | Kubernetes Ingress + **oauth2-proxy sidecar** in the same pod → `http://127.0.0.1:8080` | same image |

The app contains **no auth logic**. Kubernetes manifests are **out of scope until the user asks**; only keep the image Kubernetes-ready (non-root, port 8080, read-only root fs + `/tmp` emptyDir, `/healthz`).

### 10.2 What an auth proxy breaks, and the rules that prevent it
An OAuth proxy answers unauthenticated requests with a **302 to the identity provider** (another origin) or a 401/403. Rules:

1. **Manifest with credentials**: browsers fetch the web app manifest *without cookies* by default → the proxy redirects → the app is not installable / has no icon. Always:
   ```html
   <link rel="manifest" href="manifest.webmanifest" crossorigin="use-credentials">
   ```
2. **The service worker never caches a redirect, an error or a cross-origin response.** Cache only if `res.ok && res.type === 'basic' && !res.redirected`. Do not use `cache.addAll()` for precaching (it would store a login page that came back as 200 after a redirect) – fetch each URL, check, then `cache.put()`; if any check fails, fail the install (the browser retries later).
3. **Navigations are network-first** (timeout `NAV_NETWORK_TIMEOUT_MS`), falling back to the cached `index.html` only on network error/timeout. Redirect responses (`opaqueredirect` or `redirected`) are returned to the browser unchanged, so an expired session leads to the login page and back. Never serve the cached app instead of a redirect – otherwise the user would never re-authenticate and never get updates.
4. **The SW handles only same-origin GET requests**; everything else (IdP, POSTs) passes through untouched.
5. **SW script updates**: if the session has expired, the browser's `sw.js` update check gets a redirect and fails – that is fine (the old SW keeps working); log it (§10.4).
6. **All requests same-origin with default credentials** (`fetch` default `credentials: 'same-origin'`, worker `importScripts`, `<script>`, images). No absolute URLs, no other origins.
7. **`start_url: "./"` and `scope: "./"`** – relative to the manifest, so they stay inside the proxied path.
8. Assets loaded later (pdf-lib on first export, opencv.js after start) can fail with a redirect when the session expired → treat as "unavailable", show the session banner (§10.4), do not crash.

### 10.3 Platform behaviour of the login flow (installed PWA)
- **Android (Chrome, installed)**: navigation to the IdP (out of scope) opens in a Custom Tab over the app; after the redirect back into scope it returns to the app. Cookies are shared with Chrome.
- **iOS (installed)**: the login page opens inside the standalone window (with a small browser bar); after the redirect it continues in the app. **Cookies are separate from Safari** → the user must log in once inside the installed app; the browser and the installed app have separate storage.
- Recommendation for the proxy (document it in README, do not implement): long session lifetime with refresh (oauth2-proxy: e.g. `--cookie-expire=168h --cookie-refresh=1h`), so the installed app does not bounce to login every time. Optional hardening for later: allow `manifest.webmanifest`, `icons/*`, `sw.js`, `version.json`, `healthz` without auth (`--skip-auth-route`), which makes installation and updates independent of the session. Not required because of rule 1.

### 10.4 Session / connectivity probe (`pwa.js`) [P1]
- On start and on every `visibilitychange` → visible (max once per minute): `fetch('version.json', { cache: 'no-store', redirect: 'manual' })`.
  - `ok` → state `online`; if `version !== APP_VERSION` → trigger `registration.update()`. A 200 answer that is not JSON counts as `auth-expired`.
  - `type === 'opaqueredirect'` or status 401/403 → state `auth-expired` → banner "Your session has expired. Sign in again" with a "Sign in" button = `location.reload()` (the navigation goes to the login page).
  - network error → state `offline` (no banner; the app works offline).
- **Before any reload** (sign in, update) warn if there are unsaved pages (P1–P2 keep pages in memory only): "You have N unsaved pages. Export them first or they will be lost." with "Reload anyway" / "Cancel". In P3 everything is saved, so no warning.
- The probe result and the last SW update error appear in Diagnostics.

---

## 11. Installable PWA and service worker [P1, extended in P2/P3]

- `manifest.webmanifest`: `name: "Cam Scanner"`, `short_name: "Scanner"`, `id: "./"`, `start_url: "./"`, `scope: "./"`, `display: "standalone"`, `orientation: "portrait"`, `background_color`, `theme_color`, icons 192/512 + `purpose: "maskable"` 512.
- `index.html`: manifest link with `crossorigin="use-credentials"`, `<link rel="apple-touch-icon" href="icons/apple-touch-icon.png">` (180×180), `<meta name="theme-color">`, `<meta name="apple-mobile-web-app-status-bar-style" content="default">`, `<meta name="mobile-web-app-capable" content="yes">`.
- Icons: one SVG source (`icons/icon.svg`), PNGs generated by `scripts/make-icons.sh` in Docker (e.g. an image with `rsvg-convert`). Never edit the PNGs by hand. PNGs are committed.
- `sw.js`:
  - Cache name `cam-scanner-${VERSION}`; `activate` deletes other `cam-scanner-*` caches and calls `clients.claim()`.
  - `install`: precache the app shell (`./`, `index.html`, css, all js modules, icons, manifest, `vendor/pdf-lib.min.js`; list generated at build, D12) with the checks of §10.2 rule 2; `index.html` must carry this version's `app-version` meta. No automatic `skipWaiting()`.
  - `fetch`: same-origin GET only. Navigation → network-first (§10.2 rule 3). `version.json` → network only; `upload/` → not intercepted at all. Other app files → cache-first, falling back to network (store only valid responses). [P2] `vendor/opencv.js` → cache-first, cached at runtime on first successful load (large, must not block install) in its own cache `cam-scanner-opencv-<sha12>` (the Dockerfile fills in the checksum), which `activate` keeps, so an app update does not download it again; `activate` also warms it (best effort), because the first scanner start may happen before the worker controls the page.
  - `message` `'skipWaiting'` → `self.skipWaiting()`.
- `pwa.js`: register `sw.js` (relative URL); when a new SW is `waiting` → banner "Update available" + "Reload" (with the unsaved-pages warning of §10.4) → `postMessage('skipWaiting')` → on `controllerchange` → `location.reload()` (once).
- Install: Android – catch `beforeinstallprompt`, menu item "Install app"; iOS (not standalone) – one-time hint (Share → Add to Home Screen), stored in `localStorage`.
- [P3] Full offline polish: storage persistence, update flow without warnings (because documents are saved).

---

## 12. Storage [P3]

- IndexedDB, database `cam-scanner`, version 1:
  - `documents` store (keyPath `id`), index `updatedAt`
  - `pages` store (keyPath `id`), index `docId`
  - `settings` store (keyPath `key`)
- Own small promise wrapper (`db.js`, ~100 lines), no library.
- Blobs go into IndexedDB directly (Safari 14+ supports it).
- Request `navigator.storage.persist()` on the first save; show usage in settings (`navigator.storage.estimate()`).
- **iOS**: Safari may delete the storage of sites used in the browser (not installed) after 7 days without use. Installed PWAs are exempt → on the Library screen in the browser show a one-time hint "Install the app to keep your documents safe".
- P1–P2 settings (auto crop, live outline) live in `localStorage`.

---

## 13. Platform pitfalls

| Topic | Pitfall | Solution |
|---|---|---|
| iOS video | without `playsinline`: full-screen player / black image | `<video autoplay playsinline muted>` |
| iOS permission | asks for camera permission more often than native apps | accept; don't start the stream needlessly |
| iOS | no `ImageCapture`, no `torch` | canvas capture, torch button hidden |
| iOS canvas | max ~16.7 MP per canvas, total canvas memory limited | `MAX_STORE_SIDE` = 3000, free canvases (`width = height = 0`) |
| iOS Web Share | bound to a recent user gesture | separate "Share" button for the finished PDF |
| iOS download | in an installed PWA a blob download opens a preview | acceptable; Share is the primary path on iOS |
| iOS installed + auth | separate cookie jar and storage from Safari | log in once in the app; documented in README |
| Android | `takePhoto()` slow or failing on some devices | 3 s timeout → canvas fallback |
| Android back button | without history it closes the PWA | `router.js` pushState on every screen |
| Android viewport units | `100dvh` may not match the visible area (e.g. after reload) → bars off screen | body is `position: fixed; inset: 0`, no vh/dvh |
| Long press | Android context menu / iOS callout, and scrolling fights dragging | prevent `contextmenu`, `-webkit-touch-callout: none`, non-passive `touchmove` registered up front, drag starts only after a still hold |
| EXIF | imported photos appear rotated | `createImageBitmap(blob, { imageOrientation: 'from-image' })` |
| Camera | keeps running in the background, drains battery | `visibilitychange` → stop / restart |
| Memory | many 12 MP images | resize before storing, keep Blobs, `bitmap.close()` |
| OpenCV | `Mat`s are not garbage collected | `try/finally` + `delete()` |
| OpenCV | ~10 MB, slow first load | worker, idle-time loading, SW runtime cache |
| Auth proxy | manifest without cookies, cached login pages, stale app after expiry | §10.2 rules |
| HTTPS | no camera over plain HTTP on a LAN IP | NetBird HTTPS proxy, or Android USB port forwarding to `localhost` |

---

## 14. Testing and verification tools

The developer (model) must be able to **see and check** what the user reports. Therefore the test harness is built in PLAN1 step 1, before any feature, and grows with every feature.

### 14.1 Automated (`tests/run.sh`, everything in Docker)
- **Unit** (`tests/unit/*.test.mjs`, `node --test`, `node:22-alpine`, project mounted read-only): `geometry.js`, `util.js`, `store.js`, `log.js`, `zip.js`, `archive.js`.
- **E2E** (`tests/e2e/*.spec.js`, official Playwright Docker image, pinned in `tests/Dockerfile`):
  - The app runs from the production `Dockerfile` in a test container on a dedicated Docker network; the Playwright container reaches it as `http://localhost:8080` through `tests/forward.mjs` (D15). The test upload volume is mounted read-only into the Playwright container.
  - Specs: `smoke`, `basic`, `reorder` (incl. real touch events via CDP), `pwa`, `upload`; `auth` and `shot` run separately.
  - Fake camera: `--use-fake-ui-for-media-stream --use-fake-device-for-media-stream --use-file-for-fake-video-capture=/work/tests/fixtures/paper-perspective.y4m` (1280×720, A4 sheet in mild perspective on a desk).
  - [P2] `detect` (accuracy on the fixtures, Chromium + WebKit) and `scanner` (live outline, straightening, corner editor, rotation, Full image / Reset, auto crop off, scanner unavailable, PDF, offline, drag during processing). `basic` runs with auto crop off (phase 1 sizes).
  - Viewports: Pixel 7 and iPhone 14 profiles (Chromium engine).
  - A WebKit project runs the non-camera tests (import, editor, export) to catch Safari-specific JS problems early (Linux WebKit ≠ iOS Safari, but close enough for syntax/API gaps).
  - Downloaded PDFs are checked in Node with `pdf-lib` (page count, page sizes, orientation).
- **Auth suite** (`tests/run.sh auth`): compose-like setup `browser → authproxy (nginx) → app`. `tests/authproxy/nginx.conf` mimics oauth2-proxy: requests without cookie `session=ok` get `302` to `http://localhost:8081/?rd=...` (a tiny static "login" page that sets the cookie and redirects back); the tests expire the session by clearing the cookie. Tests:
  1. Logged in → manifest request carries the cookie (check via proxy access log or `page.on('request')` headers) → manifest parsed (`page.evaluate` of the installability: `navigator.serviceWorker.ready`, manifest fields fetched OK).
  2. SW installs and the cache contains **no** HTML under a JS/CSS URL and no redirected entries.
  3. Session expired → reload → lands on the login page → log in → back in the app.
  4. Session expired while the app is open → visibility change → "session expired" banner; with unsaved pages the reload warning appears.
  5. Offline (`context.setOffline(true)`) after first load → app starts from cache, camera screen opens.
  6. New `VERSION` deployed → "Update available" banner → reload → new version in Diagnostics.
  7. Upload works with a session, is refused when it expired.
  8. Browse uploaded works with a session, session banner when it expired.
- **Screenshots** (`tests/run.sh screenshots`): every screen in light and dark, Pixel and iPhone sizes → `tests/output/*.png`.
- **Ad-hoc screenshot** (`tests/run.sh shot <scenario> [--device iphone|pixel] [--dark]`): `tests/e2e/scenarios.js` exports named functions that drive the app into a state (`empty`, `grid3`, `dragging`, `menu`, `editor-rotated`, `delete-undo`, `export-dialog`, `export-done`, `uploads`, `camera`, `camera-denied`, `diagnostics`, `session-expired`, `unsaved-warning`, `update-available`, [P2] `crop`, `camera-overlay`…). Used to reproduce what the user describes and look at it.
- **Fixtures** (`tests/fixtures/`):
  - `generate.sh` + `make_images.py` create `portrait.png`, `exif6.jpg`; `make_detect.py` creates `detect/*.jpg` + `detect/fixtures.json` (6 easy, 4 hard) and the frame of `paper-perspective.y4m`.
  - [P2] `generate.sh`: Python (Pillow) in Docker draws synthetic photos: white "paper" with text lines, varying perspective, backgrounds (dark wood-like texture, grey desk, light desk, noisy), shadows; plus `fixtures.json` with the true corners and a difficulty tag (`easy` / `hard`). ffmpeg (in Docker) makes `.y4m` videos for the fake camera.
  - Generated images (and [P2] `fixtures.json`) are committed (small); `.y4m` is not (large, regenerated by `generate.sh`, called by `run.sh` when missing).
- **Repro** [P2] (`tests/run.sh repro <photo>`): runs detection in headless Chromium on a real photo the user provides (`tests/repro/`, git-ignored except a README) and writes `tests/output/repro-<name>.png` with all candidates (thin, coloured by strategy) and the chosen quad (thick), plus scores in the console. Optional `tests/repro/truth.json` (git-ignored: the photos are private documents) holds hand-annotated corners per file (normalized TL TR BR BL, `null` = no sheet); then the run prints a summary with the IoU of the chosen and of the top-ranked quad, the best IoU among all candidates (generation vs. ranking problem), the sharpness, and the mean IoU. `--maps` also writes `repro-<name>-maps.png` with the detector's intermediate maps and the kept Hough lines.

### 14.2 Real phone testing
- **Main path**: NetBird reverse proxy with HTTPS + login → compose on port 8769. The user sends feedback and Diagnostics reports.
- **Android quick path**: USB + `chrome://inspect` → *Port forwarding* `8080 → localhost:8769`; on the phone `http://localhost:8080` is a secure context. Remote DevTools in the same place.
- **iOS**: HTTPS required; debugging needs a Mac (Safari → Develop menu).
- Every PLAN ends with a manual checklist for the user.

### 14.3 Diagnostics report (`ui/diagnostics.js`) [P1]
JSON, also rendered as a readable list; "Copy report" uses `navigator.clipboard.writeText` (fallback: select-all textarea). Contents:
- `version`, `builtAt` (from `version.json`), current time, `location.href` **without query/hash**.
- Environment: `navigator.userAgent`, `userAgentData` (if any), `isSecureContext`, standalone (`matchMedia('(display-mode: standalone)')`, `navigator.standalone`), screen size, `devicePixelRatio`, `prefers-color-scheme`.
- Capabilities: `mediaDevices.getUserMedia`, `ImageCapture`, `canShare` with a file, `createImageBitmap` resize/`imageOrientation` support, `OffscreenCanvas`, `serviceWorker`, `storage.persist`, `BarcodeDetector` (informational).
- Camera: last `track.getSettings()`, `getCapabilities()` (resolution ranges, torch), capture path used, last capture duration.
- PWA: SW state (none / installing / waiting / active), controller version, last update error, auth probe state (§10.4), install prompt available.
- Layout: inner size, visual viewport, body box and scroll, `vh`/`dvh`/`svh`/`lvh`, safe areas, root font size.
- Document: page count and per page size, rotation, KB.
- [P2] Detector: state, load time, last detect/warp durations, last chosen score.
- [P3] Storage estimate, number of documents/pages.
- `log.getEntries()` (last `LOG_BUFFER_SIZE` events and errors with stack).
- **No image data, no document names** (privacy).

---

## 15. Decisions
| # | Decision | Reason |
|---|---|---|
| D1 | Vanilla JS, no build | simple, few dependencies, matches the user's other projects |
| D2 | pdf-lib (not jsPDF) | embeds JPEG without re-encoding, clean API |
| D3 | Own detector on OpenCV.js (not jscanify) | full control of candidates and scoring, testable; jscanify is built on OpenCV anyway |
| D4 | OpenCV in a classic worker | `importScripts` is unavailable in module workers; pure logic stays on the main thread (geometry.js) |
| D5 | `object-fit: contain` on the camera | WYSIWYG, trivial overlay mapping |
| D6 | Non-destructive editing | unlimited re-rotate / re-crop without quality loss |
| D7 | English, single-language UI and docs | user's request |
| D8 | nginx-unprivileged container, HTTPS + auth outside (NetBird now, oauth2-proxy sidecar in Kubernetes later) | user's infrastructure; no auth code in the app |
| D9 | Installable PWA + auth-safe service worker already in P1 | the app runs behind an auth proxy from the first deployment; these rules are easier to get right from the start |
| D10 | Diagnostics report + screenshot/repro tooling from P1 | the developer must be able to verify user reports |
| D11 | Kubernetes manifests out of scope until requested | user's request; only keep the image Kubernetes-ready |
| D12 | The service worker precache list is generated by the Dockerfile (`__PRECACHE__`) | a forgotten module cannot silently break offline start |
| D13 | If a navigation returns this app in another version (`<meta name="app-version">`), the SW answers with its own cached `index.html` until the user accepts the update | HTML and scripts of two versions are never mixed; redirects / login pages still pass through |
| D14 | `apple-mobile-web-app-status-bar-style` is `default`, not `black-translucent` | white status bar text is unreadable on the light header |
| D15 | Tests reach the containers as `localhost` through a small TCP forwarder (`tests/forward.mjs`) | a real secure context without browser flags, also in WebKit; closing a forwarder gives a real offline test |
| D16 | Undo in the page editor jumps to the restored page; pages carry `thumbRotation` (rotation the thumbnail reflects) | less surprising; CSS can rotate a stale thumbnail meanwhile |
| D17 | Upload is plain nginx WebDAV `PUT` into a volume, without overwrite (user request) | no application server or extra dependency; auth stays in the proxy |
| D18 | Uploaded files can be listed, downloaded and (since 2026-12-05) deleted in the app, delete after a confirmation (user requests) | plain nginx autoindex and WebDAV `DELETE`, no server code |
| D19 | Pages are reordered by long press (350 ms) + drag in the grid; a quick swipe scrolls; the editor's Move earlier / later buttons stay (user request) | touch and mouse via Pointer Events, no library; buttons remain as the accessible path |
| D20 | The body is pinned with `position: fixed; inset: 0`; no `vh` / `dvh` heights; header and toolbars never shrink | a toolbar slid off screen on a Honor 600 Pro after an update reload; confirmed fixed by the user |
| D21 | `cvReady()` never awaits `cv` (see §8) | OpenCV.js 4.10.0 uses the old Emscripten `Module.then`; awaiting it never settles |
| D22 | With auto crop off, OpenCV is loaded only when needed (corner editor, or switching auto crop on) and the camera shows no outline | saves ~10 MB download and 100+ MB memory for users who do not want cropping; also keeps the phase-1 test suite light |
| D23 | A second Canny pass with low thresholds (15, 45) | white paper on a light desk was never found with (50, 150); no regressions on the fixtures, +15 ms |
| D24 | "Full image" in the corner editor applies at once (`corners = null`) and returns; "Reset" only moves the handles | one tap for the common "do not crop" case |
| D25 | Export waits for the processing queue | otherwise a PDF made right after scanning contains uncropped pages |
| D26 | Detection rebuilt (§6.2): text removal by closing, median / saturation / texture maps, convex hull, Hough line candidates, per-side edge support + contrast + inner saturation; `MIN_QUAD_SCORE` 0.5 → 0.35 | the first real-device test (2026-12-05): table borders were taken for the sheet, nothing was found on a lace tablecloth or with a hand shadow; tuned on 16 annotated real photos + 8 empty crops (`tests/run.sh repro`), mean IoU 0.71 → 0.93 |
| D27 | Live outline off by default (setting) | the user asked for detection only after the shot, "as if imported"; saves battery / CPU |
| D28 | (replaced by D32) Steady shutter: wait ≤ 800 ms for a calm preview before taking the photo | a real test PDF had a page with strong horizontal motion blur (tap shake, long indoor exposure) |
| D29 | Motion blur warning from gradient anisotropy, threshold 0.07 | separates the shaken page (0.04) from every sharp one (≥ 0.135); conservative to avoid false alarms |
| D30 | `DETECT_SIDE` stays 800 | 640 lost two real photos (lace, shadow) |
| D31 | Filters (PLAN3 B) brought into P2; new pages default to **Enhanced**; text chips instead of 4 preview images | the user's second test (2026-12-05): detection fine, shadows (hand, phone, window) are the remaining problem; previews would need 4 worker runs per page |
| D32 | Steady shutter removed; "Hold still…" + pulsing shutter until the photo is taken, flash at the end | Diagnostics from the Honor 600 Pro: the wait always hit its limit (1.05 s, preview noise 2–4 > 3) and `takePhoto()` added 0.7 s; the user: the app shoots slower than the camera app, so they moved |
| D35 | Detection: a side with background inside (busy and greyer inner strip) or inside the sheet (grey inner strip, smooth brighter paper outside) is penalised; Hough lines are kept by length × brightness step | the user's 16-page test (2026-12-07): the bottom edge snapped to the table border on 4 pages, a stack of sheets was included, the top of a grey header box was taken for the sheet's top edge (2 pages); text-block edges crowded the real top / bottom edge out of the 8 kept lines; measured on `tests/repro` (mean IoU 0.913 → 0.948) |
| D36 | Enhance / Grey / B&W keep printed grey fills that hold light lettering (not touching the page edge unless rectangular; background interpolated from the surrounding paper × gain) | a grey header box was whitened in patches around its white lettering (closing = max filter), the heading became unreadable; shadows never hold anything lighter than themselves. Revised the same day: the first version also took faint edge shadows over dense text for fills (the paper between text lines counted as lettering) and left them visible – the user's 19:08 test |
| D34 | Upload also stores an editable copy `<name>.zip` (originals + `document.json`), "Import" in Uploaded files replaces the current document (with a confirmation); own stored-ZIP writer; ZIPs are not copied to the Drive | user request 2026-12-07 ("make the document again"); originals instead of the processed images so crop / filter can still be changed; replacing (not appending) keeps the name and the page order of the copy; the Drive is the user's archive of finished PDFs, the originals would multiply its size – easy to add if wanted |
| D33 | Google Drive copy (user request 2026-12-06): rclone + fcgiwrap + small CGI scripts inside the app image (one container); two on-request actions (this PDF / all PDFs) that start a background job whose log the app polls and shows as a console; copy only, `--ignore-existing`; OAuth of the user's account | no application backend is added; a service account has no Drive storage quota (403); fcgiwrap buffers, so a polled log file instead of a streamed response; nothing on the Drive is ever deleted |

## 16. Open questions (ask the user when relevant)
- NetBird proxy hostname / sub-path (only needed for README examples; the app uses relative URLs).
- Is "Export as images" (JPEGs) wanted next to PDF?
- Is PLAN3 wanted at all, and which parts?
- Should the compose port be bound to the proxy's interface only? As published, anyone who reaches it can list, download, upload and delete without login.
- Is share (for iOS) wanted in "Browse uploaded"?
