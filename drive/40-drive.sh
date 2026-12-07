#!/bin/sh
# nginx image entrypoint hook (runs before nginx starts): prepares the Google Drive copy (SPEC §7.3).
# It only starts something (fcgiwrap, which runs copy.cgi / sync.cgi on request) when DRIVE_FOLDER_ID
# is set and the rclone config is readable; otherwise drive/status.json says "not configured".
D=/tmp/drive
CONFIG="${DRIVE_CONFIG:-/secret/rclone.conf}"
mkdir -p "$D"
if [ -n "${DRIVE_FOLDER_ID:-}" ] && [ -r "$CONFIG" ]; then
  # fcgiwrap does not hand its own environment to the scripts: they read this file.
  printf "DRIVE_FOLDER_ID='%s'\nDRIVE_REMOTE='%s'\nDRIVE_CONFIG='%s'\nSOURCE_DIR='%s'\n" \
    "$DRIVE_FOLDER_ID" "${DRIVE_REMOTE:-gdrive}" "$CONFIG" "${SOURCE_DIR:-/data/upload}" > "$D/env"
  rm -f "$D/fcgi.sock"
  nohup fcgiwrap -c 4 -s "unix:$D/fcgi.sock" >/proc/1/fd/1 2>/proc/1/fd/2 &
  printf '{"configured":true}\n' > "$D/status.json"
  echo "Google Drive copy is on (folder ${DRIVE_FOLDER_ID})"
else
  printf '{"configured":false}\n' > "$D/status.json"
  echo "Google Drive copy is off (DRIVE_FOLDER_ID empty, or $CONFIG missing / not readable by uid $(id -u))"
fi
exit 0
