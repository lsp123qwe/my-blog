# ---------- 第一步：构建静态文件 ----------
FROM node:22-alpine AS builder

WORKDIR /app

# 项目零依赖，不需要 npm install，构建只需一两秒
COPY build.mjs ./
COPY lib ./lib
COPY content ./content
COPY public ./public

RUN node build.mjs

# ---------- 第二步：用 nginx 托管 ----------
FROM nginx:1.27-alpine

# 平台会注入 PORT，未注入时默认 8080
ENV PORT=8080

COPY nginx/default.conf.template /etc/nginx/templates/default.conf.template
COPY --from=builder /app/dist /usr/share/nginx/html

EXPOSE 8080
