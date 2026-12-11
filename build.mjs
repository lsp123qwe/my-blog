// 静态博客构建脚本 —— 零依赖
// 1. 读取 content/site.json 站点配置
// 2. 读取 content/posts/*.md 与 content/pages/*.md
// 3. 输出纯静态站点到 dist/

import { mkdir, readdir, readFile, writeFile, rm, cp, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { renderMarkdown, stripMarkdown } from './lib/markdown.mjs';
import { layout, homePage, postPage, aboutPage, notFoundPage, rssFeed, sitemap } from './lib/templates.mjs';

const ROOT = process.cwd();
const DIST = path.join(ROOT, 'dist');

function unquote(v) {
  const s = v.trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1).replace(/\\"/g, '"').replace(/\\n/g, '\n');
  }
  return s;
}

function parseFrontmatter(raw) {
  const text = String(raw).replace(/\r\n/g, '\n');
  const m = /^---\n([\s\S]*?)\n---\n?/.exec(text);
  if (!m) return { data: {}, body: text };

  const data = {};
  const lines = m[1].split('\n');
  let key = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*$/.test(line) || /^\s*#/.test(line)) continue;

    const kv = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line);
    if (kv) {
      key = kv[1];
      let val = kv[2];
      // 多行块标量
      if (/^[|>][-+]?$/.test(val.trim())) {
        const block = [];
        while (i + 1 < lines.length && (/^\s+\S/.test(lines[i + 1]) || /^\s*$/.test(lines[i + 1]))) {
          block.push(lines[++i].replace(/^\s+/, ''));
        }
        data[key] = block.join(val.trim().startsWith('>') ? ' ' : '\n').trim();
        continue;
      }
      data[key] = val.trim() === '' ? '' : unquote(val);
      continue;
    }

    // YAML 列表项
    const li = /^\s*-\s+(.*)$/.exec(line);
    if (li && key) {
      if (!Array.isArray(data[key])) data[key] = [];
      data[key].push(unquote(li[1]));
    }
  }

  return { data, body: text.slice(m[0].length) };
}

function toSlug(input, fallback) {
  const s = String(input || '').trim().toLowerCase();
  if (!s) return fallback;
  const cleaned = s
    .replace(/[\s_]+/g, '-')
    .replace(/[^\p{L}\p{N}-]+/gu, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || fallback;
}

function normTags(v) {
  if (!v) return [];
  if (Array.isArray(v)) return v.map((t) => String(t).trim()).filter(Boolean);
  return String(v)
    .split(/[,，]/)
    .map((t) => t.trim())
    .filter(Boolean);
}

async function readJson(p, fallback) {
  try {
    return JSON.parse(await readFile(p, 'utf8'));
  } catch {
    return fallback;
  }
}

async function readPosts() {
  const dir = path.join(ROOT, 'content/posts');
  if (!existsSync(dir)) return [];
  const files = (await readdir(dir)).filter((f) => f.endsWith('.md'));
  const posts = [];

  for (const file of files) {
    const raw = await readFile(path.join(dir, file), 'utf8');
    const { data, body } = parseFrontmatter(raw);
    if (String(data.draft).toLowerCase() === 'true') continue;

    const fileSlug = file.replace(/\.md$/, '');
    posts.push({
      slug: toSlug(data.slug || data.url, fileSlug),
      title: data.title || fileSlug,
      date: data.date || data.published || new Date().toISOString(),
      description: data.description || data.summary || '',
      cover: data.cover || data.image || '',
      tags: normTags(data.tags),
      body,
    });
  }

  posts.sort((a, b) => new Date(b.date) - new Date(a.date));
  return posts;
}

async function readAbout() {
  const p = path.join(ROOT, 'content/pages/about.md');
  if (!existsSync(p)) return null;
  const { data, body } = parseFrontmatter(await readFile(p, 'utf8'));
  const text = body.trim();
  if (!text) return null;
  return { title: data.title || '关于', body: text };
}

async function main() {
  const t0 = Date.now();

  await rm(DIST, { recursive: true, force: true });
  await mkdir(DIST, { recursive: true });

  const siteCfg = await readJson(path.join(ROOT, 'content/site.json'), {});
  const about = await readAbout();

  const site = {
    title: siteCfg.title || '我的博客',
    subtitle: siteCfg.subtitle || '',
    description: siteCfg.description || '',
    author: siteCfg.author || '',
    footer: siteCfg.footer || '',
    url: siteCfg.url || process.env.SITE_URL || '',
    aboutEnabled: Boolean(about),
  };

  const posts = await readPosts();

  // 首页
  await writeFile(
    path.join(DIST, 'index.html'),
    layout({
      site,
      title: '',
      description: site.subtitle,
      body: homePage({ site, posts }),
      active: 'home',
    })
  );

  // 文章页
  for (const post of posts) {
    const dir = path.join(DIST, 'p', post.slug);
    await mkdir(dir, { recursive: true });
    await writeFile(
      path.join(dir, 'index.html'),
      layout({
        site,
        title: post.title,
        description: post.description || stripMarkdown(post.body, 140),
        body: postPage({ site, post, html: renderMarkdown(post.body) }),
        root: '/',
        pageClass: 'is-post',
      })
    );
  }

  // 关于页
  if (about) {
    const dir = path.join(DIST, 'about');
    await mkdir(dir, { recursive: true });
    await writeFile(
      path.join(dir, 'index.html'),
      layout({
        site,
        title: about.title,
        description: site.subtitle,
        body: aboutPage({ page: about, html: renderMarkdown(about.body) }),
        active: 'about',
      })
    );
  }

  // 404 与订阅
  await writeFile(
    path.join(DIST, '404.html'),
    layout({ site, title: '页面不存在', body: notFoundPage({ site }) })
  );
  await writeFile(path.join(DIST, 'rss.xml'), rssFeed({ site, posts }));
  await writeFile(path.join(DIST, 'sitemap.xml'), sitemap({ site, posts }));

  // 静态资源
  const publicDir = path.join(ROOT, 'public');
  if (existsSync(publicDir)) {
    await cp(publicDir, DIST, { recursive: true });
  }

  const ms = Date.now() - t0;
  console.log(`✓ 构建完成：${posts.length} 篇文章，用时 ${ms}ms`);
  if (!site.url) {
    console.log('· 提示：content/site.json 里的 url 为空，RSS 与 sitemap 的链接可能不完整');
  }
}

main().catch((err) => {
  console.error('构建失败：', err);
  process.exit(1);
});
