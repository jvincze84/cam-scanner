#!/usr/bin/env bash
# Synthetic test images (Pillow in Docker) and the fake-camera video (ffmpeg).
set -euo pipefail
cd "$(dirname "$0")"

docker run --rm -v "$PWD:/f" -e UIDGID="$(id -u):$(id -g)" python:3.12-slim sh -euc '
  pip install -q --root-user-action=ignore pillow numpy
  cd /f && mkdir -p detect && python3 make_images.py && python3 make_detect.py
  chown -R "$UIDGID" portrait.png exif6.jpg frame-perspective.png detect
'

# A shaken photo (horizontal motion blur) for the blur warning (SPEC §6.6).
blur=(-hide_banner -loglevel error -y -i detect/easy-wood-portrait.jpg -vf "avgblur=sizeX=14:sizeY=1" -q:v 3 detect/shaken-wood-portrait.jpg)
if command -v ffmpeg >/dev/null; then
  ffmpeg "${blur[@]}"
else
  docker run --rm -u "$(id -u):$(id -g)" -v "$PWD:/f" -w /f --entrypoint ffmpeg linuxserver/ffmpeg "${blur[@]}"
fi

# Fake camera video (Chromium loops it).
for pair in frame-perspective:paper-perspective; do
  args=(-hide_banner -loglevel error -y -loop 1 -i "${pair%%:*}.png" -t 2 -r 15 -pix_fmt yuv420p -f yuv4mpegpipe "${pair##*:}.y4m")
  if command -v ffmpeg >/dev/null; then
    ffmpeg "${args[@]}"
  else
    docker run --rm -u "$(id -u):$(id -g)" -v "$PWD:/f" -w /f --entrypoint ffmpeg linuxserver/ffmpeg "${args[@]}"
  fi
  rm "${pair%%:*}.png"
done
