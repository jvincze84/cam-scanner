#!/usr/bin/env bash
# All tests run in Docker. Usage:
#   tests/run.sh                      unit + e2e
#   tests/run.sh unit
#   tests/run.sh e2e [playwright args]
#   tests/run.sh auth [playwright args]
#   tests/run.sh screenshots
#   tests/run.sh shot <scenario> [--device iphone|pixel] [--dark]
#   tests/run.sh drive                the Google Drive copy (copy.cgi / sync.cgi in the app image) against a local folder instead of the Drive
#   tests/run.sh repro [--maps] [photo…]  detection on real photos (default: all in tests/repro/);
#                                     --maps also writes the detector's intermediate maps
#   tests/run.sh filter [page…]       page filters on cropped pages (default: all in tests/repro/filter/)
set -euo pipefail

TESTS="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(dirname "$TESTS")"
ID="camscan-test-$$"
APP_IMAGE="cam-scanner-pwa:test"
APP2_IMAGE="cam-scanner-pwa:test-v2"
TEST_IMAGE="cam-scanner-pwa-tests"
PROXY_IMAGE="nginxinc/nginx-unprivileged:alpine"
containers=()

cleanup() {
  for c in "${containers[@]:-}"; do [ -n "$c" ] && docker rm -fv "$c" >/dev/null 2>&1 || true; done
  docker network rm "$ID" >/dev/null 2>&1 || true
  docker volume rm "$ID-upload" "$ID-dup" >/dev/null 2>&1 || true
}
trap cleanup EXIT

build() { # quiet unless it fails
  local log
  log="$(docker build "$@" 2>&1)" || { echo "$log" >&2; exit 1; }
}

unit() {
  docker run --rm -v "$ROOT:/p:ro" -w /p node:22-alpine sh -c 'node --test tests/unit/*.test.mjs'
}

wait_healthy() { # container port
  for _ in $(seq 1 100); do
    docker exec "$1" wget -qO- "http://127.0.0.1:$2/healthz" >/dev/null 2>&1 && return 0
    sleep 0.2
  done
  docker logs "$1" >&2
  echo "$1 did not become healthy" >&2
  return 1
}

start_app() { # alias image
  containers+=("$ID-$1")
  docker run -d --name "$ID-$1" --network "$ID" --network-alias "$1" --read-only --tmpfs /tmp \
    -v "$ID-upload:/data/upload" "$2" >/dev/null
  wait_healthy "$ID-$1" 8080
}

prepare() {
  if [ ! -f "$TESTS/fixtures/paper-perspective.y4m" ] || [ ! -f "$TESTS/fixtures/exif6.jpg" ]; then
    "$TESTS/fixtures/generate.sh"
  fi
  mkdir -p "$TESTS/output"
  echo "building images…"
  build -t "$APP_IMAGE" "$ROOT"
  build -t "$TEST_IMAGE" "$TESTS"
  docker network inspect "$ID" >/dev/null 2>&1 || docker network create "$ID" >/dev/null
  start_app app "$APP_IMAGE"
}

# playwright <forward spec> [docker env args…] -- [playwright args…]
playwright() {
  local forward="$1"; shift
  local env=()
  while [ "$1" != "--" ]; do env+=(-e "$1"); shift; done
  shift
  docker run --rm --init --ipc=host --network "$ID" -u "$(id -u):$(id -g)" \
    -e HOME=/tmp -e "FORWARD=$forward" "${env[@]}" \
    -v "$TESTS:/work/tests" -v "$ID-upload:/uploads:ro" -w /work/tests "$TEST_IMAGE" \
    npx --prefix /work playwright test -c playwright.config.js "$@"
}

e2e() {
  prepare
  playwright "8080:app:8080" SUITE=e2e -- "$@"
}

auth() {
  prepare
  build -t "$APP2_IMAGE" --build-arg VERSION_SUFFIX=-v2 "$ROOT"
  start_app app2 "$APP2_IMAGE"
  containers+=("$ID-authproxy")
  docker run -d --name "$ID-authproxy" --network "$ID" --network-alias authproxy --read-only --tmpfs /tmp \
    -v "$TESTS/authproxy/nginx.conf:/etc/nginx/conf.d/default.conf:ro" \
    -v "$TESTS/authproxy/login.html:/srv/login/index.html:ro" "$PROXY_IMAGE" >/dev/null
  wait_healthy "$ID-authproxy" 8080
  playwright "8080:authproxy:8080,8081:authproxy:8081" SUITE=auth -- "$@"
}

shots() { # scenario|all device dark
  prepare
  playwright "8080:app:8080" SUITE=shot "SHOT=$1" "DEVICE=$2" "DARK=$3" --
}

