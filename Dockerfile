FROM --platform=${BUILDPLATFORM} node:24@sha256:8530f76a96d88820d288761f022e318970dda93d01536919fbc16076b7983e63 AS dependencies

WORKDIR /opt/node_app
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable

# Source-only edits reuse the installed dependencies.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY excalidraw-app/package.json excalidraw-app/
COPY workspace-server/package.json workspace-server/
COPY packages/common/package.json packages/common/
COPY packages/element/package.json packages/element/
COPY packages/excalidraw/package.json packages/excalidraw/
COPY packages/fractional-indexing/package.json packages/fractional-indexing/
COPY packages/history/package.json packages/history/
COPY packages/laser-pointer/package.json packages/laser-pointer/
COPY packages/math/package.json packages/math/
COPY packages/sloppy/package.json packages/sloppy/
COPY packages/utils/package.json packages/utils/

# Keep optional native dependencies for the build platform.
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store,sharing=locked \
    HUSKY=0 pnpm install --frozen-lockfile --store-dir /pnpm/store \
    --package-import-method copy --config.fetch-timeout=600000

FROM dependencies AS source
COPY . .

FROM source AS static-build
ARG NODE_ENV=production
RUN pnpm build:app:docker

FROM source AS workspace-build
RUN VITE_APP_WORKSPACE_ENABLED=true pnpm build:app:docker
RUN pnpm exec esbuild workspace-server/server.ts --bundle --platform=node \
    --target=node24 --outfile=/opt/node_app/workspace-server/server.cjs

FROM node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS workspace
RUN apt-get update \
    && apt-get install -y --no-install-recommends git ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && command -v flock \
    && command -v git
WORKDIR /opt/excalidraw
COPY --from=workspace-build /opt/node_app/workspace-server/server.cjs ./
COPY --from=workspace-build /opt/node_app/excalidraw-app/build ./public
ENV NODE_ENV=production \
    DATA_DIR=/data \
    PORT=3000 \
    WORKSPACE_BIND=0.0.0.0 \
    WORKSPACE_STATIC_DIR=/opt/excalidraw/public
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=3s --start-period=5s --start-interval=1s \
    CMD ["node", "-e", "fetch('http://127.0.0.1:' + process.env.PORT + '/api/health').then(async r => { if (!r.ok || !(await r.json()).ready) process.exitCode = 1; }).catch(() => { process.exitCode = 1; })"]
ENTRYPOINT ["node", "server.cjs"]

FROM nginx:stable-alpine-slim@sha256:2c605dbeab79a6b2a63340474fe58119d0ef95bdc4b1f41df0aa689659b3d13b AS static
COPY --from=static-build /opt/node_app/excalidraw-app/build /usr/share/nginx/html
HEALTHCHECK CMD wget -q -O /dev/null http://localhost || exit 1
