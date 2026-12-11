import { escapeHtml, stripMarkdown } from './markdown.mjs';

const fmtDate = (d) => {
  const date = new Date(d);
  if (Number.isNaN(date.getTime())) return '';
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

const longDate = (d) => {
  const date = new Date(d);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getFullYear()} 年 ${date.getMonth() + 1} 月 ${date.getDate()} 日`;
};

export function layout({ site, title, description, body, active = '', root = '/', pageClass = '' }) {
  const fullTitle = title ? `${title} · ${site.title}` : site.title;
  const desc = description || site.subtitle || site.description || '';
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${escapeHtml(fullTitle)}</title>
<meta name="description" content="${escapeHtml(desc)}">
<meta property="og:title" content="${escapeHtml(fullTitle)}">
<meta property="og:description" content="${escapeHtml(desc)}">
<meta property="og:type" content="website">
<meta name="color-scheme" content="light dark">
<link rel="icon" href="${root}favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="${root}assets/style.css">
<link rel="alternate" type="application/rss+xml" title="${escapeHtml(site.title)}" href="${root}rss.xml">
<script>
  (function () {
    try {
      var t = localStorage.getItem('theme');
      if (t) document.documentElement.setAttribute('data-theme', t);
    } catch (e) {}
  })();
</script>
</head>
<body class="${pageClass}">
<header class="site-header">
  <div class="wrap header-inner">
    <a class="brand" href="${root}">${escapeHtml(site.title)}</a>
    <nav class="nav">
      <a href="${root}"${active === 'home' ? ' class="is-active"' : ''}>文章</a>
      ${site.aboutEnabled ? `<a href="${root}about/"${active === 'about' ? ' class="is-active"' : ''}>关于</a>` : ''}
      <button class="theme-toggle" type="button" aria-label="切换主题" title="切换深色/浅色">
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path class="sun" d="M12 4v2m0 12v2M4 12H2m20 0h-2M5.6 5.6 4.2 4.2m15.6 15.6-1.4-1.4M18.4 5.6l1.4-1.4M4.2 19.8l1.4-1.4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><circle class="sun" cx="12" cy="12" r="3.6" stroke="currentColor" stroke-width="1.7" fill="none"/><path class="moon" d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5Z" stroke="currentColor" stroke-width="1.7" fill="none" stroke-linejoin="round"/></svg>
      </button>
    </nav>
  </div>
</header>
<main class="wrap">
${body}
</main>
<footer class="site-footer">
  <div class="wrap">
    <p>${site.footer ? escapeHtml(site.footer) : `${escapeHtml(site.author || site.title)} · 写于日常`}</p>
  </div>
</footer>
<script>
  document.querySelector('.theme-toggle')?.addEventListener('click', function () {
    var root = document.documentElement;
    var cur = root.getAttribute('data-theme');
    var next = cur === 'dark' ? 'light' : cur === 'light' ? 'dark' : (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'light' : 'dark');
    root.setAttribute('data-theme', next);
    try { localStorage.setItem('theme', next); } catch (e) {}
  });
</script>
</body>
</html>`;
}

export function homePage({ site, posts }) {
  const intro = site.subtitle
    ? `<p class="intro">${escapeHtml(site.subtitle)}</p>`
    : '';

  const list = posts.length
    ? posts
        .map((p) => {
          const excerpt = p.description || stripMarkdown(p.body, 110);
          const tags = (p.tags || [])
            .map((t) => `<span class="tag">${escapeHtml(t)}</span>`)
            .join('');
          return `<article class="post-item">
  <a href="/p/${p.slug}/">
    <time datetime="${fmtDate(p.date)}">${fmtDate(p.date)}</time>
    <h2>${escapeHtml(p.title)}</h2>
    ${excerpt ? `<p class="excerpt">${escapeHtml(excerpt)}</p>` : ''}
    ${tags ? `<div class="tags">${tags}</div>` : ''}
  </a>
</article>`;
        })
        .join('\n')
    : `<p class="empty">这里还没有文章。登录后台写第一篇吧。</p>`;

  return `  <section class="hero">
    <h1>${escapeHtml(site.title)}</h1>
    ${intro}
  </section>
  <section class="post-list">
${list}
  </section>`;
}

export function postPage({ site, post, html }) {
  const tags = (post.tags || [])
    .map((t) => `<span class="tag">${escapeHtml(t)}</span>`)
    .join('');
  const cover = post.cover
    ? `<img class="cover" src="${escapeHtml(post.cover)}" alt="">`
    : '';

  return `  <article class="post">
    <header class="post-head">
      <time datetime="${fmtDate(post.date)}">${longDate(post.date)}</time>
      <h1>${escapeHtml(post.title)}</h1>
      ${tags ? `<div class="tags">${tags}</div>` : ''}
    </header>
    ${cover}
    <div class="post-body">
${html}
    </div>
    <footer class="post-foot">
      <a class="back" href="/">← 返回文章列表</a>
    </footer>
  </article>`;
}

export function aboutPage({ page, html }) {
  return `  <article class="post">
    <header class="post-head">
      <h1>${escapeHtml(page.title)}</h1>
    </header>
    <div class="post-body">
${html}
    </div>
    <footer class="post-foot">
      <a class="back" href="/">← 返回文章列表</a>
    </footer>
  </article>`;
}

export function notFoundPage({ site }) {
  return `  <section class="hero">
    <h1>页面不存在</h1>
    <p class="intro">这个地址没有内容，可能写错了。</p>
    <p style="margin-top:2rem"><a class="back" href="/">← 回首页</a></p>
  </section>`;
}

export function rssFeed({ site, posts }) {
  const base = (site.url || '').replace(/\/$/, '');
  const items = posts
    .slice(0, 30)
    .map(
      (p) => `    <item>
      <title>${escapeHtml(p.title)}</title>
      <link>${base}/p/${p.slug}/</link>
      <guid>${base}/p/${p.slug}/</guid>
      <pubDate>${new Date(p.date).toUTCString()}</pubDate>
      <description>${escapeHtml(p.description || stripMarkdown(p.body, 200))}</description>
    </item>`
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>${escapeHtml(site.title)}</title>
    <link>${base}/</link>
    <description>${escapeHtml(site.description || site.subtitle || '')}</description>
    <language>zh-CN</language>
${items}
  </channel>
</rss>`;
}

export function sitemap({ site, posts }) {
  const base = (site.url || '').replace(/\/$/, '');
  const urls = [`${base}/`, ...posts.map((p) => `${base}/p/${p.slug}/`)];
  if (site.aboutEnabled) urls.push(`${base}/about/`);
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `  <url><loc>${u}</loc></url>`).join('\n')}
</urlset>`;
}
