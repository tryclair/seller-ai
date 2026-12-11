# Seller AI on any server: one container, data in /data. See docs/self-host.md.
FROM node:25-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build:ui && npm run build:node

FROM node:25-slim
ENV NODE_ENV=production DATA_DIR=/data BIND=0.0.0.0 PORT=8787
WORKDIR /app
# The bundle holds every dependency, so the image needs no node_modules.
COPY --from=build /app/dist ./dist
COPY --from=build /app/ui ./ui
COPY --from=build /app/migrations ./migrations
COPY --from=build /app/scripts/node-keys.mjs ./scripts/node-keys.mjs
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD node -e "fetch('http://127.0.0.1:8787/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# Make the install keys on first start (never printed, never replaced), then run.
CMD ["sh", "-c", "node scripts/node-keys.mjs /data && exec node --disable-warning=ExperimentalWarning dist/node.js"]
