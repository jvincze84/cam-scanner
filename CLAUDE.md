# CLAUDE.md – Cam Scanner PWA

Guide for the model / developer working on this project. **Read this first**, then `docs/SPEC.md`, then the current plan (`docs/PLAN1.md` → `PLAN2.md` → `PLAN3.md`).

## What it is
A phone-first, in-browser (PWA) document scanner, a simplified CamScanner:
shoot several pages → detect and straighten the paper → rotate, reorder, delete → export / share as PDF.
**All processing runs on the phone, there is no application backend.** Images leave the device only when the user shares or uploads the finished PDF; the container (plain nginx) serves static files and accepts PDF uploads (`PUT upload/<name>.pdf` → volume `/data/upload`), lists, returns and deletes them (SPEC §7.1–7.2).

**Non-goals:** OCR / text recognition (explicitly not wanted – do not suggest or add it), cloud sync, user accounts, in-app authentication, multi-language UI, native app, Kubernetes manifests (until the user asks).

## Documents
| File | Content |
|---|---|
| `docs/SPEC.md` | Full specification: user flows, screens, data model, image pipeline, modules, deployment behind an auth proxy, platform pitfalls, testing |
| `docs/PLAN1.md` | Phase 1 – Basics: test harness, Docker, capture, multiple pages, rotate/reorder/delete, PDF export, share, installable PWA that works behind an auth proxy, diagnostics |
| `docs/PLAN2.md` | Phase 2 – Scanner: automatic paper detection (OpenCV.js), corner adjustment, perspective correction |
| `docs/PLAN3.md` | Phase 3 (optional) – Comfort: filters, saved documents (IndexedDB), full offline, extras |

Phases build on each other; at the end of each one the app must be **usable on its own**. PLAN3 may never happen, so PLAN1–2 must not depend on it.

## Status (handover) – keep it up to date!
At the end of every session update this section and the checklist of the current PLAN (`[ ]` → `[x]`); write down what is unfinished and why.

- [x] PLAN1 – Basics (implemented 2026-12-04, accepted by the user the same day)
- [x] PLAN2 – Scanner (implemented 2026-12-05 on branch `feature/stage2`; rounds 2 and 3 after real-device feedback the same day; user check of round 3 pending)
- [ ] PLAN3 – Comfort (optional, only if the user asks; part B Filters is done)

