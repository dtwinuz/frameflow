# FrameFlow — statik sayt (public/) Caddy ichida. Ma'lumotlar Firebase'da (frame-flow-uz), serverda hech narsa saqlanmaydi.
FROM caddy:2-alpine
COPY deploy/Caddyfile /etc/caddy/Caddyfile
COPY public/ /srv/
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s \
  CMD wget -qO- http://127.0.0.1:8080/health > /dev/null || exit 1
