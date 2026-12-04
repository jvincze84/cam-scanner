# PLAN1 – Basics: test harness, container, capture, pages, PDF, auth-safe PWA

**Goal:** a working, phone-usable app in a Docker container (docker compose) that shoots several pages, lets the user rotate / reorder / delete them, and creates a PDF to download or share. It is an installable PWA that keeps working behind the NetBird HTTPS + login proxy. A test harness that the developer (model) can run exists **from the first step**.
Not yet: paper detection and cropping (PLAN2), persistence across reloads (PLAN3).

Prerequisite: read `../CLAUDE.md` and `SPEC.md` (especially §3–11, §13–14).

---

## Definition of Done
- [x] `docker compose up -d --build` → `http://localhost:8080` loads, container healthy, runs as non-root with a read-only root fs, no console errors.
- [x] `tests/run.sh` (unit + e2e) and `tests/run.sh auth` are green; `tests/run.sh screenshots` and `tests/run.sh shot <scenario>` work; screenshots reviewed.
- [x] Camera: live preview, shutter, several pages in a row, counter, torch button where supported.
- [x] Fallbacks: "Use system camera" and "Import from gallery" (multiple images).
- [x] Page grid with thumbnails; page editor: rotate ⟲/⟳, move ◀/▶, delete with Undo, previous/next.
- [x] PDF export: A4 / Fit to image, 3 quality presets, progress; Share (if supported) and Download.
- [x] Android back works everywhere; the camera stops when leaving the screen or backgrounding the app.
- [x] `beforeunload` warning when there are pages; "New document" with confirmation.
- [x] Installable (manifest with credentials, icons, service worker), auth-safe SW (SPEC §10.2), session probe + banner, update banner, unsaved-pages warning before reload.
- [x] Diagnostics screen with "Copy report".
- [x] `README.md` written (what it is, run with compose, NetBird proxy notes incl. session lifetime, phone testing, tests).
- [x] `CLAUDE.md` "Status" updated; the user got the manual checklist (below) and the hint to send the Diagnostics report with any problem.

---

## Tasks (in order)

