# syntax=docker/dockerfile:1
FROM alpine:3 AS build
RUN apk add --no-cache curl
WORKDIR /src
COPY scripts/fetch-vendor.sh scripts/
RUN sh scripts/fetch-vendor.sh /out/vendor
COPY index.html manifest.webmanifest sw.js /out/
COPY css /out/css
COPY js /out/js
COPY icons /out/icons
# Only used by the tests to produce a second "deployment" of the same sources.
ARG VERSION_SUFFIX=""
RUN set -eu; cd /out; \
    VERSION="$(find . -type f | LC_ALL=C sort | xargs sha256sum | sha256sum | cut -c1-12)${VERSION_SUFFIX}"; \
    PRECACHE="'./',$(find index.html manifest.webmanifest css js icons vendor -type f ! -name '*.svg' ! -name 'opencv.js' | LC_ALL=C sort | sed "s/.*/'&'/" | tr '\n' ',')"; \
    sed -i "s|'__PRECACHE__'|${PRECACHE%,}|" sw.js; \
    sed -i "s/__OPENCV__/$(sha256sum vendor/opencv.js | cut -c1-12)/" sw.js; \
    sed -i "s/__VERSION__/${VERSION}/g" sw.js js/version.js index.html; \
    printf '{"version":"%s","builtAt":"%s"}\n' "$VERSION" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > version.json
RUN mkdir -p /data/upload

FROM nginxinc/nginx-unprivileged:alpine
# Optional Google Drive copy (SPEC §7.3): rclone (static binary from the pinned official image) and
# fcgiwrap, which lets nginx run the two small CGI scripts that stream rclone's log to the app.
USER root
RUN apk add --no-cache fcgiwrap
COPY --from=rclone/rclone:1.76.0 /usr/local/bin/rclone /usr/local/bin/rclone
COPY --chmod=755 drive/lib.sh /usr/local/lib/drive/lib.sh
COPY --chmod=755 drive/copy.cgi drive/sync.cgi /usr/local/lib/drive/
COPY --chmod=755 drive/40-drive.sh /docker-entrypoint.d/40-drive.sh
USER 101
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /out /usr/share/nginx/html
# Writable by the nginx user; a new named volume mounted here inherits the ownership.
COPY --from=build --chown=101:101 /data /data
EXPOSE 8080
