# syntax=docker/dockerfile:1
#
# inkspace: one image, four targets.
#   dev      dependencies only; compose mounts the source and runs `bun run dev`
#   build    builds the demo app and the <script> bundle
#   website  the landing page (https://inkspace.fun), static files served by nginx on :8080
#   runtime  (default) the inkspace server serving the built demo on :8000
#
#   docker build -f Containerfile -t inkspace .     # runtime image
#   docker run -p 127.0.0.1:8000:8000 -v inkspace-data:/data inkspace
#
#   docker build -f Containerfile --target website -t inkspace-website .
#   docker run -p 127.0.0.1:8080:8080 --read-only --tmpfs /tmp inkspace-website

ARG BUN_VERSION=1.5.0
ARG NGINX_VERSION=1.31.11

FROM docker.io/oven/bun:${BUN_VERSION}-slim AS base
WORKDIR /app
ENV BUN_INSTALL_CACHE_DIR=/tmp/bun-cache

# Manifests first, so dependency layers cache across source edits.
FROM base AS manifests
COPY package.json bun.lock ./
COPY packages/core/package.json packages/core/
COPY packages/server/package.json packages/server/
COPY packages/mcp/package.json packages/mcp/
COPY packages/react/package.json packages/react/
COPY packages/vue/package.json packages/vue/
COPY packages/svelte/package.json packages/svelte/
COPY packages/element/package.json packages/element/
COPY apps/demo/package.json apps/demo/
COPY website/package.json website/

FROM manifests AS deps
RUN --mount=type=cache,target=/tmp/bun-cache bun install --frozen-lockfile

# Development: source is bind-mounted by compose.
FROM deps AS dev
ENV DEMO_HOST=0.0.0.0 \
    INKSPACE_DB_URL=/data/inkspace.db
RUN mkdir -p /data && chown -R bun:bun /app /data
USER bun
EXPOSE 8000
CMD ["bun", "run", "dev"]

FROM deps AS build
COPY . .
RUN bun run build

# The landing page: Vite build, then gzip every text file once so nginx serves
# the .gz directly (gzip_static) instead of compressing on each request.
FROM deps AS website-build
COPY . .
RUN cd website && bun run build && bun -e ' \
  const { Glob } = Bun; \
  for (const f of new Glob("**/*.{html,css,js,svg,json,webmanifest,xml,txt,md}").scanSync("dist")) { \
    const data = await Bun.file(`dist/${f}`).bytes(); \
    if (data.length >= 1024) await Bun.write(`dist/${f}.gz`, Bun.gzipSync(data, { level: 9 })); \
  }'

# The official alpine-slim image: nginx without njs and the other optional modules,
# about a third the size of the full alpine image. It runs as root by default;
# nginx.conf moves the pid file and temp paths to /tmp so it runs as the nginx user.
FROM docker.io/library/nginx:${NGINX_VERSION}-alpine-slim AS website
ARG VERSION=dev
LABEL org.opencontainers.image.title="inkspace website" \
      org.opencontainers.image.description="The inkspace landing page, served by nginx" \
      org.opencontainers.image.url="https://inkspace.fun" \
      org.opencontainers.image.source="https://github.com/codingcoffee/inkspace" \
      org.opencontainers.image.licenses="MIT" \
      org.opencontainers.image.version="${VERSION}"
COPY website/nginx/nginx.conf /etc/nginx/nginx.conf
COPY website/nginx/default.conf /etc/nginx/conf.d/default.conf
COPY website/nginx/headers.conf /etc/nginx/snippets/headers.conf
COPY --from=website-build /app/website/dist /usr/share/nginx/html
USER 101:101
# Start nginx directly: the image's entrypoint scripts edit config files, which
# this image neither needs nor can do on a read-only filesystem.
ENTRYPOINT []
CMD ["nginx", "-g", "daemon off;"]
STOPSIGNAL SIGQUIT
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s \
  CMD ["wget", "-q", "--spider", "http://127.0.0.1:8080/healthz"]

# Only the server's production dependencies.
FROM manifests AS prod-deps
RUN --mount=type=cache,target=/tmp/bun-cache bun install --frozen-lockfile --production --filter '@inkspace/server'

FROM base AS runtime
ENV NODE_ENV=production \
    PORT=8000 \
    HOST=0.0.0.0 \
    INKSPACE_DB_URL=/data/inkspace.db \
    INKSPACE_STATIC_DIR=/app/apps/demo/dist
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=prod-deps /app/packages ./packages
COPY --from=build /app/package.json ./
COPY --from=build /app/packages/core/src ./packages/core/src
COPY --from=build /app/packages/server/src ./packages/server/src
COPY --from=build /app/packages/mcp/src ./packages/mcp/src
COPY --from=build /app/packages/element/dist ./packages/element/dist
COPY --from=build /app/apps/demo/dist ./apps/demo/dist
RUN mkdir -p /data && chown bun:bun /data
USER bun
VOLUME /data
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s \
  CMD ["bun", "-e", "fetch('http://127.0.0.1:8000/api/health').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["bun", "packages/server/src/cli.ts"]