Current state (2026-12-05): PLAN2 is implemented (see `docs/PLAN2.md` "As built"), plus **round 2** after the user's first real-phone test (blurry photos, table borders taken for the sheet, failures on a lace tablecloth): detection rebuilt and tuned on the user's real photos in `tests/repro/` (with `truth.json`; mean IoU 0.71 → 0.93, D26), live outline off by default (D27), steady shutter + continuous focus (D28), motion blur warning (D29). Unit, e2e (106), auth (9) green; changed screens reviewed.
**Round 3** (second phone test: detection and speed fine, shadows and shutter delay were the issues): filters brought forward from PLAN3 B – Enhanced is the default for new pages (SPEC §6.6, D31; tool `tests/run.sh filter` on pages in `tests/repro/filter/`); steady shutter removed, "Hold still…" instead (D32). Then (user requests): swipe between pages in the page editor; upload progress bar (XHR, SPEC §7.1); Delete in "Browse uploaded" (SPEC §7.2, D18). Unit (37), e2e (121), auth (9) green; screens reviewed.
PLAN1 was accepted on a real phone (Honor 600 Pro, Android) on 2026-12-04. Round 3 is **not yet checked on the phone**: the user got the round-3 checklist (PLAN2). The blur threshold is a first guess – tune from Diagnostics (`process.detect` sharpness). Badly detected photos → `tests/repro/` (+ annotate in `truth.json`) → `tests/run.sh repro [--maps]`; never let the mean IoU drop.
Not explicitly confirmed on real hardware: torch, `takePhoto()` quality, iOS in general, OpenCV load time / memory on weak phones.
Next: wait for the user's PLAN2 feedback; PLAN3 only if asked.
**Google Drive copy** (user request 2026-12-06, SPEC §7.3, D33): rclone + fcgiwrap + `drive/*.cgi` inside the app image (one container), two on-request actions with a live log view: "Save to Google Drive" (export dialog, this one PDF) and "Copy all to Google Drive" (Browse uploaded). Copy only. A POST starts a background job; the app polls its log file (fcgiwrap cannot stream). Verified on the user's real Drive (16 existing PDFs copied); tests green (`tests/run.sh drive`, `e2e/drive.spec.js`). The service account in `secret/sa.json` cannot write (no storage quota); `secret/rclone.conf` (OAuth) is used. `secret/` is git/docker-ignored. Not yet seen on the phone.
**Editable copy** (user request 2026-12-07, SPEC §7.4, D34): Upload also stores `<name>.zip` (originals + `document.json`; `js/zip.js`, `js/archive.js`); "Import" in Browse uploaded replaces the current document with it; Delete removes both; ZIPs are not copied to the Drive. Tests green (unit, `e2e/upload.spec.js`). Not yet seen on the phone.
**Detection / filter fixes** (user's 16-page test 2026-12-07, `/srv/scans/2026-12-07_14-04-12.zip` → `tests/repro/s1207-p*.jpg`, annotated; D35, D36): side scoring penalises background inside a side (table border, stack of sheets) and a side inside the sheet (top of a grey header box); Hough lines kept by length × brightness step (text blocks crowded the sheet edges out); repro mean IoU 0.913 → 0.948 (only `IMG_20261205_112302` dropped 0.92 → 0.85, a faint top edge); the filters keep grey printed fills with white lettering (was whitened in patches). New fixture `detect/hard-header-box.jpg` + e2e test 10b. Unit (47), e2e (165), auth (9) green. Not yet seen on the phone.
**Shadow regression fix** (user's test 2026-12-07 19:08, `/srv/scans/2026-12-07_19-08-30.zip` → warped pages `tests/repro/filter/s1907-p*.jpg`): the first D36 took faint edge shadows over dense text for printed fills, so the shadow stayed on pages 2–7. Now a fill must not touch the page edge (unless rectangular), grows sideways to cover an unevenly lit box, and its background is interpolated from the surrounding paper × gain. New fixture `detect/hard-faint-shadow.jpg` + e2e test 10c (fails on the 19:08 code). Unit (47), e2e (167), auth not rerun (no change there). Git note: the previous work had been left in a dangling commit (`771904e`, its branch was deleted); it was restored as branch `feature/finetune`, this fix committed there, and on the user's request merged into `main` (2026-12-07, not pushed).
Local run: host port 8769 (compose default and the git-ignored `.env`, which also sets `UPLOAD_DIR=/srv/scans`).
Git: branch `main`, remote `origin` (GitHub). The user commits, pushes and creates the phase branches.
Open questions for the user: see `docs/SPEC.md` → "Open questions".

## Working with the user
- The user writes in **Hungarian** → answer in Hungarian. **Everything in the repo is English**: docs, README, UI, code, comments, commit messages.
- The UI is English, single language, no i18n. Keep all UI strings in `js/strings.js`.
- Git: commit **only when asked**; never push unless explicitly asked (the user handles pushing and branching). Check the current branch before working.
- If a decision is not covered by the SPEC and is not obvious, pick a sensible default, record it in SPEC "Decisions", and tell the user.
- Update `README.md` whenever user-facing behaviour or deployment changes.
- **Verify, don't guess**: when the user reports a problem, first reproduce it with the test tools (`tests/run.sh shot`, `tests/run.sh e2e -g …`, `tests/run.sh repro`, the in-app Diagnostics report), then fix, then add a test that would have caught it.

## Constraints
- **No build step, no framework**: plain HTML + CSS + vanilla JS **ES modules**. No npm in the running app.
- Third-party libraries only from `vendor/`, **pinned version + sha256 check** (`scripts/fetch-vendor.sh`), downloaded during the Docker build. Nothing is loaded from a CDN at runtime.
  - PLAN1: `pdf-lib` (PDF creation)
  - PLAN2: `opencv.js` (paper detection, warp; ~10 MB, runs in a Web Worker)
- **No Node.js on the host** (available: docker, docker compose, python3, ffmpeg). All JS tooling (unit tests, Playwright) runs **in Docker**.
- **Runs in a Docker container**, tested with **docker compose**. Image: `nginxinc/nginx-unprivileged:alpine` (non-root, listens on 8080) – Kubernetes-friendly later.
- **HTTPS and authentication come from outside**: locally a NetBird reverse proxy (HTTPS + login) in front of the compose service; later Kubernetes with an **oauth2-proxy sidecar**. The app has **no auth code**, but it **must keep working behind an auth proxy** (installable PWA, service worker, session expiry) – see SPEC §10. Never break this.
- **All URLs relative** (`js/main.js`, not `/js/main.js`), so the app works under a sub-path.
- Target platforms: **Android Chrome and iOS Safari 16.4+**, both in the browser and installed to the home screen. Desktop Chrome/Firefox: must work (dev, tests), not a priority.

## Layout (files without a [PLANn] tag exist; tagged ones are targets)
```
index.html              single HTML, every screen is a <section>
manifest.webmanifest    PWA manifest (linked with crossorigin="use-credentials" – auth proxy!)
sw.js                   service worker (root, so its scope is the whole app); __VERSION__ replaced at build
css/app.css             all colours are CSS variables; mobile first
js/
  main.js               boot, wiring screens, global error handler
  router.js             screen switching + history (Android back button)
  config.js             size limits, JPEG quality etc. – constants in one place
  strings.js            all UI text
  version.js            APP_VERSION (replaced at build)
  log.js                in-memory ring buffer of errors/events for the Diagnostics report
  store.js              state: current document + pages, emits change events
  camera.js             getUserMedia, capture, torch, stop
  image.js              Blob↔bitmap, resize, JPEG encode, thumbnails
  render.js             renderPage(): original → (crop) → (filter) → rotate
  geometry.js           PURE functions (corner ordering, rotation mapping, convexity…) – unit tested in Node
  util.js               PURE helpers (file names, dates, uid) – unit tested
  pdf.js                PDF export (pdf-lib)
  upload.js             server files: upload (PDF + editable ZIP), list, download, delete; Drive copy
  zip.js                minimal ZIP writer / reader (stored entries; reads deflate too)
  archive.js            editable copy of a document: buildArchive / readArchive (SPEC §7.4)
  share.js              Web Share API / download
  pwa.js                SW registration, update + install prompt, session probe
  settings.js           user settings in localStorage (autoCrop, liveOutline, filter)
  detector.js           promise-based client for the worker (lazy load, state, timeouts)
  detect-worker.js      classic worker, importScripts('../vendor/opencv.js'): detect, warp, filter
  processing.js         page processing queue: detect → warp → filter → thumbnail; whenIdle() for export
  db.js                 [PLAN3] IndexedDB
  ui/                   UI code: home, camera-view, page-editor, crop-editor, settings, export-dialog, diagnostics, uploads, toast (+ banners), confirm, importer, thumbs, sortable (drag reorder), dom; [P3] library
icons/                  generated from icons/icon.svg (scripts/make-icons.sh)
vendor/                 git-ignored, filled by fetch-vendor.sh during the image build
scripts/                fetch-vendor.sh, make-icons.sh
tests/                  run.sh, forward.mjs, unit/, e2e/, fixtures/, authproxy/, repro/, output/
drive/                 Google Drive copy (SPEC §7.3): 40-drive.sh (entrypoint hook), lib.sh, copy.cgi, sync.cgi
Dockerfile, nginx.conf, docker-compose.yml, .dockerignore
```

## Commands
- Run: `docker compose up -d --build` → `http://localhost:8769`. On the phone: through the NetBird HTTPS proxy pointing at this port.
- All tests: `tests/run.sh` (unit + e2e, all in Docker). Parts: `tests/run.sh unit`, `tests/run.sh e2e -g "export"`, `tests/run.sh auth` (behind the fake auth proxy).
- Screenshots of every screen: `tests/run.sh screenshots` → `tests/output/*.png`. **Read the PNGs** after UI changes.
- One ad-hoc screenshot of a state: `tests/run.sh shot <scenario> [--device iphone|pixel] [--dark]` (scenarios listed in `tests/e2e/scenarios.js`).
- Detection on a real photo: `tests/run.sh repro [--maps] [tests/repro/<photo>.jpg]` (no argument: every photo in `tests/repro/`) → `tests/output/repro-<photo>.png` with candidates and the chosen quad drawn, scores in the console; with `tests/repro/truth.json` (annotated corners, `null` = no sheet) an IoU summary – the measure for any detection change. `--maps` adds the intermediate maps.
- Filters on real (cropped) pages: `tests/run.sh filter [page…]` (default: `tests/repro/filter/`) → `tests/output/filter-<name>.jpg` (original | Enhanced | Grey | B&W).
- Detection accuracy on the synthetic fixtures: `tests/run.sh e2e detect` (prints a table). Fixtures: `tests/fixtures/generate.sh` (`make_detect.py`).
- Vendor update: change version + sha256 in `scripts/fetch-vendor.sh`, rebuild.

## Architecture essentials (details: SPEC)
- **Non-destructive editing**: a page's original image (`original`, JPEG Blob, max 3000 px long side) never changes.
  Rotation (`rotation`), corners (`corners`, normalized 0..1 relative to the *unrotated* original) and filter are parameters only.
  Derived images (`processed` = warped, `filtered`) are caches that can be regenerated at any time.
- **One pipeline**: every preview and the export go through `render.js` `renderPage(page, {maxSide, quality})`. Do not write a second path.
- Store images as **Blobs**, not data URLs or ImageBitmaps (memory!). `ImageBitmap.close()`, free canvases with `width = height = 0`, `revokeObjectURL` on delete.
- Heavy image processing (OpenCV) **only in the worker**; the main thread must never freeze.
- Pure logic (geometry, scoring, file names, size calculations) lives in DOM-free modules so it can be unit tested in Node.

## Common pitfalls (full list: SPEC "Platform pitfalls" and §10)
- iOS: `<video autoplay playsinline muted>` – without `playsinline` it does not work. No `ImageCapture`, no torch. Canvas max ~16.7 MP.
- **Always stop the camera stream** (`track.stop()`) when leaving the camera screen or when the app goes to the background (`visibilitychange`).
- `navigator.share()` needs a user gesture: generate the PDF first, share on a **separate tap**.
- Auth proxy: manifest needs `crossorigin="use-credentials"`; the service worker must **never cache redirects or non-OK responses**, and navigations are **network-first** (so an expired session leads to the login page instead of a stale app forever).
- OpenCV.js loading: never `await cv` (4.10.0 has a thenable `Module.then` → endless loop); use `cvReady()` in `detect-worker.js` (SPEC §8, D21).
- OpenCV `Mat`s must be `delete()`d manually, otherwise WASM memory runs out.

## Testing – use it, don't test by hand
- Every feature gets a test (pure function → `tests/unit/`, flow → `tests/e2e/`); run `tests/run.sh`.
- New e2e spec files must be added to `testMatch` in `tests/playwright.config.js`.
- E2E runs Chromium with a **fake camera** (`--use-file-for-fake-video-capture`, `tests/fixtures/paper-perspective.y4m`).
- Phase-1 specs that check exact image sizes use `disableAutoCrop(page)` (also sets the filter to Original); wait for background processing with `pagesReady(page)` (helpers.js).
- WebKit pitfalls seen in tests: an SVG element has no `.hidden` property (use the attribute); several init scripts can lose an own-property override of `navigator.mediaDevices.getUserMedia` (patch `MediaDevices.prototype`).
- `tests/run.sh auth` runs the app behind `tests/authproxy/` (an nginx that mimics an OAuth proxy: cookie or 302 to a login page) to check manifest, SW and session expiry.
- Real-device checks are done by the user – at the end of every PLAN give them the short manual checklist (in the PLAN files). They can send you the in-app **Diagnostics report** (Menu → Diagnostics → Copy report).
