# syntax=docker/dockerfile:1
# COBOT Mentor: multi-stage build -> small, non-root runtime with only the bundled server, web assets and migrations.
ARG NODE_VERSION=26

FROM node:${NODE_VERSION}-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npx vite build --logLevel warn && node scripts/build-server.mjs

FROM node:${NODE_VERSION}-bookworm-slim AS runtime
ENV NODE_ENV=production \
    APP_ENV=production \
    HOST=127.0.0.1 \
    PORT=8787 \
    DATABASE_PATH=/app/data/cobot.db \
    BACKUP_DIR=/app/data/backups \
    STATIC_DIR=/app/dist
WORKDIR /app
COPY --from=build /app/dist ./dist
COPY --from=build /app/dist-server ./dist-server
COPY --from=build /app/migrations ./migrations
COPY deploy/docker-entrypoint.sh /usr/local/bin/cobot-entrypoint
RUN chmod 0755 /usr/local/bin/cobot-entrypoint && mkdir -p /app/data && chown node:node /app/data
USER node
VOLUME ["/app/data"]
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8787)+'/api/meta/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
STOPSIGNAL SIGTERM
ENTRYPOINT ["cobot-entrypoint"]
CMD ["node", "--enable-source-maps", "dist-server/server.mjs"]
