FROM caddy:2-alpine
WORKDIR /srv
COPY index.html /srv/index.html
ENV PORT=8080
EXPOSE 8080
CMD ["sh", "-c", "exec caddy file-server --listen :${PORT:-8080} --root /srv"]
