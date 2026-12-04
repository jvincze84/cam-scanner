#!/usr/bin/env bash
# All tests run in Docker. Usage:
#   tests/run.sh                      unit + e2e
#   tests/run.sh unit
#   tests/run.sh e2e [playwright args]
#   tests/run.sh auth [playwright args]
#   tests/run.sh screenshots
#   tests/run.sh shot <scenario> [--device iphone|pixel] [--dark]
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
  docker volume rm "$ID-upload" >/dev/null 2>&1 || true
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
  if [ ! -f "$TESTS/fixtures/paper.y4m" ] || [ ! -f "$TESTS/fixtures/exif6.jpg" ]; then
    "$TESTS/fixtures/generate.sh"
  fi
  mkdir -p "$TESTS/output"
  echo "building images…"
  build -t "$APP_IMAGE" "$ROOT"
  build -t "$TEST_IMAGE" "$TESTS"
  docker network create "$ID" >/dev/null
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

cmd="${1:-all}"
[ $# -gt 0 ] && shift
case "$cmd" in
  all) unit; e2e ;;
  unit) unit ;;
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
