# Parity application image.
#
# This image intentionally does NOT include Python or GnuCOBOL. Untrusted code
# must never run inside the application container. Execution is delegated to the
# separate runner image (sandbox/Dockerfile) via PARITYGATE_SANDBOX=docker, and is
# refused when no sandbox is configured.
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm install --no-audit --no-fund
COPY . .
RUN npm run build

FROM node:22-bookworm-slim
RUN groupadd --system parity && useradd --system --gid parity --home /app parity
WORKDIR /app
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8787 \
    PARITYGATE_DATA_DIR=/data

COPY package*.json ./
RUN npm install --omit=dev --no-audit --no-fund && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY server ./server
COPY scripts ./scripts

RUN mkdir -p /data && chown -R parity:parity /data /app
USER parity

EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8787)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server/index.mjs"]
