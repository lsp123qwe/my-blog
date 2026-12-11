FROM node:22-alpine
WORKDIR /app
COPY . .
RUN mkdir -p lib public/assets public/admin content/posts content/pages; \
    mv -f markdown.mjs templates.mjs lib/ 2>/dev/null; \
    mv -f style.css public/assets/ 2>/dev/null; \
    mv -f favicon.svg public/ 2>/dev/null; \
    mv -f index.html config.yml sveltia-cms.js public/admin/ 2>/dev/null; \
    mv -f site.json content/ 2>/dev/null; \
    mv -f about.md content/pages/ 2>/dev/null; \
    sed -i 's|OWNER/REPO|lsp123qwe/my-blog|' public/admin/config.yml; \
    rm -f README.md; mv -n *.md content/posts/ 2>/dev/null; node build.mjs
ENV PORT=8080
CMD ["node", "server.mjs"]
