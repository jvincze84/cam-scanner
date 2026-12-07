#!/bin/sh
# POST drive/copy?name=<file>.pdf : copy that one uploaded PDF to the Drive.
. /usr/local/lib/drive/lib.sh

# name=<percent-encoded> from the query string
raw="$(printf '%s' "${QUERY_STRING:-}" | sed -n 's/^\(.*&\)\{0,1\}name=\([^&]*\).*$/\2/p')"
name="$(printf '%b' "$(printf '%s' "$raw" | sed 's/+/ /g; s/%\([0-9A-Fa-f][0-9A-Fa-f]\)/\\x\1/g')")"

# Same rules as the upload location in nginx.conf: a plain *.pdf name, no path, no leading dot.
case "$name" in
  ''|.*|*/*|*\\*|*'
'*|*[[:cntrl:]]*) bad_request "bad file name" ;;
  *.pdf) ;;
  *) bad_request "bad file name" ;;
esac
[ -f "$SOURCE_DIR/$name" ] || bad_request "$name is not on the server"

start_job "Copying $name to Google Drive…" copyto "$SOURCE_DIR/$name" "$DRIVE_REMOTE:$name"
