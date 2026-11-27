const express = require('express');
const crypto = require('crypto');
const path = require('path');
const { makePool, ensureSchema, withRetry, toBuffer, databaseUrl } = require('./db');
const { homePage, postPage, aboutPage, writePage } = require('./render');

const PORT = Number(process.env.PORT || 8080);
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const COOKIE = 'mist_editor';

const cookieToken = () => crypto.createHmac('sha256', ADMIN_PASSWORD || 'unset').update('mist-isle-v1').digest('hex');
function safeEqual(a, b) {
  const A = Buffer.from(String(a || ''));
  const B = Buffer.from(String(b || ''));
  if (A.length !== B.length) return false;
  return crypto.timingSafeEqual(A, B);
}
function readCookie(req, name) {
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i > -1 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return '';
}
function setCookie(res, req, value, maxAge) {
  const secure = req.secure || String(req.headers['x-forwarded-proto'] || '').includes('https');
  res.setHeader(
    'Set-Cookie',
    `${COOKIE}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`
  );
}

const LIMITS = { title: 200, cat: 40, tag: 60, intro: 300, body: 200000 };
const MIMES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const MAX_IMAGE = 4 * 1024 * 1024;

function cleanPost(input) {
  const out = {
    title: String(input.title || '').trim(),
    cat: String(input.cat || '').trim() || '日常',
    tag: String(input.tag || '').trim(),
    intro: String(input.intro || '').trim(),
    body: String(input.body || ''),
  };
  if (!out.title) throw Object.assign(new Error('标题不能空'), { status: 400 });
  for (const [k, max] of Object.entries(LIMITS)) {
    if (out[k].length > max) throw Object.assign(new Error(`${k} 太长了（最多 ${max} 字）`), { status: 400 });
  }
  return out;
}