# Photos must be inside tests/ (mounted into the container); others are copied to tests/repro/.
repro() { # suite args…
  local suite="$1" list=() p maps=0
  shift
  for p in "$@"; do
    [ "$p" = "--maps" ] && { maps=1; continue; }
    [ -f "$p" ] || { echo "no such file: $p" >&2; exit 2; }
    p="$(cd "$(dirname "$p")" && pwd)/$(basename "$p")"
    case "$p" in
      "$TESTS"/*) ;;
      *) cp "$p" "$TESTS/repro/"; p="$TESTS/repro/$(basename "$p")" ;;
    esac
    list+=("${p#"$TESTS"/}")
  done
  prepare
  local joined
  joined="$(IFS=,; echo "${list[*]:-}")"
  playwright "8080:app:8080" "SUITE=$suite" "REPRO=$joined" "REPRO_MAPS=$maps" --
}

# The Google Drive copy inside the app image (SPEC §7.3: drive/copy.cgi, drive/sync.cgi), with an
# rclone "alias" remote (a tmpfs folder) standing in for the Drive. Everything is observed over HTTP.
drive() {
  local conf="$TESTS/output/drive-test" n="$ID-drive"
  docker network inspect "$ID" >/dev/null 2>&1 || docker network create "$ID" >/dev/null
  build -t "$APP_IMAGE" "$ROOT"
  rm -rf "$conf" "$conf-broken"; mkdir -p "$conf" "$conf-broken"
  printf '[gdrive]\ntype = alias\nremote = /dest\n' > "$conf/rclone.conf"
  printf '[gdrive]\ntype = alias\nremote = /proc/nowhere\n' > "$conf-broken/rclone.conf"
  chmod -R a+rX "$conf" "$conf-broken"
  fail() { echo "drive test FAILED: $1" >&2; docker logs "$n" 2>&1 | tail -15 >&2; exit 1; }
  run_() { docker exec "$n" sh -c "$1"; }
  # post_ <action>: starts the job, then reads its log until the last line (or 30 s); prints the log.
  # A refused request prints "::done error <reason>".
  post_() {
    docker exec "$n" sh -c '
      r="$(wget -qO- --post-data=x "http://127.0.0.1:8080/drive/$1" 2>&1)" || {
        wget -qO- --post-data=x "http://127.0.0.1:8080/drive/$1" 2>&1 | grep -o "\"error\":\"[^\"]*" | sed "s/.*:\"/::done error /" | grep . || echo "::done error refused"; exit 0; }
      id="$(echo "$r" | sed "s/.*\"id\":\"\([^\"]*\)\".*/\1/")"
      for _ in $(seq 1 60); do
        t="$(wget -qO- "http://127.0.0.1:8080/drive/log/$id.txt")"
        echo "$t" | grep -q "^::done" && break
        sleep 0.5
      done
      echo "$t"' sh "$1"
  }
  start_() { # confdir [folder id]
    docker rm -fv "$n" >/dev/null 2>&1 || true
    containers+=("$n")
    docker run -d --name "$n" --network "$ID" --read-only --tmpfs /tmp --tmpfs /dest:uid=101,mode=700 \
      -v "$ID-dup:/data/upload" -v "$1:/secret:ro" -e DRIVE_FOLDER_ID="${2-test}" "$APP_IMAGE" >/dev/null
    wait_healthy "$n" 8080
  }
  docker volume create "$ID-dup" >/dev/null

  start_ "$conf"
  run_ 'wget -qO- http://127.0.0.1:8080/drive/status.json' | grep -q '"configured":true' || fail "status is not configured:true"
  run_ 'echo keep > /dest/a.pdf; echo old > /dest/old.pdf; cd /data/upload; echo one > a.pdf; echo two > b.pdf; echo text > note.txt; echo acc > "Számla 1.pdf"'

  # One file.
  out="$(post_ 'copy?name=b.pdf')"
  echo "$out" | tail -1 | grep -qx '::done ok' || fail "copy b.pdf: $out"
  run_ 'grep -q two /dest/b.pdf' || fail "b.pdf was not copied"
  run_ '[ ! -e /dest/Számla\ 1.pdf ]' || fail "copy of one file copied another"
  out="$(post_ 'copy?name=Sz%C3%A1mla%201.pdf')"
  echo "$out" | tail -1 | grep -qx '::done ok' || fail "copy of an accented name: $out"
  run_ 'grep -q acc "/dest/Számla 1.pdf"' || fail "the accented name was not copied"
  post_ 'copy?name=a.pdf' | tail -1 | grep -qx '::done ok' || fail "copy a.pdf"
  run_ 'grep -q keep /dest/a.pdf' || fail "an existing Drive file was overwritten"
  # Names that are not an uploaded PDF are refused.
  for bad in '..%2Fetc%2Fpasswd.pdf' 'a%2Fb.pdf' '.h.pdf' 'note.txt' 'missing.pdf' '' '%00.pdf'; do
    post_ "copy?name=$bad" | tail -1 | grep -q '^::done error' || fail "bad name accepted: '$bad'"
  done
  run_ '[ ! -e /dest/note.txt ]' || fail "a non-PDF was copied"
  # The actions are POST only.
  run_ 'wget -qO- http://127.0.0.1:8080/drive/sync' >/dev/null 2>&1 && fail "GET drive/sync was accepted"

  # Everything.
  out="$(post_ sync)"
  echo "$out" | tail -1 | grep -qx '::done ok' || fail "sync: $out"
  run_ 'grep -q one /dest/a.pdf' && fail "sync overwrote a.pdf"
  run_ '[ ! -e /dest/note.txt ] && grep -q old /dest/old.pdf && grep -q keep /dest/a.pdf' || fail "sync copied a non-PDF or lost a file"
  # Deleting on the server never deletes on the Drive; a later file is copied.
  run_ 'rm /data/upload/*.pdf; echo three > /data/upload/c.pdf'
  post_ sync | tail -1 | grep -qx '::done ok' || fail "second sync"
  run_ 'grep -q two /dest/b.pdf && grep -q keep /dest/a.pdf && grep -q three /dest/c.pdf' || fail "the Drive lost a file or c.pdf is missing"

  # One copy at a time, and the log can be read while the job runs: another process holds the lock
  # for 4 s; the "waiting" line must be readable at once, and the job must not be done yet.
  run_ 'echo big > /data/upload/big.pdf; rm -f /dest/big.pdf'
  docker exec -d "$n" sh -c 'flock /tmp/drive/lock sleep 4'
  sleep 0.5
  id="$(docker exec "$n" wget -qO- --post-data=x 'http://127.0.0.1:8080/drive/copy?name=big.pdf' | sed 's/.*"id":"\([^"]*\)".*/\1/')"
  sleep 1
  partial="$(docker exec "$n" wget -qO- "http://127.0.0.1:8080/drive/log/$id.txt")"
  echo "$partial" | grep -q '^Another Google Drive copy is running' || fail "no 'waiting' line while the job runs: $partial"
  echo "$partial" | grep -q '^::done' && fail "the job was done while the lock was held: $partial"
  sleep 5
  docker exec "$n" wget -qO- "http://127.0.0.1:8080/drive/log/$id.txt" | tail -1 | grep -qx '::done ok' || fail "the job did not finish after the wait"
  run_ 'grep -q big /dest/big.pdf' || fail "big.pdf was not copied after the wait"
  # Log names are not a way to read other files.
  run_ 'wget -qO- "http://127.0.0.1:8080/drive/log/..%2F..%2Fenv.txt"' >/dev/null 2>&1 && fail "a log path outside the jobs was served"
  run_ 'wget -qO- "http://127.0.0.1:8080/drive/log/nope.txt"' >/dev/null 2>&1 && fail "an unknown log was served"

  # A broken Drive: the error is in the log, the app keeps working.
  start_ "$conf-broken"
  run_ 'echo x > /data/upload/z.pdf'
  out="$(post_ 'copy?name=z.pdf')"
  echo "$out" | tail -1 | grep -q '^::done error' || fail "a broken Drive was not reported: $out"

  # Not configured: nothing starts, the status says so.
  start_ "$conf" ""
  run_ 'wget -qO- http://127.0.0.1:8080/drive/status.json' | grep -q '"configured":false' || fail "unconfigured status"
  echo "drive: all checks passed"
}

cmd="${1:-all}"
[ $# -gt 0 ] && shift
case "$cmd" in
  all) unit; drive; e2e ;;
  drive) drive ;;
  unit) unit ;;
  repro) repro repro "$@" ;;
  filter) repro filter "$@" ;;
  e2e) e2e "$@" ;;
  auth) auth "$@" ;;
  screenshots) rm -f "$TESTS"/output/shot-*.png; shots all all all ;;
  shot)
    [ $# -ge 1 ] || { echo "usage: tests/run.sh shot <scenario> [--device iphone|pixel] [--dark]" >&2; exit 2; }
    scenario="$1"; shift
    device=pixel dark=0
    while [ $# -gt 0 ]; do
      case "$1" in
        --device) device="$2"; shift 2 ;;
        --dark) dark=1; shift ;;
        *) echo "unknown option: $1" >&2; exit 2 ;;
      esac
    done
    shots "$scenario" "$device" "$dark" ;;
  *) echo "unknown command: $cmd" >&2; exit 2 ;;
esac
