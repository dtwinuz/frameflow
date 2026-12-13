# FrameFlow — bitta konteyner: Node 24 server (node:sqlite, tashqi paketsiz) + statik sayt (public/).
FROM node:24-alpine
ENV NODE_ENV=production \
    PORT=8080 \
    DATA_DIR=/data \
    STATIC_DIR=/app/public
WORKDIR /app
COPY package.json ./
COPY server/src ./server/src
COPY server/import.js ./server/
COPY public ./public
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s \
  CMD wget -qO- http://127.0.0.1:8080/api/health > /dev/null || exit 1
CMD ["node", "--disable-warning=ExperimentalWarning", "server/src/index.js"]
