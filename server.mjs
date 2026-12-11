import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { gzipSync, brotliCompressSync, constants as zconst } from 'node:zlib';
import path from 'node:path';

const DIST = path.join(process.cwd(), 'dist');
const PORT = Number(process.env.PORT) || 8080;

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.xsl': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.yml': 'text/yaml; charset=utf-8',
  '.yaml': 'text/yaml; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.pdf': 'application/pdf',
};

const COMPRESSIBLE = /^(text\/|application\/(json|xml|javascript)|image\/svg)/;
const IMAGE_EXT = ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.ico', '.woff2'];

// 压缩结果缓存（按文件 + mtime + 大小），有上限，避免内存无限增长
const cache = new Map();
const MAX_CACHE = 120;

function cacheSet(key, value) {
  if (cache.size >= MAX_CACHE) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, value);
}

function cacheControl(filePath, ext) {
  if (ext === '.html') return 'no-cache';
  if (filePath.indexOf('/assets/') > -1) return 'public, max-age=31536000, immutable';
  if (IMAGE_EXT.indexOf(ext) > -1) return 'public, max-age=2592000';
  if (ext === '.js' || ext === '.css') return 'public, max-age=604800';
  return 'public, max-age=3600';
}

function resolvePath(rawUrl) {
  let u = rawUrl || '/';
  const q = u.indexOf('?');
  if (q > -1) u = u.slice(0, q);
  const h = u.indexOf('#');
  if (h > -1) u = u.slice(0, h);
  try {
    u = decodeURIComponent(u);
  } catch (e) {
    return null;
  }
  if (u.indexOf('\u0000') > -1) return null;
  let rel = path.normalize(u).replace(/^[\\/]+/, '');
  const full = path.join(DIST, rel);
  if (full !== DIST && full.indexOf(DIST + path.sep) !== 0) return null;
  return full;
}

function finish(res, status, headers, body, head) {
  res.writeHead(status, headers);
  if (head || body === null || body === undefined) res.end();
  else res.end(body);
}

const server = createServer(async (req, res) => {
  try {
    const head = req.method === 'HEAD';
    if (req.method !== 'GET' && !head) {
      finish(res, 405, { Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' }, 'Method Not Allowed', head);
      return;
    }

    const full = resolvePath(req.url);
    if (!full) {
      finish(res, 400, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }, 'Bad Request', head);
      return;
    }

    let filePath = full;
    let info = null;
    try {
      info = await stat(filePath);
      if (info.isDirectory()) {
        filePath = path.join(filePath, 'index.html');
        info = await stat(filePath);
      }
    } catch (e) {
      info = null;
    }

    if (!info || !info.isFile()) {
      const nf = await readFile(path.join(DIST, '404.html')).catch(() => null);
      finish(
        res,
        404,
        {
          'Content-Type': nf ? TYPES['.html'] : 'text/plain; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        },
        nf || '404 Not Found',
        head
      );
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const type = TYPES[ext] || 'application/octet-stream';
    const etag = '"' + info.size.toString(16) + '-' + Math.floor(info.mtimeMs).toString(16) + '"';

    const headers = {
      'Content-Type': type,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      ETag: etag,
      'Cache-Control': cacheControl(filePath, ext),
    };

    if (req.headers['if-none-match'] === etag) {
      delete headers['Content-Type'];
      finish(res, 304, headers, null, head);
      return;
    }

    const body = await readFile(filePath);
    const accept = String(req.headers['accept-encoding'] || '');
    const compressible = body.length > 1024 && COMPRESSIBLE.test(type);

    if (compressible) {
      headers['Vary'] = 'Accept-Encoding';
      const wantBr = accept.indexOf('br') > -1;
      const wantGzip = accept.indexOf('gzip') > -1;
      const key = filePath + '|' + info.size + '|' + Math.floor(info.mtimeMs);
      let entry = cache.get(key);
      if (!entry) {
        entry = {};
        cacheSet(key, entry);
      }
      let payload = body;
      if (wantBr) {
        if (!entry.br) entry.br = brotliCompressSync(body, { params: { [zconst.BROTLI_PARAM_QUALITY]: 9 } });
        payload = entry.br;
        headers['Content-Encoding'] = 'br';
      } else if (wantGzip) {
        if (!entry.gz) entry.gz = gzipSync(body, { level: 9 });
        payload = entry.gz;
        headers['Content-Encoding'] = 'gzip';
      }
      headers['Content-Length'] = payload.length;
      finish(res, 200, headers, payload, head);
      return;
    }

    headers['Content-Length'] = body.length;
    finish(res, 200, headers, body, head);
  } catch (err) {
    console.error('请求处理失败：', req.url, err && err.message);
    if (!res.headersSent) {
      finish(res, 500, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }, '500 Server Error', false);
    } else {
      res.end();
    }
  }
});

server.on('clientError', (err, socket) => {
  if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
});

server.on('error', (err) => {
  console.error('服务器启动失败：', err && err.message);
});

server.listen(PORT, '0.0.0.0', () => {
  console.log('站点已启动，监听端口 ' + PORT);
});
