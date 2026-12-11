FROM node:22-alpine AS builder
WORKDIR /app
COPY . .

# 手机上上传时子文件夹会丢失，所有文件都平铺在根目录。
# 这里先把它们放回各自该在的位置，再执行构建。
RUN mkdir -p lib public/assets public/admin content/posts content/pages nginx; \
    mv -f markdown.mjs templates.mjs lib/ 2>/dev/null; \
    mv -f style.css public/assets/ 2>/dev/null; \
    mv -f favicon.svg public/ 2>/dev/null; \
    mv -f index.html config.yml sveltia-cms.js public/admin/ 2>/dev/null; \
    mv -f site.json content/ 2>/dev/null; \
    mv -f about.md content/pages/ 2>/dev/null; \
    mv -f default.conf.template nginx/ 2>/dev/null; \
    sed -i 's|repo: OWNER/REPO|repo: lsp123qwe/my-blog|' public/admin/config.yml 2>/dev/null; \
    rm -f README.md; \
    mv -n *.md content/posts/ 2>/dev/null; \
    node build.mjs

FROM nginx:1.27-alpine
ENV PORT=8080
COPY --from=builder /app/dist /usr/share/nginx/html
COPY --from=builder /app/nginx/default.conf.template /etc/nginx/templates/default.conf.template
EXPOSE 8080
