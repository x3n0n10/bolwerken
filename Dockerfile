FROM node:26-bookworm-slim AS base
WORKDIR /app

FROM base AS web
WORKDIR /app/web
COPY web/package.json web/package-lock.json ./
RUN npm ci
# The web build imports a few modules from server/src.
COPY server/src /app/server/src
COPY web .
RUN npm run build

# Chromium and its apt libraries; the version comes from server/package.json.
FROM base AS browser
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
COPY server/package.json /tmp/package.json
RUN npx --yes playwright-core@$(node -p "require('/tmp/package.json').dependencies['playwright-core']") install --with-deps chromium \
    && rm -rf /var/lib/apt/lists/* /tmp/package.json \
    && mkdir /data /invoices && chown node:node /data /invoices

FROM browser
# Chromium's sandbox needs user namespaces, which a non-root container lacks.
# Safe here: the renderer only loads our own HTML, with JS off and network blocked.
ENV CHROMIUM_NO_SANDBOX=1
ENV HOME=/tmp
ENV NODE_ENV=production
WORKDIR /app/server
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev
COPY server/src src
COPY --from=web /app/web/dist /app/web/dist
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node","src/index.ts"]
