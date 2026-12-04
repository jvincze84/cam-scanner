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
    PRECACHE="'./',$(find index.html manifest.webmanifest css js icons vendor -type f ! -name '*.svg' | LC_ALL=C sort | sed "s/.*/'&'/" | tr '\n' ',')"; \
    sed -i "s|'__PRECACHE__'|${PRECACHE%,}|" sw.js; \
    sed -i "s/__VERSION__/${VERSION}/g" sw.js js/version.js index.html; \
    printf '{"version":"%s","builtAt":"%s"}\n' "$VERSION" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > version.json
RUN mkdir -p /data/upload

FROM nginxinc/nginx-unprivileged:alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /out /usr/share/nginx/html
# Writable by the nginx user; a new named volume mounted here inherits the ownership.
COPY --from=build --chown=101:101 /data /data
EXPOSE 8080
