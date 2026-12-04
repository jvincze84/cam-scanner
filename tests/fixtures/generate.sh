#!/usr/bin/env bash
# Synthetic test images (Pillow in Docker) and the fake-camera video (ffmpeg).
set -euo pipefail
cd "$(dirname "$0")"

docker run --rm -v "$PWD:/f" -e UIDGID="$(id -u):$(id -g)" python:3.12-slim sh -euc '
  pip install -q --root-user-action=ignore pillow
  cd /f && python3 make_images.py
  chown "$UIDGID" portrait.png exif6.jpg frame.png
'

args=(-hide_banner -loglevel error -y -loop 1 -i frame.png -t 2 -r 15 -pix_fmt yuv420p -f yuv4mpegpipe paper.y4m)
if command -v ffmpeg >/dev/null; then
  ffmpeg "${args[@]}"
else
  docker run --rm -u "$(id -u):$(id -g)" -v "$PWD:/f" -w /f --entrypoint ffmpeg linuxserver/ffmpeg "${args[@]}"
fi
rm frame.png
