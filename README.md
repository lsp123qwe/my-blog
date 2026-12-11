# 我的博客

一个零依赖的静态博客，自带网页写作后台。部署在 orkestr 上，发文不用碰 GitHub。

## 特点

- **纯静态**：构建产物就是 HTML，运行时用 nginx 托管，内存占用极小
- **零依赖**：不需要 `npm install`，构建只要一两秒，不会因为装包失败而挂掉
- **网页后台**：访问 `/admin/` 就能写文章、传图片、点发布
- **自动上线**：发布后自动提交到本仓库，orkestr 收到推送自动重新构建部署
- **界面自适应**：手机、平板、电脑都能正常显示，支持深色模式
- **自带 RSS**：`/rss.xml` 可直接被订阅

## 目录结构

```
├── build.mjs              # 构建脚本
├── lib/
│   ├── markdown.mjs       # Markdown 渲染
│   └── templates.mjs      # 页面模板
├── content/
│   ├── site.json          # 站点名称、副标题等
│   ├── posts/             # 文章（一篇一个 .md 文件）
│   └── pages/about.md     # 关于页
├── public/                # 原样复制的静态资源
│   ├── admin/             # 写作后台（/admin/）
│   ├── assets/style.css   # 样式
│   └── images/            # 上传的图片
├── nginx/                 # nginx 配置
└── Dockerfile
```

## 写文章

浏览器打开 `https://你的网址/admin/`，用 GitHub 访问令牌登录后即可写作。

## 本地预览（可选）

```bash
node build.mjs     # 构建到 dist/
node server.mjs    # 打开 http://localhost:4173
```

改完 `content/` 里的东西重新跑一次 `node build.mjs` 就能看到变化。

## 改样子

样式都在 `public/assets/style.css`，颜色集中在文件开头的几个变量里：

```css
:root {
  --bg: #fdfcf9;        /* 背景 */
  --fg: #1b1a18;        /* 正文颜色 */
  --accent: #2c6b58;    /* 强调色 */
}
```

改 `--accent` 就能换掉整站的主色调。
