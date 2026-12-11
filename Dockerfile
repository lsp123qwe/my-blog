FROM node:22-alpine
ENV PORT=8080
WORKDIR /app
COPY . .
# iOS 上传常把 site-build.mjs 改名成 "site-build (1).mjs" 或加 .txt，这里按常见改名兜底
RUN for f in "site-build (1).mjs" "site-build (1).mjs.txt" "site-build.mjs.txt" "site-build.mjs"; do [ -f "$f" ] && cp -f "$f" site-build.mjs && break; done; node site-build.mjs
CMD ["node", "server.mjs"]