function createApp(pool, { log = console.log } = {}) {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '12mb' }));

  // 只放行这两张样式表，避免把 server.js 之类暴露出去
  const css = (file) => (req, res) => res.type('css').setHeader('Cache-Control', 'public, max-age=600').sendFile(path.join(__dirname, file));
  app.get('/site.css', css('site.css'));
  app.get('/write.css', css('write.css'));

  const attempts = new Map();
  function tooMany(ip) {
    const rec = attempts.get(ip) || { n: 0, t: Date.now() };
    if (Date.now() - rec.t > 10 * 60 * 1000) {
      rec.n = 0;
      rec.t = Date.now();
    }
    return rec.n >= 8;
  }
  function bump(ip) {
    const rec = attempts.get(ip) || { n: 0, t: Date.now() };
    rec.n += 1;
    attempts.set(ip, rec);
  }

  const needAuth = (req, res, next) => {
    if (!ADMIN_PASSWORD) return res.status(503).json({ error: '还没设置写作密码，请先在 Orkestr 里添加环境变量 ADMIN_PASSWORD' });
    if (!safeEqual(readCookie(req, COOKIE), cookieToken())) return res.status(401).json({ error: '请先输入写作密码' });
    next();
  };

  const db = (fn) => withRetry(fn, 3);

  // ---------- 接口 ----------
  app.get('/api/me', (req, res) => {
    if (!ADMIN_PASSWORD) return res.status(503).json({ error: 'no-password' });
    if (!safeEqual(readCookie(req, COOKIE), cookieToken())) return res.status(401).json({ error: '未登录' });
    res.json({ ok: true });
  });

  app.post('/api/login', (req, res) => {
    if (!ADMIN_PASSWORD) return res.status(503).json({ error: '还没设置写作密码，请先在 Orkestr 里添加环境变量 ADMIN_PASSWORD' });
    const ip = req.ip || 'unknown';
    if (tooMany(ip)) return res.status(429).json({ error: '密码错太多次了，请过十分钟再试' });
    if (!safeEqual(String(req.body?.password || ''), ADMIN_PASSWORD)) {
      bump(ip);
      return res.status(401).json({ error: '密码不正确' });
    }
    attempts.delete(ip);
    setCookie(res, req, cookieToken(), 60 * 60 * 24 * 30);
    res.json({ ok: true });
  });

  app.post('/api/logout', (req, res) => {
    setCookie(res, req, '', 0);
    res.json({ ok: true });
  });

  app.get('/api/posts', needAuth, async (req, res, next) => {
    try {
      const { rows } = await db(() => pool.query('select id, cat, tag, title, intro, created_at from posts order by created_at desc, id desc'));
      res.json({ posts: rows });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/posts/:id(\\d+)', needAuth, async (req, res, next) => {
    try {
      const { rows } = await db(() => pool.query('select * from posts where id = $1', [req.params.id]));
      if (!rows[0]) return res.status(404).json({ error: '这篇文章不在了' });
      res.json({ post: rows[0] });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/posts', needAuth, async (req, res, next) => {
    try {
      const p = cleanPost(req.body || {});
      const { rows } = await db(() =>
        pool.query('insert into posts (cat, tag, title, intro, body) values ($1,$2,$3,$4,$5) returning id, created_at', [
          p.cat,
          p.tag,
          p.title,
          p.intro,
          p.body,
        ])
      );
      log(`[写作台] 新文章 #${rows[0].id} ${p.title}`);
      res.json({ ok: true, id: rows[0].id });
    } catch (err) {
      next(err);
    }
  });

  app.patch('/api/posts/:id(\\d+)', needAuth, async (req, res, next) => {
    try {
      const p = cleanPost(req.body || {});
      const { rowCount } = await db(() =>
        pool.query('update posts set cat=$1, tag=$2, title=$3, intro=$4, body=$5, updated_at=now() where id=$6', [
          p.cat,
          p.tag,
          p.title,
          p.intro,
          p.body,
          req.params.id,
        ])
      );
      if (!rowCount) return res.status(404).json({ error: '这篇文章不在了' });
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  app.delete('/api/posts/:id(\\d+)', needAuth, async (req, res, next) => {
    try {
      const { rowCount } = await db(() => pool.query('delete from posts where id=$1', [req.params.id]));
      if (!rowCount) return res.status(404).json({ error: '这篇文章不在了' });
      log(`[写作台] 删除文章 #${req.params.id}`);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/upload', needAuth, async (req, res, next) => {
    try {
      const mime = String(req.body?.mime || '');
      const data = String(req.body?.data || '');
      if (!MIMES.includes(mime)) return res.status(400).json({ error: '只支持 jpg / png / webp / gif' });
      if (!/^[A-Za-z0-9+/=]+$/.test(data)) return res.status(400).json({ error: '图片数据不正确' });
      const buf = Buffer.from(data, 'base64');
      if (!buf.length || buf.length > MAX_IMAGE) return res.status(400).json({ error: '图片太大（压缩后也要小于 4MB）' });
      const { rows } = await db(() => pool.query('insert into images (mime, data) values ($1,$2) returning id', [mime, buf]));
      res.json({ ok: true, url: `/img/${rows[0].id}` });
    } catch (err) {
      next(err);
    }
  });

  app.get('/img/:id(\\d+)', async (req, res, next) => {
    try {
      const { rows } = await db(() => pool.query('select mime, data from images where id=$1', [req.params.id]));
      if (!rows[0]) return res.status(404).end();
      res.setHeader('Content-Type', rows[0].mime);
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.end(toBuffer(rows[0].data));
    } catch (err) {
      next(err);
    }
  });

  app.get('/healthz', async (req, res) => {
    try {
      await db(() => pool.query('select 1'));
      res.json({ ok: true, db: databaseUrl() ? 'DATABASE_URL' : 'PG*' });
    } catch (err) {
      res.status(503).json({ ok: false, error: err.message });
    }
  });

  // ---------- 页面 ----------
  app.get('/', async (req, res, next) => {
    try {
      const { rows } = await db(() => pool.query('select * from posts order by created_at desc, id desc'));
      res.type('html').send(homePage(rows));
    } catch (err) {
      next(err);
    }
  });

  app.get('/about', (req, res) => res.type('html').send(aboutPage()));

  app.get('/p/:id(\\d+)', async (req, res, next) => {
    try {
      const { rows } = await db(() => pool.query('select * from posts order by created_at desc, id desc'));
      const index = rows.findIndex((p) => String(p.id) === String(req.params.id));
      if (index < 0) return res.status(404).type('html').send(notFound());
      res.type('html').send(postPage(rows[index], index, rows[index + 1], rows[index - 1]));
    } catch (err) {
      next(err);
    }
  });

  app.get('/write', (req, res) => res.type('html').send(writePage(Boolean(ADMIN_PASSWORD))));

  app.use((req, res) => res.status(404).type('html').send(notFound()));

  app.use((err, req, res, next) => {
    log('[错误]', req.method, req.url, err.code || err.message);
    if (req.path.startsWith('/api/')) {
      return res.status(err.status || 500).json({ error: err.status ? err.message : '服务器有点问题，稍后再试' });
    }
    res.status(503).type('html').send(busy());
  });

  return app;
}

function notFound() {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>没有这一页</title><link rel="stylesheet" href="/site.css"></head><body><div class="reader" style="margin-top:20vh"><span class="kicker">404</span><h1>这里没有东西</h1><p class="intro">可能是链接打错了，或者这篇文章已经删掉。</p><a class="next" href="/">回到首页 →</a></div></body></html>`;
}
function busy() {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="refresh" content="4"><title>正在唤醒</title><link rel="stylesheet" href="/site.css"></head><body><div class="reader" style="margin-top:20vh"><span class="kicker">请稍等</span><h1>正在唤醒小站</h1><p class="intro">免费服务器没人访问时会睡着，第一下打开要等几秒。这页会自己刷新。</p></div></body></html>`;
}

async function boot() {
  const pool = makePool();
  const schemaReady = ensureSchema(pool, console.log).catch((err) => {
    console.error('[数据库] 表结构创建失败：', err.message);
  });
  const app = createApp(pool);
  await schemaReady;
  app.listen(PORT, () => {
    console.log(`雾屿手记写作台已启动：端口 ${PORT}`);
    if (!ADMIN_PASSWORD) console.warn('[提醒] 未设置 ADMIN_PASSWORD，写作台暂不开放');
  });
}

if (require.main === module) boot();

module.exports = { createApp };
