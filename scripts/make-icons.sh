#!/bin/sh
# Generates the PNG icons from icons/icon.svg (runs in Docker). Commit the results.
set -eu
cd "$(dirname "$0")/.."
docker run --rm -v "$PWD/icons:/icons" alpine:3 sh -euc "
  apk add --no-cache rsvg-convert >/dev/null
  cd /icons
  # full-bleed variant (square background) for maskable and Apple icons
  sed 's/rx=\"96\"/rx=\"0\"/' icon.svg > /tmp/square.svg
  rsvg-convert -w 192 -h 192 icon.svg -o icon-192.png
  rsvg-convert -w 512 -h 512 icon.svg -o icon-512.png
  rsvg-convert -w 512 -h 512 /tmp/square.svg -o icon-maskable-512.png
  rsvg-convert -w 180 -h 180 /tmp/square.svg -o apple-touch-icon.png
  rsvg-convert -w 32 -h 32 icon.svg -o favicon.png
  chown $(id -u):$(id -g) *.png
"
ls -l icons
