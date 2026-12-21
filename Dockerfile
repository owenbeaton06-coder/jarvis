# JARVIS account server + website, built from source, so any host that takes a Dockerfile can run it.
FROM node:22-bookworm-slim AS build
WORKDIR /src
# Install scripts are skipped: they are for the Mac app (Electron), which is not part of this image.
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY server/package.json server/package-lock.json server/
RUN npm --prefix server ci --ignore-scripts --no-audit --no-fund
COPY vite.web.config.ts tsconfig*.json ./
COPY scripts/fetch-models.mjs scripts/
COPY src src
COPY server/build.mjs server/
COPY server/src server/src
RUN npm run build:deploy && node scripts/fetch-models.mjs --server

FROM node:22-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app/server
COPY server/package.json server/package-lock.json ./
# No install scripts: onnxruntime-node's would download GPU (CUDA) files this server never uses; its CPU build is in the package.
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund && npm cache clean --force
COPY --from=build /src/server/dist ./dist
# Published releases (installers live on their external host; this lists them with checksums).
COPY server/release-manifest.json ./
COPY --from=build /src/out/web /app/web
# On-device embedding model for semantic memory on the website (same model as the Mac app).
COPY --from=build /src/resources/models /app/models
RUN mkdir -p /data && chown node:node /data
USER node
ENV WEB_ROOT=/app/web MODELS_DIR=/app/models DATA_DIR=/data PORT=8080 HOST=0.0.0.0
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/index.js"]
