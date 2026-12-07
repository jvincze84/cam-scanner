# Shared by copy.cgi and sync.cgi (SPEC §7.3). Sourced, not executed.
#
# A request starts a background JOB and answers at once with {"id":"…"}. The job writes rclone's
# log, line by line, to /tmp/drive/jobs/<id>.log, which nginx serves as drive/log/<id>.txt; the app
# polls it and shows the lines as a console. The last line is "::done ok" or "::done error <reason>".
# (fcgiwrap does not stream a response, and a job also survives a phone that goes to sleep.)
#
# COPY ONLY: rclone copy / copyto with --ignore-existing never deletes or changes anything on the Drive.
. /tmp/drive/env
JOBS=/tmp/drive/jobs

# bad_request <reason>: HTTP 400 with {"error":"…"}; never returns.
bad_request() {
  printf 'Status: 400 Bad Request\r\nContent-Type: application/json\r\nCache-Control: no-store\r\n\r\n{"error":"%s"}\n' "$1"
  exit 0
}

[ "${REQUEST_METHOD:-}" = POST ] || bad_request "POST only"

# start_job <first log line> <rclone args…>
start_job() {
  intro="$1"; shift
  mkdir -p "$JOBS"
  find "$JOBS" -name '*.log' -mmin +1440 -delete 2>/dev/null
  id="$(date +%s)-$$"
  log="$JOBS/$id.log"
  : > "$log"
  (
    exec >>"$log" 2>&1 </dev/null
    say() { printf '%s\n' "$*"; }
    say "$intro"
    # One copy at a time (two jobs could create the same file twice on the Drive). The lock is
    # released by the kernel when this process ends, whatever happens.
    exec 9>/tmp/drive/lock
    if ! flock -n 9; then
      say "Another Google Drive copy is running, waiting for it…"
      waited=0
      until flock -n 9; do # busybox flock has no -w
        sleep 1
        waited=$((waited + 1))
        if [ "$waited" -ge 300 ]; then say "::done error the other copy did not finish in 5 minutes"; exit 0; fi
      done
    fi
    # rclone rewrites its config when it refreshes the access token: give it a private copy.
    if ! cp "$DRIVE_CONFIG" /tmp/drive/rclone.conf; then say "::done error cannot read the rclone config"; exit 0; fi
    export RCLONE_CONFIG=/tmp/drive/rclone.conf
    if rclone "$@" --drive-root-folder-id "$DRIVE_FOLDER_ID" --ignore-existing -v \
        --stats 1s --stats-one-line --log-format '' --retries 2 --low-level-retries 3; then
      say "::done ok"
    else
      say "::done error rclone failed (exit $?)"
    fi
  ) &
  printf 'Content-Type: application/json\r\nCache-Control: no-store\r\n\r\n{"id":"%s"}\n' "$id"
}
