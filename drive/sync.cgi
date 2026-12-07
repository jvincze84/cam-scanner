#!/bin/sh
# POST drive/sync : copy every uploaded PDF that is not on the Drive yet.
. /usr/local/lib/drive/lib.sh

start_job "Copying the uploaded PDFs that are not on Google Drive yet…" copy "$SOURCE_DIR" "$DRIVE_REMOTE:" --include '*.pdf' --max-depth 1
