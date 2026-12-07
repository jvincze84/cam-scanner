# Cam Scanner PWA

A phone-first document scanner that runs entirely in the browser: photograph several pages, rotate / reorder / delete them, and export or share them as a PDF. **There is no application backend** – all processing happens on the phone. Images leave the device only when you share or upload the finished PDF; the container (plain nginx) serves static files and accepts, lists, returns and deletes uploaded PDFs.

## Features
- Several photos in a row with the rear camera (torch where the device supports it)
- Fallbacks: the system camera app, and import of several images from the gallery
- **Automatic paper detection** (OpenCV.js, on the phone): every new photo / imported image is cropped and straightened – also on patterned tablecloths, with folds, wrinkles and shadows. Optional live outline on the camera (Settings)
- **Filters**: Enhanced (default – removes shadows and the lamp's colour cast, white paper), Grey, Black & white or Original per page in the page editor, "All pages" applies one to every page; the default for new pages is in Settings
- After the tap, hold the phone still while "Hold still…" is shown (some phones need ~1 s for a full-resolution photo). A shaken, blurry photo gets an amber "!" and a "Delete it and shoot again?" prompt
- **Corner editor** (page editor → Crop): drag the corners with a magnifier; Reset, Full image (no crop)
- Settings (⋮ menu): Auto crop on/off, Live outline on/off (default off), filter for new pages, scanner state
- Page grid and page editor: swipe left / right in the editor to go to the next / previous page; rotate, delete with Undo; reorder by holding a page and dragging it (or with Move earlier / later in the editor)
- PDF export: A4 or "Fit to image", three quality presets; Share, Upload (to the server, with a progress bar; together with an editable copy, see below), Save to Google Drive (optional, see below) and Download. Default file name: `YYYY-MM-DD_HH-MM-SS.pdf`
- **Browse uploaded** (start screen and menu): list of the PDFs on the server, newest first, with download, delete and **Import** (opens the document again for editing)
- Installable PWA that starts offline and keeps working behind an authenticating proxy
- Diagnostics report for bug reports

Status: phase 1 (basics) and phase 2 (scanner) are implemented. Pages are held **in memory only**: export before closing or reloading the app.

## Using it
1. **Scan** (or **Import**) the pages.
2. Pages are straightened and cleaned up automatically (a spinner shows while they are processed). If the detection is wrong, tap the page → **Crop** and drag the corners; **Full image** removes the crop. Change the filter with the chips above the toolbar.
3. Tap a page to rotate or delete it (swipe left / right to move between pages); hold and drag a page to change the order.
4. **Export PDF** → Create PDF → **Share**, **Upload** or **Download**.
5. **Browse uploaded** (start screen, or ⋮ menu) to get uploaded files back, delete them, or **Import** one to change it and export it again.

The scanner (OpenCV, ~10 MB, ~3 MB compressed) loads in the background a moment after the app starts and is cached for offline use; Settings shows its state. If it cannot load (no connection on the first start, expired session) the app works without cropping. With Auto crop off it is loaded only when you open the corner editor.

After a new version is deployed the app shows "Update available" – press **Reload** (export unsaved pages first).

## Run
```sh
docker compose up -d --build     # http://localhost:8769
```
Another host port: `PORT=9000 docker compose up -d --build`, or put `PORT=9000` into a `.env` file. (Inside the container the app always listens on 8080.)

The container runs as non-root with a read-only root filesystem; `/healthz` is the health endpoint.

## Copy to Google Drive (optional)
The app container (it contains [rclone](https://rclone.org), no second container) can copy PDFs to a Google Drive folder. It only **copies**: nothing is ever deleted or overwritten on the Drive, whatever happens to the files on the server. Two actions, both started by you, both with a live log view:
- **Save to Google Drive** (export dialog): uploads the PDF you just made to the server (if not done yet) and copies **that one file** to the Drive.
- **Copy all to Google Drive** (Browse uploaded): copies every PDF on the server that is not on the Drive yet.

A service account cannot be used (it has no storage quota in a normal Drive). Set it up with your own account:
1. Create an rclone remote named `gdrive` of type `drive` with scope `drive` (`docker run --rm -it --network host -v "$PWD/secret:/config/rclone" rclone/rclone config`; leave `client_id` / `client_secret` empty, then authorize in the browser).
2. The config file must be at `secret/rclone.conf` (the directory is git-ignored) and readable by the container user (uid 101): `chmod 644 secret/rclone.conf` (or `chown 101 …`).
3. Put the target folder id (last part of the folder's URL) into `.env`: `DRIVE_FOLDER_ID=…` (`DRIVE_REMOTE=` if the remote has another name), then `docker compose up -d --build`.

Without the key or the folder id the buttons are not shown (the startup log says why: `docker compose logs app`). Test: `tests/run.sh drive`.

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
Next to every PDF, Upload stores `<name>.zip`: the pages' original photos and their settings (order, rotation, corners, filter). **Import** in Browse uploaded loads it as the current document (after asking if you have pages), so you can change it and export it again – a new upload becomes `name-2.pdf` / `name-2.zip`. Delete removes both files. The ZIPs are not copied to Google Drive.

Existing files are never overwritten (`name-2.pdf`, …). They can be listed, downloaded and deleted (after a confirmation, no undo) in the app (Browse uploaded). Maximum size: 200 MB – a reverse proxy in front may have a lower limit.

## HTTPS and login
The camera only works in a secure context (HTTPS or `localhost`). The app contains no authentication; put it behind a reverse proxy that provides both, e.g. a **NetBird reverse proxy** pointing at `http://<docker-host>:<port>`. All URLs are relative, so a sub-path works too (open it with a trailing slash).

- Use a **long session lifetime** (with refresh, if the proxy supports it), so the installed app does not ask for a login every time. With oauth2-proxy for example `--cookie-expire=168h --cookie-refresh=1h`.
- **iPhone:** an app added to the Home Screen has its own cookies, separate from Safari – log in once inside the installed app.
- When the session expires the app shows a "Sign in" banner. Export unsaved pages first.
- The published host port itself has no authentication: **anyone who can reach it can list, download, upload and delete PDF and ZIP files (the ZIPs contain the original photos)** – i.e. read your scanned documents. Restrict it with a firewall (or bind it to the proxy's interface).

Kubernetes: planned (oauth2-proxy sidecar); the image is ready: non-root, port 8080, read-only root fs (+ `/tmp` and a volume for `/data/upload`), `/healthz`.

## Testing on a phone
- Through the HTTPS proxy (main path).
- Android over USB: `chrome://inspect` → Port forwarding `8080 → localhost:<port>`, then open `http://localhost:8080` on the phone.

## Reporting a problem
Menu → **Diagnostics** → **Copy report**, and send it with a short description. If a page is detected badly, the photo itself helps most: put it into `tests/repro/` and run `tests/run.sh repro`. The report contains device and browser capabilities, camera settings and recent errors – no images and no document names.

## Development
No build step and no framework: HTML, CSS and ES modules. Third-party code is downloaded during the image build with a pinned version and checksum (`scripts/fetch-vendor.sh`). Only Docker (and bash) is needed.

```sh
tests/run.sh                 # unit + e2e
tests/run.sh unit
tests/run.sh e2e -g export
tests/run.sh auth            # behind a fake authenticating proxy
tests/run.sh screenshots     # every state -> tests/output/*.png
tests/run.sh shot grid3 --device iphone --dark
tests/run.sh repro tests/repro/photo.jpg    # paper detection on a real photo -> tests/output/repro-photo.png
tests/run.sh repro --maps                   # all photos in tests/repro/, with intermediate maps (see tests/repro/README.md)
tests/run.sh filter                         # filters on the cropped pages in tests/repro/filter/ -> tests/output/filter-*.jpg
tests/fixtures/generate.sh   # regenerate the test images
scripts/make-icons.sh        # regenerate PNG icons from icons/icon.svg
```
See `docs/SPEC.md` for the specification, `docs/PLAN1.md`–`PLAN3.md` for the phases and `CLAUDE.md` for the development rules and current status.
