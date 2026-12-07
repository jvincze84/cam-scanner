#!/bin/sh
# Downloads pinned third-party libraries and verifies their sha256.
# Usage: fetch-vendor.sh [target-dir]   (default: vendor)
set -eu

# name url sha256
# opencv.js 4.10.0 is self-contained (the WASM is embedded as base64): no .wasm file to serve.
VENDOR_LIST='
pdf-lib.min.js https://unpkg.com/pdf-lib@1.17.1/dist/pdf-lib.min.js 0f9a5cad07941f0826586c94e089d89b918c46e5c17cf2d5a3c6f666e3bc694f
opencv.js https://docs.opencv.org/4.10.0/opencv.js e9aa95159522347410aba2321a72b19a71764de737b29030a341439ab60ea724
'

dir="${1:-vendor}"
mkdir -p "$dir"
echo "$VENDOR_LIST" | while read -r name url sha; do
  [ -n "$name" ] || continue
  echo "fetching $name"
  curl -fsSL --retry 3 -o "$dir/$name" "$url"
  echo "$sha  $dir/$name" | sha256sum -c - || { echo "sha256 mismatch: $name" >&2; exit 1; }
done
