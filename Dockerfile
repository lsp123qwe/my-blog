FROM node:22-alpine
ENV PORT=8080
WORKDIR /app
COPY . .
RUN node site-build.mjs || node site-build.mjs.txt
CMD ["node", "server.mjs"]
