# Cam Scanner PWA

A phone-first document scanner that runs entirely in the browser: photograph several pages, rotate / reorder / delete them, and export or share them as a PDF. **There is no application backend** – all processing happens on the phone. Images leave the device only when you share or upload the finished PDF; the container (plain nginx) serves static files and accepts, lists and returns uploaded PDFs.

## Features
- Several photos in a row with the rear camera (torch where the device supports it)
- Fallbacks: the system camera app, and import of several images from the gallery
- Page grid and page editor: rotate, delete with Undo; reorder by holding a page and dragging it (or with Move earlier / later in the editor)
- PDF export: A4 or "Fit to image", three quality presets; Share, Upload (to the server) and Download. Default file name: `YYYY-MM-DD_HH-MM-SS.pdf`
- **Browse uploaded** (start screen and menu): list of the PDFs on the server, newest first, with download
- Installable PWA that starts offline and keeps working behind an authenticating proxy
- Diagnostics report for bug reports

Status: phase 1 (basics) is complete. Not yet: automatic paper detection and cropping (phase 2). Pages are held **in memory only**: export before closing or reloading the app.

## Using it
1. **Scan** (or **Import**) the pages.
2. Tap a page to rotate or delete it; hold and drag a page to change the order.
3. **Export PDF** → Create PDF → **Share**, **Upload** or **Download**.
4. **Browse uploaded** (start screen, or ⋮ menu) to get uploaded files back.

After a new version is deployed the app shows "Update available" – press **Reload** (export unsaved pages first).

## Run
```sh
docker compose up -d --build     # http://localhost:8769
```
Another host port: `PORT=9000 docker compose up -d --build`, or put `PORT=9000` into a `.env` file. (Inside the container the app always listens on 8080.)

The container runs as non-root with a read-only root filesystem; `/healthz` is the health endpoint.

## Uploaded files
**Upload** stores the PDF in the `/data/upload` volume of the container (named volume `uploads`).

```sh
docker compose cp app:/data/upload ./uploaded      # copy the files out
```
To get them directly in a host directory, make it writable for the container user (uid 101) and set `UPLOAD_DIR`:
```sh
mkdir -p /srv/scans && sudo chown 101:101 /srv/scans
echo "UPLOAD_DIR=/srv/scans" >> .env && docker compose up -d
```
Existing files are never overwritten (`name-2.pdf`, …). They can be listed and downloaded in the app (Browse uploaded); there is no delete. Maximum size: 200 MB – a reverse proxy in front may have a lower limit.

## HTTPS and login
The camera only works in a secure context (HTTPS or `localhost`). The app contains no authentication; put it behind a reverse proxy that provides both, e.g. a **NetBird reverse proxy** pointing at `http://<docker-host>:<port>`. All URLs are relative, so a sub-path works too (open it with a trailing slash).

- Use a **long session lifetime** (with refresh, if the proxy supports it), so the installed app does not ask for a login every time. With oauth2-proxy for example `--cookie-expire=168h --cookie-refresh=1h`.
- **iPhone:** an app added to the Home Screen has its own cookies, separate from Safari – log in once inside the installed app.
- When the session expires the app shows a "Sign in" banner. Export unsaved pages first.
- The published host port itself has no authentication: **anyone who can reach it can list, download and upload PDF files** – i.e. read your scanned documents. Restrict it with a firewall (or bind it to the proxy's interface).

Kubernetes: planned (oauth2-proxy sidecar); the image is ready: non-root, port 8080, read-only root fs (+ `/tmp` and a volume for `/data/upload`), `/healthz`.

## Testing on a phone
- Through the HTTPS proxy (main path).
- Android over USB: `chrome://inspect` → Port forwarding `8080 → localhost:<port>`, then open `http://localhost:8080` on the phone.

## Reporting a problem
Menu → **Diagnostics** → **Copy report**, and send it with a short description. The report contains device and browser capabilities, camera settings and recent errors – no images and no document names.

## Development
No build step and no framework: HTML, CSS and ES modules. Third-party code is downloaded during the image build with a pinned version and checksum (`scripts/fetch-vendor.sh`). Only Docker (and bash) is needed.

```sh
tests/run.sh                 # unit + e2e
tests/run.sh unit
tests/run.sh e2e -g export
tests/run.sh auth            # behind a fake authenticating proxy
tests/run.sh screenshots     # every state -> tests/output/*.png
tests/run.sh shot grid3 --device iphone --dark
tests/fixtures/generate.sh   # regenerate the test images
scripts/make-icons.sh        # regenerate PNG icons from icons/icon.svg
```
See `docs/SPEC.md` for the specification, `docs/PLAN1.md`–`PLAN3.md` for the phases and `CLAUDE.md` for the development rules and current status.
