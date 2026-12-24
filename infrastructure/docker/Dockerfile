# syntax=docker/dockerfile:1
# The server of JARVIS together with the version of the app for browsers.
#   docker build -f infrastructure/docker/Dockerfile -t jarvis .

FROM node:22.24.0-bookworm-slim AS build
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0 CI=1 EXPO_NO_TELEMETRY=1
WORKDIR /app
RUN corepack enable
# Downloads the dependencies again only when the lockfile changes.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm fetch
COPY . .
RUN pnpm install --offline --frozen-lockfile
RUN pnpm --filter @jarvis/backend build && pnpm --filter @jarvis/mobile build:web
# From here on, only what the server needs to run.
RUN rm -rf node_modules apps/*/node_modules packages/*/node_modules \
  && pnpm install --offline --frozen-lockfile --prod --filter '@jarvis/backend...' \
    --config.node-linker=isolated --config.shamefully-hoist=true

FROM node:22.24.0-bookworm-slim
ENV NODE_ENV=production WEB_DIR=/app/web DATA_DIR=/data
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/apps/backend/package.json ./
COPY --from=build /app/apps/backend/dist ./dist
COPY --from=build /app/apps/mobile/dist ./web
# Used only by the trial version, which keeps its generated secrets here.
RUN mkdir /data && chown node:node /data
VOLUME /data
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=40s CMD ["node", "-e", \
  "fetch(`http://127.0.0.1:${process.env.PORT || 3000}/health/ready`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "--enable-source-maps", "dist/main.js"]