### 1. Skeleton, container and test harness first
Goal of this step: an almost empty page ("Cam Scanner" + version) served by the real container, and every test command working against it, so all later steps are verified as they are built.
- [x] `.gitignore`: `vendor/`, `tests/output/`, `tests/fixtures/*.y4m`, `tests/repro/*` (except `README.md`), `tests/node_modules/`, `.env`.
- [x] `.dockerignore`: `tests/`, `docs/`, `.git`, `vendor/`, `*.md`.
- [x] `scripts/fetch-vendor.sh` (POSIX sh, `curl`): `name url sha256` list at the top; downloads to `vendor/`, verifies with `sha256sum -c`, exits non-zero on mismatch. For now only `pdf-lib` (SPEC §9). Compute and record the sha256 on first download.
- [x] `Dockerfile` (SPEC §9): build stage (vendor download, `VERSION` hash, `sed` into `sw.js`/`js/version.js`, `version.json`) → `nginxinc/nginx-unprivileged:alpine`.
- [x] `nginx.conf` (SPEC §9): port 8080, MIME types, cache headers, gzip, `Permissions-Policy`, `/healthz`, no SPA fallback.
- [x] `docker-compose.yml` (SPEC §9): port `${PORT:-8080}:8080`, `read_only`, `tmpfs /tmp`, healthcheck, `restart: unless-stopped`.
- [x] Minimal `index.html`, `css/app.css`, `js/main.js`, `js/version.js` (`export const APP_VERSION = '__VERSION__'`).
- [x] `tests/Dockerfile`: official Playwright image (pinned) + `tests/package.json` with `@playwright/test` and `pdf-lib`. Update the lock in Docker: `docker run --rm -u $(id -u):$(id -g) -e HOME=/tmp -v $PWD/tests:/w -w /w node:22-alpine npm install --package-lock-only <pkg>`.
- [x] `tests/run.sh` (bash, `set -euo pipefail`): subcommands `unit`, `e2e [playwright args]`, `auth [args]`, `screenshots`, `shot <scenario> [--device iphone|pixel] [--dark]`, default = unit + e2e. It builds the app image and the test image, creates a uniquely named Docker network, starts the app container (`--rm`, read-only like compose), waits for `/healthz`, runs the tests with `tests/` mounted (no rebuild for test changes; app changes rebuild the image – fast, it's static files), and cleans up with `trap`. Outputs go to `tests/output/` owned by the host user (`-u $(id -u):$(id -g)`).
- [x] `tests/playwright.config.js`: projects `chromium-pixel`, `chromium-iphone` (Chromium engine, device sizes), `webkit` (non-camera tests, tagged); launch args (fake camera, `--unsafely-treat-insecure-origin-as-secure=http://app:8080`); `acceptDownloads: true`; `permissions: ['camera']` for Chromium; `baseURL` from env.
- [x] `tests/fixtures/generate.sh`: Pillow (in `python:3.12-slim`, `pip install pillow`) draws a white "paper" with text lines on a dark background (1280×720) → ffmpeg (Docker image, e.g. `linuxserver/ffmpeg` or `jrottenberg/ffmpeg`; host ffmpeg is fine too) → `paper.y4m` (2 s, `-pix_fmt yuv420p`). Also two PNG import fixtures (one portrait, one landscape **JPEG with EXIF orientation 6** to test EXIF handling). `run.sh` calls it when outputs are missing.
- [x] `tests/unit/` with `node --test` runner; first test: a trivial `util.js` function.
- [x] `tests/e2e/smoke.spec.js`: page loads, title, version shown, no console errors (collect `page.on('console')` / `pageerror` and fail on errors – keep this helper in `tests/e2e/helpers.js` and use it in every spec).
- [x] `tests/e2e/scenarios.js` + `tests/e2e/shot.spec.js`: the `shot` command runs one named scenario and saves `tests/output/shot-<scenario>-<device>[-dark].png`. Start with `empty`.
- [x] Run everything once; fix until green. From here on, **every step ends with its tests green**.

### 2. HTML/CSS skeleton and router
- [x] `index.html`: viewport (`width=device-width, initial-scale=1, viewport-fit=cover`), `<meta name="color-scheme" content="light dark">`, screen sections (`home`, `camera`, `page`, `diagnostics`), `<dialog id="export-dialog">`, toast + banner containers, hidden file inputs (import: `accept="image/*" multiple`; system camera: `accept="image/*" capture="environment"`), `<script type="module" src="js/main.js">`.
- [x] `css/app.css`: CSS variables (light/dark), mobile first, `env(safe-area-inset-*)`, buttons ≥ 44 px, grid, toolbars, toast, banner, camera screen (black, `object-fit: contain`).
- [x] `js/strings.js`, `js/config.js` (SPEC §5 constants).
- [x] `js/log.js` (SPEC §8) + unit test; `main.js` global `error`/`unhandledrejection` handlers → `log.error` + toast.
- [x] `js/router.js`: `register(name, {onShow, onHide})`, `show(name, params)` (pushState), `back()`, `popstate`; on boot `replaceState({screen:'home'})`. The camera screen stops the stream in `onHide`.

### 3. State and pure functions
- [x] `js/util.js`: `uid()` (`crypto.randomUUID` + fallback), `makeFileName(date)` → `scan-YYYY-MM-DD-HHmm.pdf`, `sanitizeFileName(name)`, `defaultDocName(date)` → `Scan YYYY-MM-DD HH:mm`, `debounce`.
- [x] `js/geometry.js` (P1 part): `rotatedSize(w, h, rotation)`, `fitRect(srcW, srcH, boxW, boxH)` → `{x, y, w, h}`, `normalizeRotation(deg)`.
- [x] `js/store.js` (SPEC §5, §8): `doc`, `getPages()`, `getPage(id)`, `addPage(page, index?)`, `updatePage(id, patch)`, `removePage(id)` → `{page, index}`, `restorePage(page, index)`, `movePage(id, delta)`, `rotatePage(id, ±90)`, `clear()`; every change emits `change`. Thumbnail object URLs are revoked when a deletion becomes final.
- [x] Unit tests: `util.test.mjs`, `geometry.test.mjs`, `store.test.mjs`, `log.test.mjs`.

### 4. Images and rendering
- [x] `js/image.js`: `loadBitmap(blob)` (`imageOrientation: 'from-image'`), `scaleToFit(w, h, maxSide)`, `drawScaled(bitmap, maxSide)` → canvas (step-wise halving for big reductions), `canvasToJpeg(canvas, quality)` → Blob, `releaseCanvas(canvas)`, `ingestImage(blob)` → `{original, width, height, thumb}`.
- [x] `js/render.js`: `renderPage(page, {maxSide, quality, as, stage})` – in P1: `original` → rotate → scale. Source selection already prepared for P2/P3 caches (`page.filtered ?? page.processed ?? page.original`).
- [x] On rotation regenerate `thumb` via `renderPage` (`THUMB_SIDE`), async; meanwhile show the old thumbnail rotated with CSS.

### 5. Camera
- [x] `js/camera.js` (SPEC §6.1): `start(videoEl)` (constraint fallbacks, errors → `CameraError{kind: 'denied'|'notfound'|'insecure'|'other'}`), `capture()` (ImageCapture → 3 s timeout → canvas), `stop()`, `torchSupported()`, `setTorch(on)`, `getInfo()` (settings, capabilities, capture path, last duration – for Diagnostics).
- [x] `js/ui/camera-view.js`: start on show, stop on hide; `visibilitychange`; shutter → reserve sequence number → `capture()` → `ingestImage()` → `store.addPage()` at that position; flash animation; thumbnail + counter (pages of this camera session); Done / X / back → `home`. On error: message + "Use system camera" / "Import".

### 6. Document screen (`js/ui/home.js`)
- [x] Empty state (big Scan + Import, short explanation), grid with thumbnails and page numbers (`data-page-id` attributes for tests), "+ Scan" tile, header menu (New document, Install app, Diagnostics), bottom bar (Scan, Import, Export PDF).
- [x] Re-render on store `change` (full grid rebuild is acceptable up to ~50 pages).
- [x] Import: files in order `ingestImage` → `addPage`; a bad file → toast, continue with the rest.
- [x] `beforeunload` only when there are pages.

### 7. Page editor (`js/ui/page-editor.js`)
- [x] Param `pageId`. Preview `renderPage(page, {maxSide: PREVIEW_SIDE})` → `<img>`; on rotation re-render (CSS `transform: rotate()` meanwhile).
- [x] ⟲ ⟳ ◀ ▶ 🗑, previous/next, "Page n / N". After delete go to the neighbouring page, or `home` if none; toast "Page deleted – Undo".

### 8. PDF export
- [x] `js/pdf.js` (SPEC §7): lazy `pdf-lib` loading (inject `<script src="vendor/pdf-lib.min.js">`, promise; on failure → "Export unavailable – check your connection or sign in again" + trigger the session probe), `buildPdf(pages, {pageSize: 'a4'|'fit', preset, name, onProgress})` → Blob.
- [x] `js/share.js`: `canShareFile`, `shareFile` (swallow `AbortError`), `download`.
- [x] `js/ui/export-dialog.js`: file name (default `makeFileName(now)`), page size (A4 / Fit to image), quality (Small / Standard / High), "Create PDF" → progress → result: size in MB, "Share" (if possible) and "Download". Revoke object URLs on close.

### 9. PWA, auth-safe service worker, session probe
- [x] `icons/icon.svg` (simple: sheet with a folded corner inside a scan frame) + `scripts/make-icons.sh` (Docker) → `icon-192.png`, `icon-512.png`, `icon-maskable-512.png` (content in the central 80 %), `apple-touch-icon.png` (180), `favicon.png` (32). Commit the PNGs.
- [x] `manifest.webmanifest` + `index.html` meta tags (SPEC §11), manifest link **with `crossorigin="use-credentials"`**.
- [x] `sw.js` (SPEC §10.2 + §11): versioned cache, validated precache (no `addAll`), network-first navigations with timeout, redirects passed through, cache-first assets storing only valid responses, `version.json` network-only, same-origin GET only, `skipWaiting` on message.
- [x] `js/pwa.js`: registration, update banner, `beforeinstallprompt` → menu "Install app", iOS one-time hint, session probe (SPEC §10.4) → banners, unsaved-pages warning before any reload.
- [x] `tests/authproxy/`: `nginx.conf` (cookie check → 302 to the login service, `/_expire`), a tiny login page (static HTML + nginx that sets `session=ok` and redirects to `rd`). `run.sh auth` starts app + authproxy + login on one network; the browser uses `http://authproxy:8080` (add it to `--unsafely-treat-insecure-origin-as-secure`).
- [x] `tests/e2e/auth.spec.js`: the 6 cases of SPEC §14.1 "Auth suite".
- [x] `tests/e2e/pwa.spec.js` (without proxy): manifest fields + icons reachable, SW active and controlling after reload, cache contents valid, offline start.

### 10. Diagnostics
- [x] `js/ui/diagnostics.js` (SPEC §14.3): report object + readable rendering, "Copy report".
- [x] E2E: open Diagnostics after taking a photo → report contains version, `isSecureContext: true`, camera settings, SW state, log entries; contains no `blob:`/data URLs.

### 11. E2E feature tests and screenshots
- [x] `tests/e2e/basic.spec.js`:
  1. Empty state visible, Export disabled.
  2. Open camera → 3 shots → counter 3 → Done → 3 thumbnails.
  3. Rotate page 2 by 90° → thumbnail orientation flips (natural width > height if the original was portrait).
  4. Move page 3 to the front → order check via `data-page-id`.
  5. Delete → 2 pages; Undo → 3; delete again, wait → 2.
  6. Export A4 → download → Node `pdf-lib`: 2 pages, both A4, the rotated one landscape.
  7. Export Fit to image → page aspect equals image aspect (±1 %).
  8. Import 2 fixtures (`setInputFiles`) → +2 pages; the EXIF-6 JPEG ends up correctly oriented (thumbnail natural size portrait/landscape as expected).
  9. Back (`page.goBack()`) from the editor → grid; from the camera → grid and all tracks `readyState === 'ended'`.
  10. Camera denied (`getUserMedia` overridden via `addInitScript` to reject with `NotAllowedError`) → message + fallback buttons.
  11. `ImageCapture` removed via `addInitScript` → capture still works (canvas path).
- [x] Scenarios for `shot`: `empty`, `grid3`, `editor-rotated`, `export-dialog`, `export-done`, `camera`, `camera-denied`, `diagnostics`, `session-expired`, `update-available`.
- [x] `screenshots` = all scenarios × (pixel, iphone) × (light, dark). Review them.

### 12. Wrap-up
- [x] `README.md`: what it is, features, `docker compose up -d --build`, HTTPS/auth come from the NetBird proxy (point it at port 8080; recommend a long session lifetime), first login inside the installed app on iOS, phone testing paths, tests (`tests/run.sh …`), Diagnostics report for bug reports. Kubernetes: one line "planned (oauth2-proxy sidecar); the image is ready: non-root, port 8080, read-only root fs, `/healthz`".
- [x] `CLAUDE.md` "Status" updated, this checklist ticked.
- [x] Give the user the manual checklist below.

---

## Manual checklist for the user (real phone, through the NetBird proxy)
On Android Chrome and iPhone Safari:
1. Open the HTTPS URL → log in → Scan → permission prompt → live rear camera.
2. 4 pages quickly in a row → all there, right order, sharp?
3. Torch button (expected on Android only) works?
4. Rotate, move, delete + Undo.
5. Export A4, Standard → Share → e.g. e-mail / Drive → does the PDF look right on another device?
6. Download → opens / saved?
7. Import 3 images from the gallery (including a landscape photo) → orientation correct?
8. Background the app on the camera screen, come back → camera restarts? (camera indicator goes off in the background?)
9. Android back: camera → grid → (back again) leave warning if there are pages?
10. Install the app (Android: menu → Install app; iPhone: Share → Add to Home Screen) → icon and name right → starts full screen → log in once if asked → camera works installed too.
11. Leave the installed app closed long enough for the session to expire (or log out in NetBird) → open it → goes to login and back to the app?
12. ~20 pages → slows down / crashes (especially an older phone)?
13. Anything wrong → Menu → Diagnostics → Copy report → paste it into the chat with a description.

## Risks, tips
- If Chromium does not grant the camera even with `--unsafely-treat-insecure-origin-as-secure`, make the app reachable as `localhost` inside the Playwright container (`socat TCP-LISTEN:8080,fork TCP:app:8080`).
- The fake camera loops the `.y4m`; its resolution defines `videoWidth`/`videoHeight`.
- `takePhoto()` may work with the fake camera in Chromium – test both paths (case 11).
- Service workers in tests: use a fresh browser context per test; to test updates, rebuild/restart the app container with a different `VERSION` (e.g. a build arg `VERSION_SUFFIX` used only by tests) or serve a modified `sw.js` via `page.route`.
- Make sure the SW never intercepts `/_expire`, the login origin or anything cross-origin.
