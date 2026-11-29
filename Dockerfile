# JARVIS account server + website. Build the artifacts first: `npm run build:deploy`
# (web app -> out/web, server bundle -> server/dist). This image only installs runtime packages.
FROM node:22-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app/server
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY server/dist ./dist
COPY out/web /app/web
# On-device embedding model for semantic memory on the website (same model as the Mac app).
COPY resources/models/multi-qa-minilm-l6.onnx resources/models/minilm-vocab.txt /app/models/
RUN mkdir -p /data && chown node:node /data
USER node
ENV WEB_ROOT=/app/web MODELS_DIR=/app/models DATA_DIR=/data PORT=8080 HOST=0.0.0.0
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:8080/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/index.js"]
