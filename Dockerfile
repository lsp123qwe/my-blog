FROM node:22-alpine
ENV PORT=8080
WORKDIR /app
COPY . .
RUN cp -f site-build.mjs.txt site-build.mjs 2>/dev/null; node site-build.mjs
CMD ["node", "server.mjs"]
