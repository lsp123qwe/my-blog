// 本地预览服务器（可选，仅用于在自己电脑上看效果）
// 用法：node build.mjs && node server.mjs
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';

const DIST = path.join(process.cwd(), 'dist');
const PORT = process.env.PORT || 4173;

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

async function resolveFile(urlPath) {
  let p = path.join(DIST, decodeURIComponent(urlPath.split('?')[0]));
  if (!p.startsWith(DIST)) return null;
  try {
    const s = await stat(p);
    if (s.isDirectory()) p = path.join(p, 'index.html');
    const buf = await readFile(p);
    return { buf, file: p };
  } catch {
    return null;
  }
}

createServer(async (req, res) => {
  const hit = await resolveFile(req.url || '/');
  if (!hit) {
    const notFound = await readFile(path.join(DIST, '404.html')).catch(() => null);
    res.writeHead(404, { 'Content-Type': TYPES['.html'] });
    res.end(notFound || '404');
    return;
  }
  const type = TYPES[path.extname(hit.file)] || 'application/octet-stream';
  res.writeHead(200, { 'Content-Type': type });
  res.end(hit.buf);
}).listen(PORT, () => {
  console.log(`本地预览：http://localhost:${PORT}`);
});
