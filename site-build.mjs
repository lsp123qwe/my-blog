// ============================================================
//  静态博客构建脚本（单文件 · 零依赖）
//  用法：node build.mjs
//  输入：content/posts/*.md、content/pages/about.md、content/site.json、
//        public/images、sveltia-cms.js
//  输出：dist/ 完整静态站点 + server.mjs 运行时服务器
// ============================================================

import { mkdir, readdir, readFile, writeFile, rm, cp, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import path from 'node:path';

const ROOT = process.cwd();
const DIST = path.join(ROOT, 'dist');
const REPO_SLUG = process.env.BLOG_REPO || 'lsp123qwe/my-blog';

/* ------------------------------------------------------------
   环境归位
   ------------------------------------------------------------
   手机用网页上传有两个后遗症，这套逻辑专门兜住它们：
     1. 同名文件传不上去，浏览器会存成 “xxx (1).mjs”“xxx.txt”，
        于是构建跑的还是旧文件；
     2. 手机上选不了文件夹，content/、public/ 里的东西全散在根目录。
   原则：只把文件搬到家，已有的文件一律不覆盖——
   后台里改过的标题、写过的文章，绝不能被仓库根目录的旧文件顶掉。
   ------------------------------------------------------------ */

const IMG_RE = /\.(jpe?g|png|gif|webp|avif|svg)$/i;

async function has(p) {
  try {
    await stat(p);
    return true;
  } catch {
    return false;
  }
}

/** 目标不存在时才搬；返回是否真的搬了 */
async function adopt(from, to) {
  try {
    if (!(await has(from))) return false;
    await mkdir(path.dirname(to), { recursive: true });
    if (await has(to)) return false;
    await cp(from, to);
    await rm(from, { force: true });
    return true;
  } catch {
    return false;
  }
}

async function prepareRepo() {
  const moved = [];

  if (await adopt(path.join(ROOT, 'site.json'), path.join(ROOT, 'content/site.json'))) {
    moved.push('content/site.json');
  }
  if (await adopt(path.join(ROOT, 'about.md'), path.join(ROOT, 'content/pages/about.md'))) {
    moved.push('content/pages/about.md');
  }
  if (await adopt(path.join(ROOT, 'favicon.svg'), path.join(ROOT, 'public/favicon.svg'))) {
    moved.push('public/favicon.svg');
  }

  const entries = await readdir(ROOT, { withFileTypes: true }).catch(() => []);
  let posts = 0;
  let images = 0;

  for (const e of entries) {
    if (!e.isFile()) continue;
    const name = e.name;
    const full = path.join(ROOT, name);

    if (/\.(md|markdown)$/i.test(name)) {
      if (/^readme\./i.test(name)) continue;
      if (await adopt(full, path.join(ROOT, 'content/posts', name))) posts++;
      continue;
    }

    if (IMG_RE.test(name) && name !== 'favicon.svg') {
      if (await adopt(full, path.join(ROOT, 'public/images', name))) images++;
    }
  }

  if (posts) moved.push(`${posts} 篇文章`);
  if (images) moved.push(`${images} 张图片`);
  if (moved.length) console.log(`· 已归位：${moved.join('、')}`);

  // 手机上传留下的重复文件，只提示，不删（怕误伤）
  const junk = entries
    .filter((e) => e.isFile() && /\(\d+\)|\.txt$/i.test(e.name) && !/^Dockerfile\b/.test(e.name))
    .map((e) => e.name);
  if (junk.length) {
    console.log(`· 仓库里有多余文件（不影响构建，可删）：${junk.slice(0, 6).join('、')}`);
  }
}
// ============================================================
//  Markdown 渲染器（零依赖）
//  块级：标题 / 段落 / 列表（可嵌套）/ 引用 / 代码块 / 表格 / 分隔线
//  行内：粗体 / 斜体 / 删除线 / 行内代码 / 链接 / 图片
//  增强：标题锚点、代码高亮、表格对齐、任务列表
// ============================================================

const escapeHtml = (s) =>
  String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/** 生成锚点 id：保留中英文与数字 */
function slugifyHeading(text) {
  return String(text)
    .replace(/<[^>]+>/g, '')
    .replace(/[`*_~()[\]{}]/g, '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^\p{L}\p{N}-]+/gu, '')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '');
}

/* ------------------------------------------------------------
   代码高亮（构建时完成，前端零成本）
   ------------------------------------------------------------ */
const HL_KEYWORDS = {
  js: 'const let var function return if else for while do break continue new class extends super this typeof instanceof in of try catch finally throw async await import export from default null undefined true false delete void yield static get set',
  ts: 'const let var function return if else for while do break continue new class extends super this typeof instanceof in of try catch finally throw async await import export from default null undefined true false delete void yield static get set interface type enum implements readonly public private protected as satisfies',
  py: 'def class return if elif else for while break continue import from as with try except finally raise pass lambda None True False and or not in is global nonlocal yield assert del',
  bash: 'if then else elif fi for in do done while case esac function return exit export local echo cd set unset source alias',
  go: 'func package import return if else for range switch case default type struct interface map chan go defer select break continue const var nil true false',
  rust: 'fn let mut const struct enum impl trait match if else for while loop return use pub mod crate self super where as dyn move ref static async await unsafe Some None Ok Err true false',
  java: 'public private protected class interface extends implements static final void int long double float boolean char String new return if else for while switch case break continue try catch finally throw throws import package null true false this super',
  c: 'int char float double void long short unsigned signed struct union enum typedef static const return if else for while do switch case break continue sizeof include define NULL',
  json: 'true false null',
  yaml: 'true false null yes no',
  css: '',
  html: '',
  md: '',
};

const HL_LANG = {
  js: 'js', javascript: 'js', mjs: 'js', cjs: 'js', jsx: 'js',
  ts: 'ts', typescript: 'ts', tsx: 'ts',
  py: 'py', python: 'py',
  bash: 'bash', sh: 'bash', shell: 'bash', zsh: 'bash', console: 'bash',
  go: 'go', rust: 'rust', java: 'java',
  c: 'c', cpp: 'c', h: 'c',
  json: 'json', jsonc: 'json', yml: 'yaml', yaml: 'yaml',
  css: 'css', scss: 'css', less: 'css', postcss: 'css',
  html: 'html', xml: 'html', svg: 'html', vue: 'html',
  md: 'md', markdown: 'md',
  sql: 'sql', ini: 'ini', toml: 'ini', diff: 'diff', nginx: 'ini',
  dockerfile: 'ini', docker: 'ini',
};

const LANG_LABEL = {
  js: 'JavaScript', ts: 'TypeScript', py: 'Python', bash: 'Bash', go: 'Go', rust: 'Rust',
  java: 'Java', c: 'C', json: 'JSON', yaml: 'YAML', css: 'CSS', html: 'HTML', md: 'Markdown',
  sql: 'SQL', ini: '配置', diff: 'Diff',
};

const QUOTE_CHARS = ['"', "'", '`'];

function highlightCode(src, lang) {
  const family = HL_LANG[String(lang || '').toLowerCase()] || '';
  if (!family || family === 'md') return escapeHtml(src);
  if (family === 'diff') {
    return src
      .split('\n')
      .map((line) => {
        const cls = line.startsWith('+') ? 't-ins' : line.startsWith('-') ? 't-del' : 't-plain';
        return `<span class="${cls}">${escapeHtml(line)}</span>`;
      })
      .join('\n');
  }

  const kw = new Set((HL_KEYWORDS[family] || '').split(' ').filter(Boolean));
  const lineComment = family === 'json' ? '' : family === 'html' || family === 'css' ? '' : '#';
  const slashComment = ['js', 'ts', 'go', 'rust', 'java', 'c', 'css'].includes(family);
  const blockComment = ['js', 'ts', 'go', 'rust', 'java', 'c', 'css'].includes(family);
  const hashComment = ['py', 'bash', 'yaml', 'ini'].includes(family);

  const isWord = (ch) => /[A-Za-z0-9_$]/.test(ch);
  const isDigit = (ch) => ch >= '0' && ch <= '9';
  const out = [];
  let plain = '';
  let i = 0;
  const n = src.length;

  const flush = () => {
    if (plain) {
      out.push(escapeHtml(plain));
      plain = '';
    }
  };
  const emit = (cls, text) => {
    flush();
    out.push(`<span class="${cls}">${escapeHtml(text)}</span>`);
  };

  while (i < n) {
    const ch = src[i];
    const next = src[i + 1] || '';

    // HTML：标签与属性单独处理
    if (family === 'html' && ch === '<') {
      if (src.startsWith('<!--', i)) {
        const end = src.indexOf('-->', i + 4);
        const stop = end === -1 ? n : end + 3;
        emit('t-c', src.slice(i, stop));
        i = stop;
        continue;
      }
      const m = /^<\/?([a-zA-Z][\w:-]*)/.exec(src.slice(i, i + 60));
      if (m) {
        emit('t-p', m[0].slice(0, m[0].length - m[1].length));
        emit('t-k', m[1]);
        i += m[0].length;
        continue;
      }
    }

    // 注释
    if (slashComment && ch === '/' && next === '/') {
      let stop = src.indexOf('\n', i);
      if (stop === -1) stop = n;
      emit('t-c', src.slice(i, stop));
      i = stop;
      continue;
    }
    if (blockComment && ch === '/' && next === '*') {
      let stop = src.indexOf('*/', i + 2);
      stop = stop === -1 ? n : stop + 2;
      emit('t-c', src.slice(i, stop));
      i = stop;
      continue;
    }
    if (hashComment && ch === '#' && (family === 'yaml' || family === 'ini')) {
      let stop = src.indexOf('\n', i);
      if (stop === -1) stop = n;
      emit('t-c', src.slice(i, stop));
      i = stop;
      continue;
    }
    if (hashComment && ch === '#' && !isWord(src[i - 1] || '')) {
      let stop = src.indexOf('\n', i);
      if (stop === -1) stop = n;
      emit('t-c', src.slice(i, stop));
      i = stop;
      continue;
    }

    // 字符串
    if (QUOTE_CHARS.includes(ch)) {
      let j = i + 1;
      while (j < n) {
        if (src[j] === '\\') {
          j += 2;
          continue;
        }
        if (src[j] === ch) {
          j++;
          break;
        }
        if (ch !== '`' && src[j] === '\n') break;
        j++;
      }
      emit('t-s', src.slice(i, j));
      i = j;
      continue;
    }

    // 数字（CSS 里连单位一起染，16px 比 16 更好认）
    if (isDigit(ch) && !isWord(src[i - 1] || '')) {
      let j = i;
      const numRe = family === 'css' ? /[0-9a-zA-Z%.]/ : /[0-9a-fA-FxX._]/;
      while (j < n && numRe.test(src[j])) j++;
      emit('t-n', src.slice(i, j));
      i = j;
      continue;
    }

    // 单词
    if (isWord(ch)) {
      let j = i;
      while (j < n && isWord(src[j])) j++;
      const word = src.slice(i, j);
      if (kw.has(word)) {
        emit('t-k', word);
      } else if (/^\s*\(/.test(src.slice(j, j + 2))) {
        emit('t-f', word);
      } else if (family === 'css' && /^\s*:/.test(src.slice(j, j + 2))) {
        emit('t-a', word);
      } else {
        plain += word;
      }
      i = j;
      continue;
    }

    plain += ch;
    i++;
  }
  flush();
  return out.join('');
}

/* ------------------------------------------------------------
   行内语法
   ------------------------------------------------------------ */
const CJK_RE = /[\u2E80-\u9FFF\uF900-\uFAFF\u3040-\u30FF\uFF00-\uFFEF]/;

function inline(text) {
  let out = escapeHtml(text);

  // 行内代码先抽出，避免内部被后续规则影响
  const codes = [];
  out = out.replace(/`([^`\n]+)`/g, (_, code) => {
    codes.push(code);
    return `\u0001${codes.length - 1}\u0001`;
  });

  // 图片
  out = out.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+&quot;([^"]*)&quot;)?\)/g, (_, alt, src, title) => {
    const t = title ? ` title="${title}"` : '';
    return `<img src="${src}" alt="${alt}"${t} loading="lazy" decoding="async" data-zoom>`;
  });

  // 链接（站内相对链接不加 target）
  out = out.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+&quot;([^"]*)&quot;)?\)/g, (_, txt, href, title) => {
    const t = title ? ` title="${title}"` : '';
    const external = /^https?:/i.test(href);
    const attrs = external ? ' target="_blank" rel="noopener noreferrer"' : '';
    return `<a href="${href}"${t}${attrs}>${txt}</a>`;
  });

  // 粗体 / 斜体 / 删除线
  out = out
    .replace(/\*\*\*([^*]+)\*\*\*/g, '<strong><em>$1</em></strong>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*\w])\*([^*\n]+)\*/g, '$1<em>$2</em>')
    .replace(/~~([^~]+)~~/g, '<del>$1</del>');

  // 硬换行
  out = out.replace(/\u0002/g, '<br>');

  // 还原行内代码
  out = out.replace(/\u0001(\d+)\u0001/g, (_, i) => `<code>${codes[Number(i)]}</code>`);

  return out;
}

function splitRow(line) {
  return line
    .replace(/^\s*\|/, '')
    .replace(/\|\s*$/, '')
    .split('|')
    .map((c) => c.trim());
}

function alignOf(cell) {
  const left = cell.startsWith(':');
  const right = cell.endsWith(':');
  if (left && right) return 'center';
  if (right) return 'right';
  if (left) return 'left';
  return '';
}

const TABLE_SEP = /^\s*\|?[\s:]*-[\s|:-]*\|?\s*$/;

function isTableStart(lines, i) {
  if (!/^\s*\|/.test(lines[i] || '')) return false;
  const sep = lines[i + 1];
  if (!sep) return false;
  if (!/^\s*\|?[\s:|-]+$/.test(sep)) return false;
  return /-/.test(sep) && sep.includes('|') === lines[i].includes('|');
}

/* ------------------------------------------------------------
   列表（支持嵌套与任务列表）
   ------------------------------------------------------------ */
const LIST_ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;

function parseList(lines, start) {
  const root = { children: [], indent: -1, ordered: false };
  const stack = [root];
  let i = start;
  let lastText = null;

  while (i < lines.length) {
    const line = lines[i];

    if (/^\s*$/.test(line)) {
      // 空行：如果下一个非空行仍是列表项或缩进续行，则继续
      let j = i + 1;
      while (j < lines.length && /^\s*$/.test(lines[j])) j++;
      if (j >= lines.length) break;
      const nxt = lines[j];
      if (LIST_ITEM.test(nxt) || /^\s{2,}\S/.test(nxt)) {
        i = j;
        continue;
      }
      break;
    }

    const m = LIST_ITEM.exec(line);
    if (!m) {
      // 缩进续行并入上一项
      if (/^\s+\S/.test(line) && lastText) {
        lastText.text += ' ' + line.trim();
        i++;
        continue;
      }
      break;
    }

    const indent = m[1].replace(/\t/g, '    ').length;
    const ordered = /\d/.test(m[2]);
    const node = { indent, ordered, text: m[3].trim(), children: [] };

    while (stack.length > 1 && indent <= stack[stack.length - 1].indent) stack.pop();
    const parent = stack[stack.length - 1];
    parent.children.push(node);
    stack.push(node);
    lastText = node;
    i++;
  }

  return { root, next: i };
}

function renderListChildren(nodes, depth) {
  let out = '';
  let k = 0;
  while (k < nodes.length) {
    const ordered = nodes[k].ordered;
    const group = [];
    while (k < nodes.length && nodes[k].ordered === ordered) group.push(nodes[k++]);
    const tag = ordered ? 'ol' : 'ul';
    const items = group.map((node) => {
      let text = node.text;
      let cls = '';
      const task = /^\[([ xX])\]\s+([\s\S]*)$/.exec(text);
      if (task) {
        const done = task[1].toLowerCase() === 'x';
        text = task[2];
        cls = done ? ' class="task is-done"' : ' class="task"';
        text = `<span class="task-box" aria-hidden="true"></span>${inline(text)}`;
      } else {
        text = inline(text);
      }
      const sub = node.children.length ? renderListChildren(node.children, depth + 1) : '';
      return `<li${cls}>${text}${sub}</li>`;
    });
    out += `<${tag}>${items.join('')}</${tag}>`;
  }
  return out;
}

/* ------------------------------------------------------------
   主渲染
   ------------------------------------------------------------ */
function renderMarkdown(src) {
  const lines = String(src || '').replace(/\r\n/g, '\n').split('\n');
  const html = [];
  const headingCount = new Map();

  /* ---- 抽出围栏代码块 ---- */
  const codeBlocks = [];
  const stripped = [];
  let inFence = false;
  let fenceLang = '';
  let buf = [];

  const pushCode = (lang, body) => {
    const key = String(lang || '').toLowerCase();
    const family = HL_LANG[key];
    const label = family ? LANG_LABEL[family] || lang : lang ? lang : '纯文本';
    const cls = key ? ` class="language-${escapeHtml(key)}"` : '';
    codeBlocks.push(
      `<div class="code-block">` +
        `<div class="code-head"><span class="code-lang">${escapeHtml(label)}</span>` +
        `<button class="copy-btn" type="button" aria-label="复制代码">复制</button></div>` +
        `<pre><code${cls}>${highlightCode(body, key)}</code></pre>` +
        `</div>`
    );
  };

  for (const line of lines) {
    const m = line.match(/^\s*```+\s*([\w+#.-]*)\s*$/);
    if (m) {
      if (!inFence) {
        inFence = true;
        fenceLang = m[1] || '';
        buf = [];
      } else {
        inFence = false;
        pushCode(fenceLang, buf.join('\n'));
        stripped.push(`\u0000${codeBlocks.length - 1}\u0000`);
      }
      continue;
    }
    if (inFence) buf.push(line);
    else stripped.push(line);
  }
  if (inFence) {
    pushCode(fenceLang, buf.join('\n'));
    stripped.push(`\u0000${codeBlocks.length - 1}\u0000`);
  }

  let i = 0;
  const isBlank = (l) => /^\s*$/.test(l);

  while (i < stripped.length) {
    const line = stripped[i];

    // 代码块占位
    const ph = /^\u0000(\d+)\u0000$/.exec(line);
    if (ph) {
      html.push(codeBlocks[Number(ph[1])]);
      i++;
      continue;
    }

    if (isBlank(line)) {
      i++;
      continue;
    }

    // 分隔线
    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      html.push('<hr>');
      i++;
      continue;
    }

    // 标题（带锚点）
    const h = /^\s*(#{1,6})\s+(.*)$/.exec(line);
    if (h) {
      const level = h[1].length;
      const raw = h[2].trim().replace(/\s+#+\s*$/, '');
      let id = slugifyHeading(raw);
      if (!id) id = `h-${html.length}`;
      const n = (headingCount.get(id) || 0) + 1;
      headingCount.set(id, n);
      if (n > 1) id = `${id}-${n}`;
      html.push(`<h${level} id="${id}">${inline(raw)}</h${level}>`);
      i++;
      continue;
    }

    // 表格
    if (isTableStart(stripped, i)) {
      const head = splitRow(stripped[i]);
      const aligns = splitRow(stripped[i + 1]).map(alignOf);
      i += 2;
      const rows = [];
      while (i < stripped.length && /^\s*\|/.test(stripped[i])) {
        rows.push(splitRow(stripped[i]));
        i++;
      }
      const cell = (tag, text, idx) => {
        const a = aligns[idx] ? ` class="al-${aligns[idx]}"` : '';
        return `<${tag}${a}>${inline(text)}</${tag}>`;
      };
      html.push(
        '<div class="table-wrap"><table><thead><tr>' +
          head.map((c, idx) => cell('th', c, idx)).join('') +
          '</tr></thead><tbody>' +
          rows
            .map((r) => '<tr>' + head.map((_, idx) => cell('td', r[idx] || '', idx)).join('') + '</tr>')
            .join('') +
          '</tbody></table></div>'
      );
      continue;
    }

    // 引用
    if (/^\s*>/.test(line)) {
      const quote = [];
      while (i < stripped.length && /^\s*>/.test(stripped[i])) {
        quote.push(stripped[i].replace(/^\s*>\s?/, ''));
        i++;
      }
      html.push(`<blockquote>${renderMarkdown(quote.join('  \n'))}</blockquote>`);
      continue;
    }

    // 列表（有序 / 无序 / 嵌套 / 任务）
    if (LIST_ITEM.test(line)) {
      const { root, next } = parseList(stripped, i);
      html.push(renderListChildren(root.children, 0));
      i = next;
      continue;
    }

    // 段落
    const para = [];
    while (
      i < stripped.length &&
      !isBlank(stripped[i]) &&
      !/^\s*(#{1,6})\s+/.test(stripped[i]) &&
      !/^\s*>/.test(stripped[i]) &&
      !LIST_ITEM.test(stripped[i]) &&
      !/^\u0000\d+\u0000$/.test(stripped[i]) &&
      !/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(stripped[i]) &&
      !isTableStart(stripped, i)
    ) {
      para.push(stripped[i]);
      i++;
    }
    if (!para.length) {
      // 兜底，避免死循环
      html.push(`<p>${inline(stripped[i].trim())}</p>`);
      i++;
      continue;
    }

    // 软换行：中文之间不加空格，其余补一个空格；行尾两个空格视为硬换行
    let joined = '';
    para.forEach((raw, idx) => {
      const hard = / {2,}$/.test(raw);
      const text = raw.trim();
      if (idx > 0) {
        const prev = joined.replace(/\u0002$/, '').slice(-1);
        const nextCh = text.slice(0, 1);
        const needSpace = !(CJK_RE.test(prev) && CJK_RE.test(nextCh));
        joined += needSpace ? ' ' : '';
      }
      joined += text;
      if (hard) joined = joined.replace(/ $/, '') + '\u0002';
    });
    html.push(`<p>${inline(joined)}</p>`);
  }

  return html.join('\n');
}

/** 从渲染后的 HTML 中提取目录（h2 / h3） */
function extractToc(html) {
  const out = [];
  const re = /<h([23])\s+id="([^"]+)"[^>]*>([\s\S]*?)<\/h\1>/g;
  let m;
  while ((m = re.exec(html))) {
    out.push({ level: Number(m[1]), id: m[2], text: m[3].replace(/<[^>]+>/g, '') });
  }
  return out;
}

/** 生成纯文本摘要 */
function stripMarkdown(src, max = 120) {
  let text = String(src || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .split('\n')
    // 表格整行丢掉，否则摘要里会出现 "A B --- 1 2" 这种碎片
    .filter((l) => !/^\s*\|/.test(l) && !/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(l))
    .join('\n')
    .replace(/^\s*(#{1,6}|>|[-*+]|\d+[.)])\s+/gm, '')
    .replace(/[#>*_`~|]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length > max) text = text.slice(0, max).trim() + '…';
  return text;
}

/** 中文按 350 字/分钟，英文按 200 词/分钟 */
function readingTime(src) {
  const text = String(src || '').replace(/```[\s\S]*?```/g, ' ');
  const cjk = (text.match(/[\u4e00-\u9fa5]/g) || []).length;
  const words = (text.replace(/[\u4e00-\u9fa5]/g, ' ').match(/[A-Za-z0-9]+/g) || []).length;
  return Math.max(1, Math.round(cjk / 350 + words / 200));
}

/* ------------------------------------------------------------
   日期（按字面解析，避免时区把 05 号变成 04 号）
   ------------------------------------------------------------ */
const WEEK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

function parseDate(input) {
  if (input instanceof Date) return input;
  const s = String(input || '').trim();
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}):(\d{2}))?/.exec(s);
  if (m) {
    const d = new Date(
      Number(m[1]),
      Number(m[2]) - 1,
      Number(m[3]),
      Number(m[4] || 0),
      Number(m[5] || 0)
    );
    if (!Number.isNaN(d.getTime())) return d;
  }
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

const pad2 = (n) => String(n).padStart(2, '0');

const fmtDate = (d) => {
  const date = parseDate(d);
  if (!date) return '';
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
};

const longDate = (d) => {
  const date = parseDate(d);
  if (!date) return '';
  return `${date.getFullYear()} 年 ${date.getMonth() + 1} 月 ${date.getDate()} 日`;
};

const isoDate = (d) => {
  const date = parseDate(d);
  return date ? date.toISOString() : '';
};

/* ------------------------------------------------------------
   样式表（构建时写入 dist/assets/style.css）
   ------------------------------------------------------------ */
const CSS = `/* ============================================================
   主题变量
   ============================================================ */
:root {
  --bg: #fbfaf7;
  --bg-soft: #f4f1ea;
  --surface: #ffffff;
  --fg: #1a1a18;
  --fg-soft: #403d38;
  --muted: #857e73;
  --line: #e8e3d9;
  --line-2: #ded7c9;
  --accent: #a8532f;
  --accent-soft: #f7ece4;
  --code-bg: #f4f1ea;
  --hl-kw: #a8532f;
  --hl-str: #6f7d4a;
  --hl-num: #96682f;
  --hl-com: #a39c91;
  --hl-fn: #3f6b7a;
  --hl-punct: #9a9288;
  --hl-attr: #7b5e86;
  --shadow-sm: 0 1px 2px rgba(26, 26, 24, 0.04);
  --shadow-md: 0 2px 6px rgba(26, 26, 24, 0.05), 0 12px 32px rgba(26, 26, 24, 0.07);
  --shadow-lg: 0 4px 12px rgba(26, 26, 24, 0.07), 0 24px 64px rgba(26, 26, 24, 0.11);
  --radius: 16px;
  --maxw: 720px;
  --font-serif: 'Songti SC', 'Source Han Serif SC', 'Noto Serif CJK SC', 'Noto Serif SC',
    Georgia, 'Times New Roman', serif;
  --font-sans: -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Hiragino Sans GB',
    'Noto Sans SC', 'Noto Sans CJK SC', 'Source Han Sans SC', 'Microsoft YaHei',
    'Segoe UI', Roboto, sans-serif;
  --font-mono: ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, 'Liberation Mono',
    monospace;
  --ease: cubic-bezier(0.22, 0.7, 0.3, 1);
}

[data-theme='dark'] {
  --bg: #0e100f;
  --bg-soft: #141716;
  --surface: #171a19;
  --fg: #eae8e3;
  --fg-soft: #c6c3bb;
  --muted: #8b938c;
  --line: #262b28;
  --line-2: #343b37;
  --accent: #e2946a;
  --accent-soft: #241b15;
  --code-bg: #191d1b;
  --hl-kw: #e2946a;
  --hl-str: #a9bd7e;
  --hl-num: #d3a768;
  --hl-com: #6d7772;
  --hl-fn: #8fb6c4;
  --hl-punct: #7b847e;
  --hl-attr: #c0a2cd;
  --shadow-sm: 0 1px 2px rgba(0, 0, 0, 0.4);
  --shadow-md: 0 2px 6px rgba(0, 0, 0, 0.4), 0 12px 32px rgba(0, 0, 0, 0.35);
  --shadow-lg: 0 4px 12px rgba(0, 0, 0, 0.45), 0 24px 64px rgba(0, 0, 0, 0.5);
}

@media (prefers-color-scheme: dark) {
  :root:not([data-theme='light']) {
    --bg: #0e100f;
    --bg-soft: #141716;
    --surface: #171a19;
    --fg: #eae8e3;
    --fg-soft: #c6c3bb;
    --muted: #8b938c;
    --line: #262b28;
    --line-2: #343b37;
    --accent: #e2946a;
    --accent-soft: #241b15;
    --code-bg: #191d1b;
    --hl-kw: #e2946a;
    --hl-str: #a9bd7e;
    --hl-num: #d3a768;
    --hl-com: #6d7772;
    --hl-fn: #8fb6c4;
    --hl-punct: #7b847e;
  --hl-attr: #c0a2cd;
    --shadow-sm: 0 1px 2px rgba(0, 0, 0, 0.4);
    --shadow-md: 0 2px 6px rgba(0, 0, 0, 0.4), 0 12px 32px rgba(0, 0, 0, 0.35);
    --shadow-lg: 0 4px 12px rgba(0, 0, 0, 0.45), 0 24px 64px rgba(0, 0, 0, 0.5);
  }
}

/* ============================================================
   基础
   ============================================================ */
*,
*::before,
*::after {
  box-sizing: border-box;
}

html {
  -webkit-text-size-adjust: 100%;
  scroll-behavior: smooth;
  scroll-padding-top: 88px;
  /* 防止首屏光晕等装饰元素把移动端视口撑宽 */
  overflow-x: clip;
}

body {
  margin: 0;
  background: var(--bg);
  color: var(--fg);
  font-family: var(--font-sans);
  font-size: 16.5px;
  line-height: 1.85;
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
  text-rendering: optimizeLegibility;
  display: flex;
  flex-direction: column;
  min-height: 100vh;
  /* 用 clip 而不是 hidden：hidden 会让 body 成为滚动容器，顶栏的 sticky 会失效 */
  overflow-x: clip;
}

main {
  flex: 1 0 auto;
  width: 100%;
  max-width: var(--maxw);
  margin: 0 auto;
  padding: 0 24px;
}

::selection {
  background: var(--accent);
  color: #fff;
}

a {
  color: inherit;
  text-decoration: none;
}

img {
  max-width: 100%;
}

button {
  font: inherit;
  color: inherit;
}

/* ============================================================
   阅读进度条
   ============================================================ */
.progress-bar {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  height: 2px;
  z-index: 70;
  pointer-events: none;
}

.progress-bar > i {
  display: block;
  height: 100%;
  transform: scaleX(0);
  transform-origin: 0 50%;
  background: linear-gradient(90deg, var(--accent), rgba(168, 83, 47, 0.35));
  transition: transform 0.12s linear;
}

/* ============================================================
   顶栏
   ============================================================ */
.site-header {
  position: sticky;
  top: 0;
  z-index: 50;
  background: rgba(251, 250, 247, 0.76);
  backdrop-filter: saturate(180%) blur(18px);
  -webkit-backdrop-filter: saturate(180%) blur(18px);
  border-bottom: 1px solid transparent;
  transition: border-color 0.3s var(--ease), background 0.3s var(--ease);
}

[data-theme='dark'] .site-header {
  background: rgba(14, 16, 15, 0.74);
}

@media (prefers-color-scheme: dark) {
  :root:not([data-theme='light']) .site-header {
    background: rgba(14, 16, 15, 0.74);
  }
}

.site-header.is-stuck {
  border-bottom-color: var(--line);
}

.header-inner {
  max-width: 980px;
  margin: 0 auto;
  padding: 0 24px;
  height: 64px;
  display: flex;
  align-items: center;
  gap: 20px;
  transition: height 0.4s var(--ease);
}

.site-header.is-stuck .header-inner {
  height: 54px;
}

.brand {
  display: inline-flex;
  align-items: center;
  gap: 9px;
  min-width: 0;
  font-weight: 600;
  font-size: 0.98rem;
  letter-spacing: 0.01em;
}

.brand-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--accent);
  flex-shrink: 0;
}

.brand-text {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.brand:hover .brand-text {
  color: var(--accent);
}

.nav {
  display: flex;
  align-items: center;
  gap: 2px;
  margin-left: auto;
}

.nav a {
  position: relative;
  flex: 0 0 auto;
  white-space: nowrap;
  font-size: 0.875rem;
  color: var(--muted);
  padding: 6px 11px;
  border-radius: 9px;
  transition: color 0.25s var(--ease), background 0.25s var(--ease);
}

.nav a:hover {
  color: var(--fg);
}

.nav a.is-active {
  color: var(--fg);
  font-weight: 550;
}

.nav a::after {
  content: '';
  position: absolute;
  left: 11px;
  right: 11px;
  bottom: -1px;
  height: 1px;
  background: currentColor;
  transform: scaleX(0);
  transform-origin: left center;
  transition: transform 0.32s var(--ease), background 0.32s var(--ease);
  opacity: 0.45;
}

.nav a:hover::after {
  transform: scaleX(1);
}

.nav a.is-active::after {
  transform: scaleX(1);
  background: var(--accent);
  opacity: 1;
}

.actions {
  display: flex;
  align-items: center;
  gap: 2px;
}

.icon-btn {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  padding: 0;
  border: none;
  border-radius: 10px;
  background: transparent;
  color: var(--muted);
  cursor: pointer;
  transition: color 0.25s var(--ease), background 0.25s var(--ease), transform 0.25s var(--ease);
}

.icon-btn:hover {
  color: var(--fg);
  background: var(--bg-soft);
}

.icon-btn:active {
  transform: scale(0.92);
}

.theme-toggle svg {
  transition: transform 0.5s var(--ease);
}

.theme-toggle:hover svg {
  transform: rotate(28deg);
}

.theme-toggle .sun {
  display: none;
}

[data-theme='dark'] .theme-toggle .sun {
  display: block;
}

[data-theme='dark'] .theme-toggle .moon {
  display: none;
}

@media (prefers-color-scheme: dark) {
  :root:not([data-theme='light']) .theme-toggle .sun {
    display: block;
  }
  :root:not([data-theme='light']) .theme-toggle .moon {
    display: none;
  }
}

/* ============================================================
   滚动渐显
   ============================================================ */
html.can-anim [data-reveal] {
  opacity: 0;
  transform: translateY(18px);
  transition: opacity 0.8s var(--ease), transform 0.8s var(--ease);
  transition-delay: var(--d, 0ms);
}

html.can-anim [data-reveal].is-in {
  opacity: 1;
  transform: none;
}

/* 跳到正文（键盘用户） */
.skip-link {
  position: fixed;
  top: 10px;
  left: 10px;
  z-index: 200;
  padding: 9px 15px;
  font-size: 0.85rem;
  color: var(--fg);
  background: var(--surface);
  border: 1px solid var(--line-2);
  border-radius: 9px;
  box-shadow: var(--shadow-md);
  transform: translateY(-180%);
  transition: transform 0.24s var(--ease);
}

.skip-link:focus {
  transform: none;
}

body.is-locked {
  overflow: hidden;
}

/* ============================================================
   首页 Hero
   ============================================================ */
.hero {
  position: relative;
  padding: 4.6rem 0 2.6rem;
}

/* 站点封面：桌面左文右图 */
.hero.has-cover {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.02fr);
  gap: clamp(1.6rem, 3.2vw, 2.6rem);
  align-items: start;
  padding: 3.6rem 0 2.6rem;
}

.hero-body {
  min-width: 0;
}

.hero-figure {
  position: relative;
  align-self: center;
  justify-self: end;
  width: 100%;
  max-width: 100%;
  height: auto;
  max-height: none;
  margin: 0.15rem 0 0;
  aspect-ratio: 4 / 3;
  border-radius: 2px;
  overflow: hidden;
  /* 透明底：图片按自身比例铺满，任何情况下都不会露出浅色"边框" */
  background: transparent;
  clip-path: inset(0 0 100% 0 round 2px);
}

/* 竖图：限高，居中显示整张图，左右留出的是页面底色而不是色块 */
.hero-figure.is-portrait {
  height: min(430px, 54vh);
  height: min(430px, 54svh);
}

.hero-figure.is-portrait img {
  position: absolute;
  inset: 0;
  height: 100%;
}

html.can-anim .hero-figure {
  animation: figureIn 1.05s var(--ease) 0.15s both;
}

@keyframes figureIn {
  to {
    clip-path: inset(0 0 0 0 round 2px);
  }
}

.hero-figure img {
  display: block;
  width: 100%;
  height: auto;
  object-fit: contain;
  cursor: zoom-in;
  transform: translate3d(0, var(--py, 0px), 0);
  will-change: transform;
}

.hero-eyebrow {
  margin: 0;
  font-size: 0.8rem;
  letter-spacing: 0.06em;
  color: var(--muted);
  font-variant-numeric: tabular-nums;
}

.hero-title {
  margin: 0.85rem 0 0;
  font-family: var(--font-serif);
  font-size: clamp(1.95rem, 5.6vw, 2.7rem);
  font-weight: 700;
  line-height: 1.25;
  letter-spacing: -0.018em;
}

.hero-sub {
  margin: 1rem 0 0;
  max-width: 34em;
  font-size: 1.02rem;
  line-height: 1.8;
  color: var(--muted);
}

/* ============================================================
   文章卡片列表
   ============================================================ */
.post-list {
  display: flex;
  flex-direction: column;
  border-top: 1px solid var(--line);
}

/* 有首屏封面时，列表顶线离图太近，会被当成图片的边框 */
.hero.has-cover + .post-list {
  border-top: 0;
}

.post-card {
  position: relative;
  border-bottom: 1px solid var(--line);
  border-radius: 0;
  transition: background 0.4s var(--ease);
}

.post-card::before {
  content: '';
  position: absolute;
  left: -18px;
  top: 50%;
  width: 2px;
  height: 0;
  border-radius: 2px;
  background: var(--accent);
  transform: translateY(-50%);
  transition: height 0.45s var(--ease), opacity 0.3s var(--ease);
  opacity: 0;
}

.post-card:hover::before {
  height: 58%;
  opacity: 1;
}

.post-card {
  padding: 1.55rem 0.2rem 1.5rem 0;
}

/* 有封面的卡片：左文右图 */
.post-card.has-thumb {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 146px;
  gap: 1.75rem;
  align-items: center;
}

.card-main {
  position: relative;
  z-index: 1;
  min-width: 0;
}

.card-thumb {
  display: block;
  position: relative;
  z-index: 1;
  aspect-ratio: 4 / 3;
  /* 竖图缩略图限高，卡片高度不会被一张长图带跑 */
  max-height: 168px;
  border-radius: 3px;
  overflow: hidden;
  background: var(--bg-soft);
}

.card-thumb.is-portrait {
  aspect-ratio: 3 / 4;
}

.card-thumb img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  transition: filter 0.5s var(--ease);
}

.post-card:hover .card-thumb img {
  filter: saturate(1.05) brightness(1.03);
}

/* 整张卡片都可点：标题里的链接用伪元素铺满卡片 */
.card-title a::after {
  content: '';
  position: absolute;
  inset: 0;
}

/* 标签要盖在伪元素上面，才能单独点 */
.card-tags a {
  position: relative;
  z-index: 2;
}

.card-top {
  display: flex;
  align-items: center;
  gap: 9px;
  font-size: 0.775rem;
  color: var(--muted);
  letter-spacing: 0.03em;
  font-variant-numeric: tabular-nums;
}

.card-dot {
  width: 3px;
  height: 3px;
  border-radius: 50%;
  background: var(--muted);
  opacity: 0.5;
}

/* 最新一篇：字号与留白都更大，避免一眼看过去全是同一个模子 */
.post-card--lead {
  padding-top: 2.1rem;
  padding-bottom: 2rem;
}

.post-card--lead .card-title {
  font-size: 1.55rem;
  line-height: 1.42;
}

.post-card--lead.has-thumb {
  grid-template-columns: minmax(0, 1fr) 184px;
}

.post-card--lead .card-excerpt {
  -webkit-line-clamp: 3;
  font-size: 0.975rem;
}

.card-title {
  margin: 0.5rem 0 0;
  font-family: var(--font-serif);
  font-size: 1.28rem;
  font-weight: 650;
  line-height: 1.5;
  letter-spacing: -0.012em;
}

.card-title a {
  background-image: linear-gradient(currentColor, currentColor);
  background-repeat: no-repeat;
  background-position: 0 100%;
  background-size: 0 1px;
  transition: background-size 0.42s var(--ease), color 0.28s var(--ease);
  padding-bottom: 3px;
}

.post-card:hover .card-title a,
.card-title a:focus-visible {
  background-size: 100% 1px;
  color: var(--accent);
}

.card-excerpt {
  margin: 0.55rem 0 0;
  font-size: 0.925rem;
  line-height: 1.78;
  color: var(--muted);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.card-foot {
  display: flex;
  align-items: center;
  gap: 14px;
  margin-top: 0.75rem;
}

.card-tags {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.tag {
  display: inline-block;
  flex: 0 0 auto;
  align-self: center;
  font-size: 0.76rem;
  line-height: 1.5;
  color: var(--muted);
  letter-spacing: 0.02em;
  white-space: nowrap;
  border-bottom: 1px solid transparent;
  transition: color 0.25s var(--ease), border-color 0.25s var(--ease);
}

.tag::before {
  content: '#';
  opacity: 0.55;
  margin-right: 1px;
}

.tag:hover {
  color: var(--accent);
  border-bottom-color: var(--accent);
}

.empty {
  color: var(--muted);
  padding: 3rem 0;
  font-size: 0.95rem;
}

.empty code {
  background: var(--code-bg);
  padding: 2px 6px;
  border-radius: 5px;
  font-family: var(--font-mono);
  font-size: 0.85em;
}

/* ============================================================
   列表页通用头
   ============================================================ */
/* ============================================================
   订阅页 /feed/
   ============================================================ */
.feed-box {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin: 1.9rem 0 1rem;
}

.feed-url {
  flex: 1 1 250px;
  min-width: 0;
  padding: 0.7rem 0.95rem;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 0.82rem;
  color: var(--fg);
  background: var(--surface);
  border: 1px solid var(--line-2);
  border-radius: 10px;
}

.btn-copy {
  flex: 0 0 auto;
}

.feed-note {
  margin: 0;
  font-size: 0.84rem;
  line-height: 1.8;
  color: var(--muted);
}

.feed-h2 {
  margin: 2.8rem 0 0.5rem;
  font-family: var(--font-serif);
  font-size: 1.08rem;
  font-weight: 600;
}

.feed-list {
  list-style: none;
  margin: 0;
  padding: 0;
  border-top: 1px solid var(--line);
}

.feed-list li {
  padding: 1rem 0;
  border-bottom: 1px solid var(--line);
}

.feed-list a {
  font-size: 1rem;
  font-weight: 550;
}

.feed-list time {
  display: block;
  margin-top: 3px;
  font-size: 0.74rem;
  color: var(--muted);
  font-variant-numeric: tabular-nums;
}

.feed-list p {
  margin: 0.4rem 0 0;
  font-size: 0.85rem;
  line-height: 1.7;
  color: var(--muted);
}

.feed-tip {
  margin-top: 1.6rem;
}

.page-head {
  padding: 4.6rem 0 2.6rem;
}

.page-eyebrow {
  margin: 0;
  font-size: 0.78rem;
  letter-spacing: 0.09em;
  text-transform: uppercase;
  color: var(--muted);
}

.page-eyebrow a {
  border-bottom: 1px solid transparent;
  transition: border-color 0.25s var(--ease);
}

.page-eyebrow a:hover {
  border-bottom-color: var(--muted);
}

.page-title {
  margin: 0.75rem 0 0;
  font-family: var(--font-serif);
  font-size: clamp(1.9rem, 5.4vw, 2.5rem);
  font-weight: 700;
  letter-spacing: -0.02em;
  line-height: 1.25;
}

.page-sub {
  margin: 0.7rem 0 0;
  font-size: 0.9rem;
  color: var(--muted);
}

/* 标签云 */
.tag-grid {
  display: flex;
  flex-direction: column;
  border-top: 1px solid var(--line);
  padding-bottom: 4rem;
}

.tag-card {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 1rem;
  padding: 1rem 0.2rem;
  border-bottom: 1px solid var(--line);
  color: var(--fg);
  transition: color 0.25s var(--ease);
}

.tag-card:hover {
  color: var(--accent);
}

.tag-name {
  font-size: 1.02rem;
  font-weight: 500;
}

.tag-name::before {
  content: '#';
  color: var(--muted);
  margin-right: 2px;
}

.tag-count {
  font-size: 0.78rem;
  color: var(--muted);
  font-variant-numeric: tabular-nums;
}

/* 线性列表 */
.line-list {
  display: flex;
  flex-direction: column;
  border-top: 1px solid var(--line);
}

.line-item {
  display: flex;
  align-items: baseline;
  gap: 16px;
  padding: 1.05rem 0.2rem;
  border-bottom: 1px solid var(--line);
  transition: padding-left 0.4s var(--ease), background 0.3s var(--ease);
}

.line-item:hover {
  padding-left: 0.7rem;
}

.line-item time {
  flex-shrink: 0;
  font-size: 0.78rem;
  color: var(--muted);
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.02em;
}

.line-title {
  flex: 1;
  font-size: 0.98rem;
  line-height: 1.6;
  transition: color 0.3s var(--ease);
}

.line-item:hover .line-title {
  color: var(--accent);
}

.line-more {
  flex-shrink: 0;
  color: var(--accent);
  opacity: 0;
  transform: translateX(-6px);
  transition: opacity 0.35s var(--ease), transform 0.35s var(--ease);
}

.line-item:hover .line-more {
  opacity: 1;
  transform: none;
}

/* 归档 */
.archive-group {
  padding-bottom: 2.6rem;
}

.archive-year {
  display: flex;
  align-items: baseline;
  gap: 12px;
  margin: 0 0 0.4rem;
  font-family: var(--font-serif);
  font-size: 1.45rem;
  font-weight: 700;
  letter-spacing: 0.01em;
}

.archive-year span {
  font-family: var(--font-sans);
  font-size: 0.76rem;
  font-weight: 400;
  color: var(--muted);
}

.archive-group .line-list {
  border-top: none;
}

.archive-group .line-item:first-child {
  border-top: 1px solid var(--line);
}

.is-list main {
  padding-bottom: 5rem;
}

/* ============================================================
   文章页
   ============================================================ */
.post {
  padding: 4.4rem 0 0;
}

.post-header {
  margin-bottom: 2.2rem;
}

.post-meta {
  display: flex;
  align-items: center;
  gap: 9px;
  font-size: 0.79rem;
  color: var(--muted);
  letter-spacing: 0.03em;
  font-variant-numeric: tabular-nums;
}

.post-title {
  margin: 0.85rem 0 0;
  font-family: var(--font-serif);
  font-size: clamp(1.85rem, 5.6vw, 2.55rem);
  font-weight: 700;
  line-height: 1.3;
  letter-spacing: -0.022em;
}

.post-tags {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-top: 1.1rem;
}

.post-cover {
  margin: 0 0 2.6rem;
  border-radius: 3px;
  overflow: hidden;
}

.post-cover img {
  display: block;
  width: 100%;
  height: auto;
}

.post-grid {
  position: relative;
}

.post-body {
  font-size: 1.035rem;
  line-height: 1.92;
  color: var(--fg-soft);
  word-wrap: break-word;
}

.post-body > *:first-child {
  margin-top: 0;
}

.post-body p {
  margin: 1.4em 0;
}

.post-body h2 {
  margin: 2.5em 0 0.85em;
  font-family: var(--font-serif);
  font-size: 1.5rem;
  font-weight: 700;
  color: var(--fg);
  letter-spacing: -0.014em;
  line-height: 1.45;
  scroll-margin-top: 88px;
}

.post-body h3 {
  margin: 2.1em 0 0.7em;
  font-size: 1.16rem;
  font-weight: 650;
  color: var(--fg);
  line-height: 1.5;
  scroll-margin-top: 88px;
}

.post-body h4,
.post-body h5,
.post-body h6 {
  margin: 1.9em 0 0.6em;
  font-size: 1rem;
  font-weight: 650;
  color: var(--fg);
}

.post-body a {
  color: var(--accent);
  border-bottom: 1px solid rgba(168, 83, 47, 0.35);
  transition: border-color 0.25s var(--ease), background 0.25s var(--ease);
}

.post-body a:hover {
  border-bottom-color: var(--accent);
  background: var(--accent-soft);
}

.post-body strong {
  font-weight: 650;
  color: var(--fg);
}

.post-body ul,
.post-body ol {
  margin: 1.35em 0;
  padding-left: 1.35em;
}

.post-body li {
  margin: 0.5em 0;
  padding-left: 0.15em;
}

.post-body li::marker {
  color: var(--accent);
}

.post-body li > ul,
.post-body li > ol {
  margin: 0.35em 0 0.35em;
}

.post-body li.task {
  list-style: none;
  margin-left: -1.2em;
}

.task-box {
  display: inline-block;
  width: 14px;
  height: 14px;
  margin-right: 9px;
  vertical-align: -1px;
  border: 1.5px solid var(--line-2);
  border-radius: 4px;
  background: var(--surface);
}

.task.is-done .task-box {
  background: var(--accent);
  border-color: var(--accent);
  background-image: linear-gradient(45deg, transparent 44%, #fff 44%, #fff 56%, transparent 56%),
    linear-gradient(-45deg, transparent 44%, #fff 44%, #fff 56%, transparent 56%);
}

.task.is-done {
  color: var(--muted);
  text-decoration: line-through;
  text-decoration-thickness: 1px;
}

.post-body blockquote {
  position: relative;
  margin: 1.9em 0;
  padding: 0.85em 1.2em 0.85em 1.35em;
  background: var(--bg-soft);
  border-radius: 0 3px 3px 0;
  color: var(--muted);
  font-size: 0.985em;
}

.post-body blockquote::before {
  content: '';
  position: absolute;
  left: 0;
  top: 0.55em;
  bottom: 0.55em;
  width: 3px;
  border-radius: 3px;
  background: var(--accent);
}

.post-body blockquote p {
  margin: 0.5em 0;
}

/* 图片下载完再淡入，避免白块突现 */
img.is-loaded {
  animation: imgIn 0.55s var(--ease);
}

@keyframes imgIn {
  from {
    opacity: 0.25;
    filter: blur(7px);
  }
}

.post-body img {
  max-width: 100%;
  /* 竖长图不占满好几屏，点开再看大图 */
  max-height: 78vh;
  max-height: 78svh;
  height: auto;
  width: auto;
  border-radius: 2px;
  margin: 2em auto;
  display: block;
  cursor: zoom-in;
  transition: transform 0.4s var(--ease);
}

.post-body img:hover {
  transform: scale(1.004);
}

.post-body hr {
  margin: 2.6em 0;
  border: none;
  height: 1px;
  background: linear-gradient(90deg, transparent, var(--line) 18%, var(--line) 82%, transparent);
}

.post-body code {
  font-family: var(--font-mono);
  font-size: 0.875em;
  background: var(--code-bg);
  padding: 0.16em 0.42em;
  border-radius: 5px;
  word-break: break-word;
}

/* 代码块 */
.code-block {
  position: relative;
  margin: 1.9em 0;
  border-radius: 6px;
  background: var(--code-bg);
  border: 1px solid var(--line);
  overflow: hidden;
}

.code-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 0.5rem 0.7rem 0.5rem 1.15rem;
  border-bottom: 1px solid var(--line);
}

.code-lang {
  font-size: 0.68rem;
  letter-spacing: 0.09em;
  text-transform: uppercase;
  color: var(--muted);
}

.t-c { color: var(--hl-com); font-style: italic; }
.t-k { color: var(--hl-kw); }
.t-s { color: var(--hl-str); }
.t-n { color: var(--hl-num); }
.t-f { color: var(--hl-fn); }
.t-p { color: var(--hl-punct); }
.t-a { color: var(--hl-attr); }
.t-ins { color: #2f7d5c; }
.t-del { color: #b4453a; }

.code-block pre {
  margin: 0;
  padding: 0.9rem 1.15rem 1.15rem;
  overflow-x: auto;
  line-height: 1.7;
  -webkit-overflow-scrolling: touch;
}

.code-block pre code {
  background: none;
  padding: 0;
  border-radius: 0;
  font-size: 0.855em;
  white-space: pre;
}

.copy-btn {
  padding: 3px 9px;
  font-size: 0.7rem;
  letter-spacing: 0.02em;
  color: var(--muted);
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 7px;
  cursor: pointer;
  opacity: 0.55;
  transition: opacity 0.3s var(--ease), color 0.25s var(--ease), border-color 0.25s var(--ease);
}

.code-block:hover .copy-btn,
.copy-btn:focus-visible {
  opacity: 1;
  transform: none;
}

.copy-btn:hover {
  color: var(--accent);
  border-color: var(--accent);
}

.copy-btn.is-done {
  color: #2f7d5c;
  border-color: #2f7d5c;
  opacity: 1;
}

/* 表格 */
.table-wrap {
  margin: 1.9em 0;
  overflow-x: auto;
  border: 1px solid var(--line-2);
  border-radius: 4px;
  -webkit-overflow-scrolling: touch;
}

.post-body table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.89rem;
}

.post-body th,
.post-body td {
  padding: 0.68em 0.95em;
  text-align: left;
  border-bottom: 1px solid var(--line-2);
}

.post-body th {
  background: var(--bg-soft);
  border-bottom: 1px solid var(--line-2);
  font-weight: 620;
  color: var(--fg);
  white-space: nowrap;
}

.post-body tr:last-child td {
  border-bottom: none;
}

.post-body tbody tr {
  transition: background 0.2s var(--ease);
}

.post-body tbody tr:hover {
  background: var(--bg-soft);
}

/* 目录 */
.toc {
  display: none;
}

.toc-inner {
  position: sticky;
  top: 92px;
  max-height: calc(100vh - 130px);
  overflow-y: auto;
  padding-left: 1.2rem;
  border-left: 1px solid var(--line);
  scrollbar-width: thin;
}

.toc-head {
  margin: 0 0 0.7rem;
  font-size: 0.72rem;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--muted);
}

.toc-list {
  list-style: none;
  margin: 0;
  padding: 0;
}

.toc-list li {
  margin: 0;
}

.toc-list a {
  display: block;
  padding: 4px 0 4px 0.55rem;
  font-size: 0.83rem;
  line-height: 1.55;
  color: var(--muted);
  border-left: 2px solid transparent;
  margin-left: -1.2rem;
  padding-left: 1.15rem;
  transition: color 0.25s var(--ease), border-color 0.25s var(--ease);
}

.toc-list .lv3 a {
  padding-left: 2rem;
  font-size: 0.79rem;
}

.toc-list a:hover {
  color: var(--fg);
}

.toc-list a.is-active {
  color: var(--accent);
  border-left-color: var(--accent);
  font-weight: 550;
}

/* 文章尾部 */
.post-footer {
  margin-top: 3.6rem;
  padding-top: 1.8rem;
  border-top: 1px solid var(--line);
  padding-bottom: 5rem;
}

.copy-link {
  padding: 0.55rem 1rem;
  font-size: 0.82rem;
  color: var(--muted);
  background: transparent;
  border: 1px solid var(--line);
  border-radius: 10px;
  cursor: pointer;
  transition: color 0.25s var(--ease), border-color 0.25s var(--ease),
    transform 0.25s var(--ease);
}

.copy-link:hover {
  color: var(--accent);
  border-color: var(--accent);
}

.copy-link:active {
  transform: scale(0.97);
}

.copy-link.is-done {
  color: #2f7d5c;
  border-color: #2f7d5c;
}

.post-nav {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 14px;
  margin-top: 2.2rem;
}

.post-nav a {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 1rem 1.15rem;
  border: 1px solid var(--line);
  border-radius: 4px;
  background: var(--surface);
  transition: transform 0.35s var(--ease), border-color 0.35s var(--ease),
    box-shadow 0.35s var(--ease);
}

.post-nav a:hover {
  transform: translateY(-2px);
  border-color: var(--accent);
  box-shadow: var(--shadow-md);
}

.post-nav .nav-next {
  text-align: right;
  align-items: flex-end;
}

.nav-label {
  font-size: 0.72rem;
  letter-spacing: 0.06em;
  color: var(--muted);
}

.nav-title {
  font-size: 0.9rem;
  line-height: 1.5;
}

.related {
  margin-top: 3rem;
}

.related-head {
  margin: 0 0 0.6rem;
  font-family: var(--font-serif);
  font-size: 1.06rem;
  font-weight: 650;
}

.related-list {
  display: flex;
  flex-direction: column;
}

.related-item {
  display: flex;
  align-items: baseline;
  gap: 14px;
  padding: 0.8rem 0;
  border-bottom: 1px solid var(--line);
  font-size: 0.92rem;
  transition: padding-left 0.35s var(--ease);
}

.related-item:hover {
  padding-left: 0.6rem;
}

.related-item time {
  flex-shrink: 0;
  font-size: 0.76rem;
  color: var(--muted);
  font-variant-numeric: tabular-nums;
}

.related-item:hover span {
  color: var(--accent);
}

/* ============================================================
   404
   ============================================================ */
.is-404 main {
  display: flex;
  align-items: center;
  min-height: 62vh;
}

.notfound {
  padding: 4.5rem 0 3rem;
}

.nf-code {
  margin: 0;
  font-family: var(--font-serif);
  font-size: clamp(4rem, 18vw, 7rem);
  font-weight: 700;
  line-height: 1;
  color: var(--accent);
  opacity: 0.22;
  letter-spacing: -0.04em;
}

.nf-title {
  margin: -0.4rem 0 0;
  font-family: var(--font-serif);
  font-size: 1.7rem;
  font-weight: 700;
}

.nf-text {
  margin: 0.7rem 0 2rem;
  color: var(--muted);
}

.btn {
  display: inline-block;
  padding: 0.6rem 1.25rem;
  border-radius: 4px;
  background: var(--accent);
  color: #fff;
  font-size: 0.88rem;
  transition: transform 0.3s var(--ease), box-shadow 0.3s var(--ease);
}

.btn-ghost {
  background: transparent;
  color: var(--muted);
  border: 1px solid var(--line-2);
  cursor: pointer;
}

.btn-ghost:hover {
  color: var(--accent);
  border-color: var(--accent);
}

.nf-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  align-items: center;
  justify-content: center;
}

.btn:hover {
  transform: translateY(-2px);
  box-shadow: 0 8px 22px rgba(168, 83, 47, 0.28);
}

/* ============================================================
   页脚
   ============================================================ */
.site-footer {
  flex-shrink: 0;
  border-top: 1px solid var(--line);
  margin-top: auto;
}

.footer-inner {
  max-width: 980px;
  margin: 0 auto;
  padding: 2.4rem 24px 2.8rem;
  display: flex;
  flex-wrap: wrap;
  gap: 8px 20px;
  align-items: baseline;
  justify-content: space-between;
}

.footer-line {
  margin: 0;
  font-size: 0.83rem;
  color: var(--fg-soft);
}

/* ============================================================
   回到顶部
   ============================================================ */
.to-top {
  position: fixed;
  right: 20px;
  bottom: 22px;
  z-index: 45;
  display: grid;
  place-items: center;
  width: 42px;
  height: 42px;
  padding: 0;
  border: 1px solid var(--line);
  border-radius: 50%;
  background: var(--surface);
  color: var(--muted);
  cursor: pointer;
  box-shadow: var(--shadow-md);
  opacity: 0;
  transform: translateY(14px) scale(0.9);
  pointer-events: none;
  transition: opacity 0.4s var(--ease), transform 0.4s var(--ease), color 0.25s var(--ease),
    border-color 0.25s var(--ease);
}

.to-top.is-on {
  opacity: 1;
  transform: none;
  pointer-events: auto;
}

.to-top:hover {
  color: var(--accent);
  border-color: var(--accent);
}

.to-top:active {
  transform: scale(0.92);
}

/* ============================================================
   搜索面板
   ============================================================ */
.search-panel {
  position: fixed;
  inset: 0;
  z-index: 80;
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding: 12vh 20px 20px;
  background: rgba(26, 26, 24, 0.36);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.3s var(--ease);
}

[data-theme='dark'] .search-panel {
  background: rgba(0, 0, 0, 0.55);
}

.search-panel.is-on {
  opacity: 1;
  pointer-events: auto;
}

.search-box {
  width: 100%;
  max-width: 560px;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 18px;
  box-shadow: var(--shadow-lg);
  overflow: hidden;
  transform: translateY(-14px) scale(0.98);
  transition: transform 0.4s var(--ease);
}

.search-panel.is-on .search-box {
  transform: none;
}

.search-field {
  display: flex;
  align-items: center;
  gap: 11px;
  padding: 0 16px;
  border-bottom: 1px solid var(--line);
  color: var(--muted);
}

.search-field input {
  flex: 1;
  min-width: 0;
  padding: 15px 0;
  border: none;
  outline: none;
  background: transparent;
  color: var(--fg);
  font-size: 0.98rem;
  font-family: inherit;
}

.search-field input::-webkit-search-cancel-button,
.search-field input::-webkit-search-decoration {
  -webkit-appearance: none;
  appearance: none;
}

.search-field input::placeholder {
  color: var(--muted);
  opacity: 0.8;
}

.search-close {
  padding: 3px 7px;
  font-size: 0.68rem;
  letter-spacing: 0.04em;
  color: var(--muted);
  background: var(--bg-soft);
  border: 1px solid var(--line);
  border-radius: 6px;
  cursor: pointer;
}

.search-close:hover {
  color: var(--accent);
}

.search-results {
  max-height: 54vh;
  overflow-y: auto;
  padding: 8px;
}

.search-hit {
  display: block;
  padding: 10px 12px;
  border-radius: 11px;
  transition: background 0.2s var(--ease);
}

.search-hit:hover,
.search-hit.is-active {
  background: var(--bg-soft);
}

.hit-top {
  display: flex;
  align-items: center;
  gap: 9px;
  font-size: 0.72rem;
  color: var(--muted);
}

.hit-top time {
  font-variant-numeric: tabular-nums;
}

.hit-tags {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  opacity: 0.85;
}

.hit-title {
  display: block;
  margin-top: 2px;
  font-size: 0.94rem;
  font-weight: 550;
  line-height: 1.5;
}

.hit-text {
  display: block;
  margin-top: 2px;
  font-size: 0.8rem;
  line-height: 1.6;
  color: var(--muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.search-hit mark {
  padding: 0 1px;
  border-radius: 3px;
  background: var(--accent-soft);
  color: var(--accent);
}

.search-hint {
  margin: 0;
  padding: 0 18px 10px;
  font-size: 0.72rem;
  color: var(--muted);
  letter-spacing: 0.02em;
}

.search-empty {
  margin: 0;
  padding: 2rem 1rem;
  text-align: center;
  font-size: 0.88rem;
  color: var(--muted);
}

/* ============================================================
   灯箱
   ============================================================ */
.lightbox {
  position: fixed;
  inset: 0;
  z-index: 90;
  display: grid;
  place-items: center;
  padding: 24px;
  background: rgba(14, 16, 15, 0.88);
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
  opacity: 0;
  pointer-events: none;
  cursor: zoom-out;
  transition: opacity 0.35s var(--ease);
}

.lightbox.is-on {
  opacity: 1;
  pointer-events: auto;
}

.lightbox img {
  transform: scale(0.965);
  transition: transform 0.45s var(--ease);
}

.lightbox.is-on img {
  transform: none;
}

.lightbox-close {
  position: absolute;
  top: 14px;
  right: 14px;
  width: 40px;
  height: 40px;
  display: grid;
  place-items: center;
  font-size: 22px;
  line-height: 1;
  color: #fff;
  background: rgba(255, 255, 255, 0.12);
  border: 1px solid rgba(255, 255, 255, 0.22);
  border-radius: 50%;
  cursor: pointer;
  transition: background 0.2s var(--ease);
}

.lightbox-close:hover {
  background: rgba(255, 255, 255, 0.22);
}

.lightbox img {
  border-radius: 2px;
  max-width: 100%;
  max-height: 88vh;
  border-radius: 10px;
  transform: scale(0.95);
  transition: transform 0.4s var(--ease);
}

.lightbox.is-on img {
  transform: none;
}

/* ============================================================
   页面切换 / 主题切换的过渡
   ============================================================ */
/* 跨页面跳转的淡入淡出（Chrome / Edge 生效，其它浏览器自动忽略） */
@view-transition {
  navigation: auto;
}

::view-transition-old(root) {
  animation: pageOut 0.16s var(--ease) both;
}

::view-transition-new(root) {
  animation: pageIn 0.28s var(--ease) both;
}

@keyframes pageOut {
  to {
    opacity: 0;
  }
}

@keyframes pageIn {
  from {
    opacity: 0;
    transform: translateY(6px);
  }
}

/* 主题切换：圆形扩散（只在手动切换时启用，避免和翻页过渡打架） */
html.theme-anim::view-transition-old(root),
html.theme-anim::view-transition-new(root) {
  animation: none;
  mix-blend-mode: normal;
}

html.theme-anim::view-transition-new(root) {
  animation: themeReveal 0.5s var(--ease);
}

@media (prefers-reduced-motion: reduce) {
  ::view-transition-old(root),
  ::view-transition-new(root) {
    animation: none !important;
  }
}

@keyframes themeReveal {
  from {
    clip-path: circle(0 at var(--tx, 50%) var(--ty, 0));
  }
  to {
    clip-path: circle(150% at var(--tx, 50%) var(--ty, 0));
  }
}

/* ============================================================
   响应式
   ============================================================ */
@media (min-width: 1080px) {
  /* 980 与顶栏/页脚同宽：正文左边缘和站名对齐 */
  .is-post main {
    max-width: 980px;
  }

  .post-grid {
    display: grid;
    grid-template-columns: minmax(0, 672px) 220px;
    gap: 40px;
    align-items: start;
  }

  .toc {
    display: block;
    /* 让目录容器撑满整行高度，里面的 sticky 才有活动空间 */
    align-self: stretch;
  }

  .post-header,
  .post-cover,
  .post-footer {
    max-width: 672px;
  }
}

@media (max-width: 899px) {
  .hero.has-cover {
    grid-template-columns: 1fr;
    gap: 2rem;
    padding-top: 3.4rem;
  }

  .hero-figure {
    order: 2;
    justify-self: center;
    width: 100%;
    height: auto;
    max-height: none;
    border-radius: 2px;
  }

  .hero-figure.is-portrait {
    height: min(380px, 46svh);
  }
}

@media (max-width: 720px) {
  /* 手机上缩略图放右侧：通栏会把竖图裁成一条，
     也会让长图一张占满一屏；右列按原比例显示，图是完整的 */
  .post-card.has-thumb {
    grid-template-columns: minmax(0, 1fr) 34%;
    gap: 0.95rem;
    align-items: center;
  }

  .card-thumb {
    order: 0;
    width: 100%;
    border-radius: 3px;
  }

  .hero-figure {
    justify-self: center;
    width: 100%;
    height: auto;
    max-height: none;
  }
  .hero-figure.is-portrait {
    height: min(330px, 40svh);
  }
  body {
    font-size: 16px;
  }

  main {
    padding: 0 20px;
  }

  .header-inner {
    padding: 0 20px;
    height: 58px;
    gap: 12px;
  }

  .brand-text {
    max-width: 34vw;
  }

  .nav {
    gap: 0;
  }

  .nav a {
    padding: 6px 7px;
    font-size: 0.82rem;
  }

  .nav a.is-active::after {
    left: 7px;
    right: 7px;
  }

  .hero {
    padding: 3.4rem 0 2.6rem;
  }

  .post-card {
    padding: 1.5rem 0;
  }

  .card-title {
    font-size: 1.16rem;
  }

  .post {
    padding-top: 2.9rem;
  }

  .post-body {
    font-size: 1rem;
  }

  .post-body h2 {
    font-size: 1.3rem;
  }

  .code-block {
    border-radius: 6px;
    margin-left: -20px;
    margin-right: -20px;
    border-left: none;
    border-right: none;
  }

  .table-wrap {
    margin-left: -20px;
    margin-right: -20px;
    border-radius: 0;
    border-left: none;
    border-right: none;
  }

  .copy-btn {
    opacity: 1;
    transform: none;
  }

  .post-nav {
    grid-template-columns: 1fr;
  }

  .post-nav .nav-next {
    text-align: left;
    align-items: flex-start;
  }

  .footer-inner {
    padding: 2rem 20px 2.4rem;
    flex-direction: column;
  }

  .search-panel {
    padding-top: 8vh;
  }

  .to-top {
    right: 16px;
    bottom: 18px;
    width: 40px;
    height: 40px;
  }
}

/* 窄屏：顶栏折成两行，导航不再被挤成一字一行 */
@media (max-width: 400px) {
  .header-inner {
    height: auto;
    flex-wrap: wrap;
    gap: 0;
    padding: 4px 16px 0;
  }

  .brand {
    order: 1;
    height: 42px;
  }

  .brand-text {
    max-width: 52vw;
  }

  .actions {
    order: 2;
    margin-left: auto;
    height: 42px;
  }

  .nav {
    order: 3;
    width: 100%;
    height: 40px;
    margin-left: 0;
    justify-content: flex-start;
    gap: 26px;
  }

  .nav a {
    padding: 9px 0;
    font-size: 0.86rem;
  }

  .nav a::after {
    left: 0;
    right: 0;
    bottom: 3px;
  }
}

/* ============================================================
   微交互：按压回弹
   按下 ~90ms 快速塌陷（跟手），松手 ~420ms 过冲回弹（有重量感）。
   ============================================================ */
:root {
  --press-ease: cubic-bezier(0.4, 0, 0.2, 1);
  --spring: cubic-bezier(0.34, 1.56, 0.64, 1);
}

/* 统一：松手时用弹簧曲线回到原位 */
.btn,
.tag,
.tag-card,
.post-nav a,
.copy-btn,
.copy-link,
.btn-copy,
.search-close,
.lightbox-close,
.icon-btn,
.to-top,
.nav a {
  transition: transform 0.42s var(--spring), box-shadow 0.3s var(--ease),
    background-color 0.25s var(--ease), border-color 0.25s var(--ease),
    color 0.25s var(--ease), opacity 0.3s var(--ease);
}

/* 按下：极短时长，反馈必须立刻到位 */
.btn:active,
.tag:active,
.tag-card:active,
.post-nav a:active,
.copy-btn:active,
.copy-link:active,
.btn-copy:active,
.search-close:active,
.lightbox-close:active,
.icon-btn:active,
.nav a:active {
  transition-duration: 0.09s;
  transition-timing-function: var(--press-ease);
}

/* 形变量：越小的控件缩得越多，大块只做轻微位移 */
.btn:active {
  transform: translateY(1px) scale(0.965);
}
.tag:active {
  transform: translateY(0) scale(0.94);
}
.post-nav a:active {
  transform: translateY(0) scale(0.975);
}
.copy-btn:active,
.btn-copy:active {
  transform: scale(0.93);
}
.search-close:active {
  transform: scale(0.9);
}
.lightbox-close:active,
.icon-btn:active {
  transform: scale(0.86);
}
.copy-link:active {
  transform: scale(0.96);
}
.nav a:active {
  transform: translateY(1px);
}
.to-top:active {
  transform: scale(0.88);
  transition-duration: 0.1s;
  transition-timing-function: var(--press-ease);
}

/* 按下瞬间的凹陷阴影，模拟实体按键的行程 */
.btn:active,
.post-nav a:active,
.copy-link:active,
.copy-btn:active,
.btn-copy:active {
  box-shadow: inset 0 2px 5px rgba(26, 26, 24, 0.13);
}

/* 列表项：按下时被指尖推开一点 */
.post-card {
  transition: background-color 0.4s var(--ease), transform 0.42s var(--spring);
}

.post-card:active {
  transform: translateX(2px) scale(0.998);
  transition-duration: 0.1s;
  transition-timing-function: var(--press-ease);
}

.post-card:active .card-thumb img {
  transform: scale(0.985);
  transition-duration: 0.12s;
}

.line-item,
.related-item,
.search-hit {
  transition: transform 0.42s var(--spring), padding-left 0.4s var(--ease),
    background-color 0.3s var(--ease), color 0.25s var(--ease);
}

.line-item:active,
.related-item:active {
  transform: translateX(3px);
  transition-duration: 0.1s;
  transition-timing-function: var(--press-ease);
}

.search-hit:active {
  transform: scale(0.99);
  background: var(--bg-soft);
  transition-duration: 0.1s;
}

/* 正文链接：按下沉 1px，像真的按到纸上 */
.post-body a {
  transition: border-color 0.25s var(--ease), background-color 0.25s var(--ease),
    transform 0.42s var(--spring);
}

.post-body a:active {
  transform: translateY(1px);
  transition-duration: 0.09s;
  transition-timing-function: var(--press-ease);
}

/* 主题开关：图标按下收一下，松开弹回 */
.theme-toggle svg {
  transition: transform 0.45s var(--spring);
}

.theme-toggle:active svg {
  transform: scale(0.82) rotate(-14deg);
}

/* 复制成功：数字/文字轻轻弹一下 */
@keyframes pressPop {
  0% {
    transform: scale(1);
  }
  40% {
    transform: scale(1.13);
  }
  100% {
    transform: scale(1);
  }
}

.copy-btn.is-done,
.copy-link.is-done,
.btn-copy.is-done {
  animation: pressPop 0.46s var(--spring);
}

/* 触屏：去掉系统灰块 */
a,
button {
  -webkit-tap-highlight-color: transparent;
}

/* 触屏没有真 hover：清掉悬停位移，避免点完粘住；但按下反馈保留 */
@media (hover: none) {
  .post-card:hover:not(:active) {
    padding-left: 0;
  }

  .post-card:hover:not(:active) .card-thumb img {
    transform: scale(1);
  }

  .tag:hover:not(:active),
  .tag-card:hover:not(:active),
  .btn:hover:not(:active),
  .post-nav a:hover:not(:active),
  .line-item:hover:not(:active),
  .related-item:hover:not(:active) {
    transform: none;
  }
}

/* ============================================================
   页面级动效
   ============================================================ */
/* 跨页跳转：浏览器原生 View Transition，淡出接淡入，不闪白 */
@view-transition {
  navigation: auto;
}

::view-transition-old(root) {
  animation: vtOut 0.16s ease both;
}

::view-transition-new(root) {
  animation: vtIn 0.34s cubic-bezier(0.22, 0.8, 0.3, 1) both;
}

@keyframes vtOut {
  to {
    opacity: 0;
  }
}

@keyframes vtIn {
  from {
    opacity: 0;
    transform: translateY(8px);
  }
}

/* 搜索结果落位 */
@keyframes hitIn {
  from {
    opacity: 0;
    transform: translateY(6px);
  }
  to {
    opacity: 1;
    transform: none;
  }
}

/* 进入：内容落定，不是整块淡入 */
@keyframes pageRise {
  from {
    opacity: 0;
    transform: translateY(10px);
  }
  to {
    opacity: 1;
    transform: none;
  }
}

main {
  animation: pageRise 0.6s cubic-bezier(0.22, 0.8, 0.3, 1) both;
}

/* 图片显影：只在脚本接管后生效，脚本不在也不会有空白图 */
.js .card-thumb img,
.js .post-cover img {
  opacity: 0;
}

.js .card-thumb img.is-loaded,
.js .post-cover img.is-loaded {
  opacity: 1;
}

/* 图片没加载出来：给一个安静的重试位，而不是浏览器的破图标 */
.img-retry {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.4rem;
  width: 100%;
  height: 100%;
  min-height: 132px;
  padding: 1.2rem;
  border: 0;
  border-radius: inherit;
  background: var(--bg-soft);
  color: var(--muted);
  font: inherit;
  font-size: 0.8rem;
  letter-spacing: 0.02em;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
  transition: background-color 0.25s var(--ease);
}

.img-retry:active {
  background: var(--line);
}

.img-retry-dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: currentColor;
  opacity: 0.45;
}

.img-retry-act {
  color: var(--fg);
  text-decoration: underline;
  text-underline-offset: 3px;
  text-decoration-thickness: 1px;
}

.card-thumb.is-broken {
  background: var(--bg-soft);
}

/* 悬停时缩略图外的边框退场，让画面本身浮起来 */
.post-card:hover .card-thumb,
a:hover > .card-thumb {
  outline-color: transparent;
}

/* 归档 / 标签的整行条目：右侧箭头跟着划进来 */
.line-item .line-more {
  transition: opacity 0.3s var(--ease), transform 0.35s var(--ease);
  opacity: 0;
  transform: translateX(-5px);
}

.line-item:hover .line-more,
.line-item:focus-visible .line-more {
  opacity: 1;
  transform: none;
}

/* ============================================================
   无障碍与降级
   ============================================================ */
@media (prefers-reduced-motion: reduce) {
  html {
    scroll-behavior: auto;
  }

  *,
  *::before,
  *::after {
    animation-duration: 0.001ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.001ms !important;
  }

  [data-reveal] {
    opacity: 1;
    transform: none;
  }
}

:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
  border-radius: 4px;
}

@media print {
  .site-header,
  .site-footer,
  .post-footer,
  .to-top,
  .toc,
  .progress-bar,
  .copy-btn {
    display: none !important;
  }

  body {
    background: #fff;
    color: #000;
  }

  .post-body {
    color: #000;
  }
}
`;

const CSS_VER = createHash('sha1').update(CSS).digest('hex').slice(0, 8);

// 样式和前端脚本共用一个版本号：两者任一改动都会换 URL
const ASSET_VER = createHash('sha1')
  .update(CSS + SITE_CLIENT.toString())
  .digest('hex')
  .slice(0, 8);

/* ------------------------------------------------------------
   前端脚本（构建时内联，零依赖）
   ------------------------------------------------------------ */
function SITE_CLIENT() {
  var root = document.documentElement;
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  /* 图片显影等效果依赖这一行；写在这里，脚本没跑就不会有空白图 */
  root.classList.add('js');
  var canVT = typeof document.startViewTransition === 'function';

  /* iOS Safari 只在文档有 touch 监听时才给 :active 上样式，否则按压反馈全失效 */
  document.addEventListener('touchstart', function () {}, { passive: true });

  /* ---- 深浅色 ---- */
  var toggle = document.querySelector('.theme-toggle');
  var metaLight = document.querySelector('meta[name="theme-color"][media*="light"]');
  var metaDark = document.querySelector('meta[name="theme-color"][media*="dark"]');

  function currentTheme() {
    var set = root.getAttribute('data-theme');
    if (set) return set;
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }

  function syncToggle() {
    if (toggle) toggle.setAttribute('aria-pressed', currentTheme() === 'dark' ? 'true' : 'false');
  }
  syncToggle();

  if (toggle) {
    toggle.addEventListener('click', function (e) {
      var next = currentTheme() === 'dark' ? 'light' : 'dark';
      var apply = function () {
        root.setAttribute('data-theme', next);
        try { localStorage.setItem('theme', next); } catch (err) {}
        if (metaLight && metaDark) {
          // 手动切换后，让两个 media 版本都跟随，避免手机状态栏颜色不匹配
          metaLight.setAttribute('content', next === 'dark' ? '#0e100f' : '#fbfaf7');
          metaDark.setAttribute('content', next === 'dark' ? '#0e100f' : '#fbfaf7');
        }
        syncToggle();
      };
      if (canVT && !reduce) {
        var r = toggle.getBoundingClientRect();
        root.style.setProperty('--tx', r.left + r.width / 2 + 'px');
        root.style.setProperty('--ty', r.top + r.height / 2 + 'px');
        root.classList.add('theme-anim');
        var vt = document.startViewTransition(apply);
        if (vt && vt.finished && vt.finished.then) {
          vt.finished.then(function () {
            root.classList.remove('theme-anim');
          }, function () {
            root.classList.remove('theme-anim');
          });
        } else {
          setTimeout(function () { root.classList.remove('theme-anim'); }, 700);
        }
      } else {
        apply();
      }
    });
  }

  /* ---- 顶栏状态 / 阅读进度 / 回顶 ---- */
  var header = document.querySelector('.site-header');
  var bar = document.querySelector('.progress-bar > i');
  var toTop = document.querySelector('.to-top');
  var ticking = false;

  function onScroll() {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(function () {
      var y = window.pageYOffset || 0;
      if (header) header.classList.toggle('is-stuck', y > 8);
      if (bar) {
        var h = document.documentElement.scrollHeight - window.innerHeight;
        bar.style.transform = 'scaleX(' + (h > 0 ? Math.min(1, y / h) : 0) + ')';
      }
      if (toTop) toTop.classList.toggle('is-on', y > 600);
      ticking = false;
    });
  }
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  if (toTop) {
    toTop.addEventListener('click', function () {
      window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
    });
  }

  /* ---- 滚动渐显（先把 .can-anim 挂上，再监听；失败也不会留白屏） ---- */
  (function () {
    var items = document.querySelectorAll('[data-reveal]');
    if (!items.length) return;
    // 入场动画结束后摘掉 data-reveal：把 transition 还给元素自己，
    // 否则卡片的按压/悬停会被 0.8s 的入场过渡拖慢。
    function settle(el) {
      el.classList.add('is-in');
      setTimeout(function () {
        el.removeAttribute('data-reveal');
      }, 1300);
    }
    if (!('IntersectionObserver' in window) || reduce) {
      for (var i = 0; i < items.length; i++) items[i].classList.add('is-in');
      return;
    }
    root.classList.add('can-anim');
    var io = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (en) {
          if (en.isIntersecting) {
            settle(en.target);
            io.unobserve(en.target);
          }
        });
      },
      { rootMargin: '0px 0px -6% 0px', threshold: 0.05 }
    );
    for (var j = 0; j < items.length; j++) io.observe(items[j]);
    // 兜底：1.4 秒后仍未显示的，直接显示（避免任何情况下出现空白段）
    setTimeout(function () {
      for (var k = 0; k < items.length; k++) {
        if (!items[k].classList.contains('is-in')) settle(items[k]);
      }
    }, 1400);
  })();

  /* ---- 目录高亮 ---- */
  var tocLinks = document.querySelectorAll('.toc a[href^="#"]');
  if (tocLinks.length && 'IntersectionObserver' in window) {
    var map = {};
    Array.prototype.forEach.call(tocLinks, function (a) {
      map[decodeURIComponent(a.getAttribute('href').slice(1))] = a;
    });
    var heads = document.querySelectorAll('.post-body h2[id], .post-body h3[id]');
    var cur = null;
    var spy = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (en) {
          if (!en.isIntersecting) return;
          var a = map[en.target.id];
          if (!a || a === cur) return;
          if (cur) cur.classList.remove('is-active');
          a.classList.add('is-active');
          if (a.parentNode && a.parentNode.parentNode) {
            a.parentNode.parentNode.classList.add('has-active');
          }
          cur = a;
        });
      },
      { rootMargin: '-84px 0px -70% 0px', threshold: 0 }
    );
    Array.prototype.forEach.call(heads, function (h) { spy.observe(h); });
  }

  /* ---- 复制 ---- */
  function copyText(text, done) {
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(done, function () {});
      return;
    }
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); done(); } catch (e) {}
    document.body.removeChild(ta);
  }

  Array.prototype.forEach.call(document.querySelectorAll('.copy-btn'), function (btn) {
    btn.addEventListener('click', function () {
      var code = btn.closest('.code-block').querySelector('code');
      if (!code) return;
      copyText(code.innerText || code.textContent, function () {
        btn.textContent = '已复制';
        btn.classList.add('is-done');
        setTimeout(function () {
          btn.textContent = '复制';
          btn.classList.remove('is-done');
        }, 1600);
      });
    });
  });

  var copyLink = document.querySelector('[data-copy-link]');
  if (copyLink) {
    copyLink.addEventListener('click', function () {
      copyText(location.href, function () {
        var old = copyLink.getAttribute('data-label') || copyLink.textContent;
        copyLink.setAttribute('data-label', old);
        copyLink.textContent = '已复制链接';
        copyLink.classList.add('is-done');
        setTimeout(function () {
          copyLink.textContent = old;
          copyLink.classList.remove('is-done');
        }, 1600);
      });
    });
  }

  /* ---- 图片灯箱 ---- */
  var box = document.querySelector('.lightbox');
  if (box) {
    var bigImg = box.querySelector('img');
    var lastFocus = null;
    var openBox = function (src, alt) {
      lastFocus = document.activeElement;
      bigImg.src = src;
      bigImg.alt = alt || '';
      box.classList.add('is-on');
      document.body.classList.add('is-locked');
      var closeBtn = box.querySelector('.lightbox-close');
      if (closeBtn) closeBtn.focus();
    };
    var closeBox = function () {
      box.classList.remove('is-on');
      document.body.classList.remove('is-locked');
      if (lastFocus && lastFocus.focus) lastFocus.focus();
    };
    Array.prototype.forEach.call(document.querySelectorAll('[data-zoom]'), function (el) {
      el.style.cursor = 'zoom-in';
      el.addEventListener('click', function () {
        openBox(el.getAttribute('src'), el.getAttribute('alt'));
      });
    });
    box.addEventListener('click', function (e) {
      if (e.target === box || e.target.classList.contains('lightbox-close')) closeBox();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && box.classList.contains('is-on')) closeBox();
    });
  }

  /* ---- 搜索 ---- */
  var panel = document.querySelector('.search-panel');
  if (panel) {
    var input = panel.querySelector('input');
    var list = panel.querySelector('.search-results');
    var hint = panel.querySelector('.search-hint');
    var cache = null;
    var cursor = -1;
    var lastFocusEl = null;

    var esc = function (s) {
      return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    };
    var mark = function (text, q) {
      var safe = esc(text);
      if (!q) return safe;
      var rx = new RegExp('(' + q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'ig');
      return safe.replace(rx, '<mark>$1</mark>');
    };

    var open = function () {
      lastFocusEl = document.activeElement;
      panel.classList.add('is-on');
      document.body.classList.add('is-locked');
      setTimeout(function () { input.focus(); }, 60);
      if (!cache) {
        fetch('/search.json')
          .then(function (r) { return r.json(); })
          .then(function (data) {
            cache = data;
            render(input.value);
          })
          .catch(function () {
            if (list) list.innerHTML = '<p class="search-empty">搜索索引加载失败，刷新再试一次</p>';
          });
      }
    };

    var closeSearch = function () {
      panel.classList.remove('is-on');
      document.body.classList.remove('is-locked');
      if (lastFocusEl && lastFocusEl.focus) lastFocusEl.focus();
    };

    var items = [];
    var setCursor = function (n) {
      if (!items.length) return;
      if (cursor >= 0 && items[cursor]) items[cursor].classList.remove('is-active');
      cursor = (n + items.length) % items.length;
      items[cursor].classList.add('is-active');
      items[cursor].scrollIntoView({ block: 'nearest' });
    };

    var render = function (q) {
      if (!cache) return;
      var key = (q || '').trim().toLowerCase();
      var hits = key
        ? cache.filter(function (p) {
            return (
              (p.title + ' ' + (p.tags || []).join(' ') + ' ' + p.text).toLowerCase().indexOf(key) > -1
            );
          })
        : cache;
      hits = hits.slice(0, 20);
      cursor = -1;
      if (!hits.length) {
        items = [];
        list.innerHTML = '<p class="search-empty">没有找到「' + esc(q) + '」相关的文章</p>';
        if (hint) hint.style.display = 'none';
        return;
      }
      if (hint) hint.style.display = key ? '' : 'none';
      list.innerHTML = hits
        .map(function (p) {
          var text = p.text || '';
          var at = key ? text.toLowerCase().indexOf(key) : 0;
          var snippet = text.slice(at > 24 ? at - 24 : 0, (at > 24 ? at - 24 : 0) + 78);
          return (
            '<a class="search-hit" href="/p/' + p.slug + '/" role="option">' +
            '<span class="hit-top"><time>' + p.date + '</time>' +
            (p.tags && p.tags.length ? '<span class="hit-tags">' + esc(p.tags.join(' · ')) + '</span>' : '') +
            '</span>' +
            '<span class="hit-title">' + mark(p.title, key ? q.trim() : '') + '</span>' +
            '<span class="hit-text">' + mark(snippet, key ? q.trim() : '') + '…</span>' +
            '</a>'
          );
        })
        .join('');
      items = Array.prototype.slice.call(list.querySelectorAll('.search-hit'));
      // 结果逐条落位，比一坨同时出现更容易扫读
      if (!reduce) {
        Array.prototype.forEach.call(items, function (el, i) {
          el.style.animation = 'hitIn .34s cubic-bezier(0.22,0.8,0.3,1) ' + Math.min(i * 22, 180) + 'ms both';
        });
      }
    };

    Array.prototype.forEach.call(document.querySelectorAll('[data-search]'), function (b) {
      b.addEventListener('click', open);
    });

    input.addEventListener('input', function () { render(input.value); });

    input.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown') { e.preventDefault(); setCursor(cursor + 1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); setCursor(cursor - 1); }
      else if (e.key === 'Enter') {
        if (cursor >= 0 && items[cursor]) window.location.href = items[cursor].getAttribute('href');
        else if (items[0]) window.location.href = items[0].getAttribute('href');
      }
    });

    panel.querySelector('.search-close').addEventListener('click', closeSearch);
    panel.addEventListener('click', function (e) { if (e.target === panel) closeSearch(); });

    document.addEventListener('keydown', function (e) {
      var k = (e.key || '').toLowerCase();
      if ((e.metaKey || e.ctrlKey) && k === 'k') { e.preventDefault(); open(); }
      else if (k === '/' && !panel.classList.contains('is-on')) {
        var tag = (document.activeElement && document.activeElement.tagName) || '';
        if (tag !== 'INPUT' && tag !== 'TEXTAREA') { e.preventDefault(); open(); }
      } else if (e.key === 'Escape' && panel.classList.contains('is-on')) {
        closeSearch();
      }
    });
  }

  /* ---- 图片载入淡入（本地缓存命中时直接显示） ---- */
  Array.prototype.forEach.call(document.querySelectorAll('img'), function (img) {
    if (img.complete && img.naturalWidth) {
      img.classList.add('is-loaded');
    } else {
      img.addEventListener('load', function () {
        img.classList.add('is-loaded');
      });
    }
  });

  /* ---- 图片没加载出来：自动重试，仍失败就给个能点的重试位，不留破图标 ---- */
  function imgBase(src) {
    return String(src || '').replace(/([?&])r=[^&]*/g, '').replace(/[?&]$/, '');
  }
  function withRetry(src, n) {
    var base = imgBase(src);
    return base + (base.indexOf('?') > -1 ? '&' : '?') + 'r=' + n;
  }
  function giveUp(img) {
    var thumb = img.parentNode && img.parentNode.classList &&
      img.parentNode.classList.contains('card-thumb') ? img.parentNode : null;
    if (thumb) {
      thumb.classList.add('is-broken');
      img.style.visibility = 'hidden';
      return;
    }
    img.style.display = 'none';
    img.removeAttribute('data-zoom');
    var host = img.parentNode;
    if (!host || host.querySelector('.img-retry')) return;
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'img-retry';
    btn.innerHTML = '<span class="img-retry-dot" aria-hidden="true"></span>' +
      '<span>图片没加载出来</span><span class="img-retry-act">点这里重试</span>';
    btn.addEventListener('click', function () {
      if (btn.parentNode) btn.parentNode.removeChild(btn);
      img.style.display = '';
      img.setAttribute('data-retry', '0');
      img.src = withRetry(img.getAttribute('src'), Date.now() % 1000000);
    });
    host.appendChild(btn);
  }
  document.addEventListener('error', function (e) {
    var img = e.target;
    if (!img || img.tagName !== 'IMG') return;
    var n = Number(img.getAttribute('data-retry') || 0);
    if (n >= 2) { giveUp(img); return; }
    img.setAttribute('data-retry', String(n + 1));
    setTimeout(function () {
      img.src = withRetry(img.getAttribute('src'), n + 1);
    }, 600 + n * 900);
  }, true);

  /* ---- 首屏数字滚动 ---- */
  var counters = document.querySelectorAll('[data-count]');
  if (counters.length) {
    if (reduce || !('IntersectionObserver' in window)) {
      Array.prototype.forEach.call(counters, function (c) {
        c.textContent = c.getAttribute('data-count');
      });
    } else {
      var runCount = function (el) {
        var target = parseInt(el.getAttribute('data-count'), 10) || 0;
        if (!target) {
          el.textContent = '0';
          return;
        }
        var t0 = 0;
        var step = function (ts) {
          if (!t0) t0 = ts;
          var k = Math.min(1, (ts - t0) / 820);
          var e = 1 - Math.pow(1 - k, 3);
          el.textContent = String(Math.round(target * e));
          if (k < 1) requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      };
      var co = new IntersectionObserver(function (list) {
        list.forEach(function (en) {
          if (en.isIntersecting) {
            runCount(en.target);
            co.unobserve(en.target);
          }
        });
      }, { threshold: 0.5 });
      Array.prototype.forEach.call(counters, function (c) {
        co.observe(c);
      });
    }
  }

  /* ---- 封面随滚动轻微位移（视差） ---- */
  var parallax = document.querySelectorAll('[data-para]');
  if (parallax.length && !reduce) {
    var ticking = false;
    var shift = function () {
      ticking = false;
      var vh = window.innerHeight || 800;
      Array.prototype.forEach.call(parallax, function (el) {
        var r = el.getBoundingClientRect();
        if (r.bottom < -200 || r.top > vh + 200) return;
        var k = (r.top + r.height / 2 - vh / 2) / vh;
        var amt = parseFloat(el.getAttribute('data-para')) || 0.08;
        el.style.setProperty('--py', (k * amt * 140).toFixed(1) + 'px');
      });
    };
    var onScroll = function () {
      if (!ticking) {
        ticking = true;
        requestAnimationFrame(shift);
      }
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    shift();
  }

  /* ---- 复制地址按钮（订阅页） ---- */
  Array.prototype.forEach.call(document.querySelectorAll('[data-copy-text]'), function (btn) {
    btn.addEventListener('click', function () {
      var text = btn.getAttribute('data-copy-text') || '';
      var label = btn.textContent;
      var done = function () {
        btn.textContent = '已复制';
        btn.classList.add('is-done');
        setTimeout(function () {
          btn.textContent = label;
          btn.classList.remove('is-done');
        }, 1600);
      };
      var fallback = function () {
        var ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        try {
          document.execCommand('copy');
          done();
        } catch (err) {}
        document.body.removeChild(ta);
      };
      if (navigator.clipboard && window.isSecureContext) {
        navigator.clipboard.writeText(text).then(done, fallback);
      } else {
        fallback();
      }
    });
  });
}

/* ------------------------------------------------------------
   布局
   ------------------------------------------------------------ */
function layout(opts) {
  const { site, title, description, body, active = '', pageClass = '', showProgress = false } = opts;
  const fullTitle = title ? `${title} · ${site.title}` : site.title;
  const desc = description || site.subtitle || site.description || '';
  const base = (site.url || '').replace(/\/$/, '');
  const canonical = opts.canonical && base ? `${base}${opts.canonical}` : '';
  const ogImage = opts.image
    ? /^https?:/i.test(opts.image)
      ? opts.image
      : base
        ? `${base}${opts.image}`
        : ''
    : site.cover
      ? base
        ? `${base}${site.cover}`
        : ''
      : '';

  const ld =
    pageClass === 'is-post' && opts.post
      ? `<script type="application/ld+json">${JSON.stringify({
          '@context': 'https://schema.org',
          '@type': 'BlogPosting',
          headline: opts.post.title,
          datePublished: isoDate(opts.post.date),
          dateModified: isoDate(opts.post.date),
          description: desc,
          image: ogImage || undefined,
          author: { '@type': 'Person', name: site.author || site.title },
          publisher: { '@type': 'Organization', name: site.title },
          mainEntityOfPage: canonical || undefined,
          inLanguage: 'zh-CN',
        })
          .replace(/</g, '\\u003c')
          .replace(/>/g, '\\u003e')}</script>`
      : '';

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${escapeHtml(fullTitle)}</title>
<meta name="description" content="${escapeHtml(desc)}">
${site.author ? `<meta name="author" content="${escapeHtml(site.author)}">` : ''}
<meta name="theme-color" content="#fbfaf7" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#0e100f" media="(prefers-color-scheme: dark)">
<meta name="color-scheme" content="light dark">
${canonical ? `<link rel="canonical" href="${escapeHtml(canonical)}">` : ''}
<meta property="og:site_name" content="${escapeHtml(site.title)}">
<meta property="og:title" content="${escapeHtml(fullTitle)}">
<meta property="og:description" content="${escapeHtml(desc)}">
<meta property="og:type" content="${pageClass === 'is-post' ? 'article' : 'website'}">
${canonical ? `<meta property="og:url" content="${escapeHtml(canonical)}">` : ''}
${ogImage ? `<meta property="og:image" content="${escapeHtml(ogImage)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:image" content="${escapeHtml(ogImage)}">` : '<meta name="twitter:card" content="summary">'}
${pageClass === 'is-post' && opts.post ? `<meta property="article:published_time" content="${isoDate(opts.post.date)}">` : ''}
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/favicon.svg">
<link rel="stylesheet" href="/assets/style.css?v=${ASSET_VER}">
<link rel="sitemap" type="application/xml" href="/sitemap.xml">
${ld}
<script>
(function(){try{var t=localStorage.getItem('theme');if(t)document.documentElement.setAttribute('data-theme',t);}catch(e){}})();
</script>
</head>
<body class="${pageClass}">
<a class="skip-link" href="#main">跳到正文</a>
${showProgress ? '<div class="progress-bar" aria-hidden="true"><i></i></div>' : ''}

<header class="site-header">
  <div class="header-inner">
    <a class="brand" href="/">
      <span class="brand-dot" aria-hidden="true"></span>
      <span class="brand-text">${escapeHtml(site.title)}</span>
    </a>
    <nav class="nav" aria-label="主导航">
      <a href="/"${active === 'home' ? ' class="is-active" aria-current="page"' : ''}>首页</a>
      <a href="/archive/"${active === 'archive' ? ' class="is-active" aria-current="page"' : ''}>归档</a>
      <a href="/tags/"${active === 'tags' ? ' class="is-active" aria-current="page"' : ''}>标签</a>
      ${site.aboutEnabled ? `<a href="/about/"${active === 'about' ? ' class="is-active" aria-current="page"' : ''}>关于</a>` : ''}
    </nav>
    <div class="actions">
      <button class="icon-btn" type="button" data-search aria-label="搜索文章" title="搜索（Ctrl / ⌘ + K）">
        <svg viewBox="0 0 24 24" width="17" height="17" fill="none" aria-hidden="true"><circle cx="11" cy="11" r="6.5" stroke="currentColor" stroke-width="1.7"/><path d="m16.2 16.2 4 4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>
      </button>
      <button class="icon-btn theme-toggle" type="button" aria-label="切换深浅色" aria-pressed="false" title="切换深浅色">
        <svg viewBox="0 0 24 24" width="17" height="17" fill="none" aria-hidden="true"><circle class="sun" cx="12" cy="12" r="4.2" stroke="currentColor" stroke-width="1.7"/><g class="sun" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M12 2.6v2M12 19.4v2M2.6 12h2M19.4 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M18.7 5.3l-1.4 1.4M6.7 17.3l-1.4 1.4"/></g><path class="moon" d="M20.5 14.8A8.6 8.6 0 0 1 9.2 3.5a8.6 8.6 0 1 0 11.3 11.3Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>
      </button>
    </div>
  </div>
</header>

<main id="main">
${body}
</main>

<footer class="site-footer">
  <div class="footer-inner">
    <p class="footer-line">${site.footer ? escapeHtml(site.footer) : `© ${new Date().getFullYear()} ${escapeHtml(site.author || site.title)}`}</p>
  </div>
</footer>

<button class="to-top" type="button" aria-label="回到顶部">
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" aria-hidden="true"><path d="M12 19V5m0 0-6 6m6-6 6 6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>
</button>

<div class="search-panel" role="dialog" aria-modal="true" aria-label="搜索">
  <div class="search-box">
    <div class="search-field">
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" aria-hidden="true"><circle cx="11" cy="11" r="6.5" stroke="currentColor" stroke-width="1.7"/><path d="m16.2 16.2 4 4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>
      <input type="search" placeholder="搜索标题、标签或正文…" autocomplete="off" spellcheck="false" aria-label="搜索关键词">
      <button class="search-close" type="button" aria-label="关闭搜索">Esc</button>
    </div>
    <p class="search-hint">↑ ↓ 选择 · Enter 打开 · Esc 关闭</p>
    <div class="search-results" role="listbox" aria-label="搜索结果" aria-live="polite"></div>
  </div>
</div>

<div class="lightbox" role="dialog" aria-modal="true" aria-label="查看大图">
  <button class="lightbox-close" type="button" aria-label="关闭">×</button>
  <img alt="">
</div>

<script src="/assets/site.js?v=${ASSET_VER}" defer></script>
</body>
</html>`;
}

/* ------------------------------------------------------------
   首页
   ------------------------------------------------------------ */
function homePage({ site, posts, tags }) {
  const latest = posts[0];
  const portrait = Boolean(site.coverW && site.coverH && site.coverH > site.coverW);
  const heroFigure = site.cover
    ? `    <figure class="hero-figure${portrait ? ' is-portrait' : ''}"${site.coverW ? ` style="aspect-ratio:${site.coverW} / ${site.coverH}"` : ''}>
      <img src="${escapeHtml(site.cover)}" alt="${escapeHtml(site.title)}" data-zoom
           loading="eager" decoding="async"${site.coverW ? ` width="${site.coverW}" height="${site.coverH}"` : ' width="1200" height="900"'}>
    </figure>`
    : '';

  const hero = `  <section class="hero${site.cover ? ' has-cover' : ''}">
    <div class="hero-body">
      <p class="hero-eyebrow" data-reveal style="--d:0ms">${latest ? longDate(latest.date) : '还没有文章'}</p>
      <h1 class="hero-title" data-reveal style="--d:70ms">${escapeHtml(site.title)}</h1>
      ${site.subtitle ? `<p class="hero-sub" data-reveal style="--d:140ms">${escapeHtml(site.subtitle)}</p>` : ''}
    </div>
${heroFigure}
  </section>`;

  const list = posts.length
    ? posts
        .map((p, idx) => {
          const excerpt = p.description || stripMarkdown(p.body, 96);
          const tagHtml = (p.tagLinks || [])
            .map((t) => `<a class="tag" href="/tags/${encodeURIComponent(t.slug)}/">${escapeHtml(t.name)}</a>`)
            .join('');
          // 缩略图统一比例：横图 4:3、竖图 3:4，列表看起来齐整，卡片不会被长图带高
          const shape = p.coverH && p.coverW ? (p.coverH > p.coverW ? ' is-portrait' : ' is-landscape') : '';
          const thumb = p.cover
            ? `<a class="card-thumb${shape}" href="/p/${encodeURIComponent(p.slug)}/" tabindex="-1" aria-hidden="true"><img src="${escapeHtml(p.cover)}" alt="" loading="lazy" decoding="async"></a>`
            : '';
          const lead = idx === 0 ? ' post-card--lead' : '';
          const mins = p.minutes >= 3 ? `<span class="card-dot" aria-hidden="true"></span><span>${p.minutes} 分钟</span>` : '';
          return `    <article class="post-card${thumb ? ' has-thumb' : ''}${lead}" data-reveal style="--d:${Math.min(idx * 60, 360)}ms">
      <div class="card-main">
        <div class="card-top">
          <time datetime="${fmtDate(p.date)}">${longDate(p.date)}</time>${mins}
        </div>
        <h2 class="card-title"><a href="/p/${encodeURIComponent(p.slug)}/">${escapeHtml(p.title)}</a></h2>
        ${excerpt ? `<p class="card-excerpt">${escapeHtml(excerpt)}</p>` : ''}
        ${tagHtml ? `<div class="card-foot"><div class="card-tags">${tagHtml}</div></div>` : ''}
      </div>
      ${thumb}
    </article>`;
        })
        .join('\n')
    : `    <p class="empty">这里还没有文章。打开 <a href="/admin/">写作后台</a> 写第一篇吧。</p>`;

  return `${hero}
  <section class="post-list" aria-label="文章列表">
${list}
  </section>`;
}

/* ------------------------------------------------------------
   文章页
   ------------------------------------------------------------ */
function postPage({ post, html, toc, prev, next, related }) {
  const tagHtml = (post.tagLinks || [])
    .map((t) => `<a class="tag" href="/tags/${encodeURIComponent(t.slug)}/">${escapeHtml(t.name)}</a>`)
    .join('');

  const tocHtml =
    toc.length > 2
      ? `      <aside class="toc" aria-label="文章目录">
        <div class="toc-inner">
          <p class="toc-head">目录</p>
          <ol class="toc-list">
${toc.map((t) => `            <li class="lv${t.level}"><a href="#${t.id}">${escapeHtml(t.text)}</a></li>`).join('\n')}
          </ol>
        </div>
      </aside>`
      : '';

  const navHtml =
    prev || next
      ? `    <nav class="post-nav" aria-label="上下篇">
${prev ? `      <a class="nav-prev" href="/p/${encodeURIComponent(prev.slug)}/"><span class="nav-label">上一篇</span><span class="nav-title">${escapeHtml(prev.title)}</span></a>` : '<span></span>'}
${next ? `      <a class="nav-next" href="/p/${encodeURIComponent(next.slug)}/"><span class="nav-label">下一篇</span><span class="nav-title">${escapeHtml(next.title)}</span></a>` : '<span></span>'}
    </nav>`
      : '';

  const relatedHtml = related.length
    ? `    <section class="related" aria-label="相关文章">
      <h2 class="related-head">相关文章</h2>
      <div class="related-list">
${related
  .map(
    (r) => `        <a class="related-item" href="/p/${encodeURIComponent(r.slug)}/">
          <time datetime="${fmtDate(r.date)}">${fmtDate(r.date)}</time>
          <span>${escapeHtml(r.title)}</span>
        </a>`
  )
  .join('\n')}
      </div>
    </section>`
    : '';

  return `  <article class="post">
    <header class="post-header">
      <div class="post-meta" data-reveal style="--d:0ms">
        <time datetime="${fmtDate(post.date)}">${longDate(post.date)}</time>${post.minutes >= 3 ? `<span class="card-dot" aria-hidden="true"></span><span>${post.minutes} 分钟读完</span>` : ''}
      </div>
      <h1 class="post-title" data-reveal style="--d:60ms">${escapeHtml(post.title)}</h1>
      ${tagHtml ? `<div class="post-tags" data-reveal style="--d:120ms">${tagHtml}</div>` : ''}
    </header>
    ${post.cover ? `<figure class="post-cover" data-reveal style="--d:160ms${post.coverW ? `;aspect-ratio:${post.coverW} / ${post.coverH}` : ''}"><img src="${escapeHtml(post.cover)}" alt="${escapeHtml(post.title)}" loading="eager" decoding="async" data-zoom></figure>` : ''}
    <div class="post-grid">
      <div class="post-body">
${html}
      </div>
${tocHtml}
    </div>
    <footer class="post-footer">
      <button class="copy-link" type="button" data-copy-link>复制本文链接</button>
${navHtml}
${relatedHtml}
    </footer>
  </article>`;
}

/* ------------------------------------------------------------
   单页（关于）
   ------------------------------------------------------------ */
function aboutPage({ page, html }) {
  return `  <article class="post post--page">
    <header class="post-header">
      <h1 class="post-title" data-reveal style="--d:0ms">${escapeHtml(page.title)}</h1>
    </header>
    <div class="post-grid">
      <div class="post-body">
${html}
      </div>
    </div>
  </article>`;
}

/* ------------------------------------------------------------
   标签总览 / 单标签
   ------------------------------------------------------------ */
function tagsPage({ tags, total }) {
  const items = tags
    .map(
      (t, i) => `      <a class="tag-card" href="/tags/${encodeURIComponent(t.slug)}/" data-reveal style="--d:${Math.min(i * 40, 300)}ms">
        <span class="tag-name">${escapeHtml(t.name)}</span>
        <span class="tag-count">${t.count}</span>
      </a>`
    )
    .join('\n');

  return `  <section class="page-head">
    <p class="page-eyebrow" data-reveal>共 ${tags.length} 个标签 · ${total} 篇文章</p>
    <h1 class="page-title" data-reveal style="--d:60ms">标签</h1>
  </section>
  <section class="tag-grid">
${items || '    <p class="empty">还没有标签。</p>'}
  </section>`;
}

function tagPage({ tag, posts }) {
  const list = posts
    .map(
      (p, i) => `    <a class="line-item" href="/p/${encodeURIComponent(p.slug)}/" data-reveal style="--d:${Math.min(i * 50, 300)}ms">
      <time datetime="${fmtDate(p.date)}">${fmtDate(p.date)}</time>
      <span class="line-title">${escapeHtml(p.title)}</span>
      <span class="line-more" aria-hidden="true">→</span>
    </a>`
    )
    .join('\n');

  return `  <section class="page-head">
    <p class="page-eyebrow" data-reveal><a href="/tags/">全部标签</a></p>
    <h1 class="page-title" data-reveal style="--d:60ms">#${escapeHtml(tag)}</h1>
    <p class="page-sub" data-reveal style="--d:120ms">共 ${posts.length} 篇</p>
  </section>
  <section class="line-list">
${list || '    <p class="empty">这个标签下还没有文章。</p>'}
  </section>`;
}

/* ------------------------------------------------------------
   归档
   ------------------------------------------------------------ */
function archivePage({ groups, total }) {
  const body = groups
    .map(
      (g) => `    <section class="archive-group">
      <h2 class="archive-year">${g.year}<span>${g.posts.length} 篇</span></h2>
      <div class="line-list">
${g.posts
  .map(
    (p) => `        <a class="line-item" href="/p/${encodeURIComponent(p.slug)}/">
          <time datetime="${fmtDate(p.date)}">${fmtDate(p.date).slice(5)}</time>
          <span class="line-title">${escapeHtml(p.title)}</span>
          <span class="line-more" aria-hidden="true">→</span>
        </a>`
  )
  .join('\n')}
      </div>
    </section>`
    )
    .join('\n');

  return `  <section class="page-head">
    <p class="page-eyebrow" data-reveal>时间线 · ${total} 篇</p>
    <h1 class="page-title" data-reveal style="--d:60ms">归档</h1>
  </section>
${body || '  <p class="empty">还没有文章。</p>'}`;
}

/* ------------------------------------------------------------
   404
   ------------------------------------------------------------ */
function notFoundPage() {
  return `  <section class="notfound">
    <p class="nf-code" data-reveal>404</p>
    <h1 class="nf-title" data-reveal style="--d:80ms">没有这个页面</h1>
    <p class="nf-text" data-reveal style="--d:160ms">链接可能失效了，或者文章已经删掉。</p>
    <p class="nf-actions" data-reveal style="--d:240ms">
      <a class="btn" href="/">回到首页</a>
      <button class="btn btn-ghost" type="button" data-search>搜索一下</button>
    </p>
  </section>`;
}

/* ------------------------------------------------------------
   sitemap / robots
   ------------------------------------------------------------ */
function sitemap({ site, posts, tags }) {
  const base = (site.url || '').replace(/\/$/, '');
  const urls = [`${base}/`, `${base}/archive/`, `${base}/tags/`];
  if (site.aboutEnabled) urls.push(`${base}/about/`);
  posts.forEach((p) =>
    urls.push([`${base}/p/${encodeURIComponent(p.slug)}/`, fmtDate(p.date)])
  );
  tags.forEach((t) => urls.push(`${base}/tags/${encodeURIComponent(t.slug)}/`));

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls
  .map((u) =>
    Array.isArray(u)
      ? `  <url><loc>${u[0]}</loc>${u[1] ? `<lastmod>${u[1]}</lastmod>` : ''}</url>`
      : `  <url><loc>${u}</loc></url>`
  )
  .join('\n')}
</urlset>`;
}

function robotsTxt(site) {
  const base = (site.url || '').replace(/\/$/, '');
  return `User-agent: *
Allow: /
Disallow: /admin/

${base ? `Sitemap: ${base}/sitemap.xml` : ''}
`.trimStart();
}

/* ------------------------------------------------------------
   写作后台页面（/admin/）
   ------------------------------------------------------------ */
function adminHtml(cmsVer) {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex, nofollow">
<meta name="color-scheme" content="light dark">
<title>写文章</title>
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<style>
  :root { --bg: #fbfaf7; --fg: #857e73; --line: #e8e3d9; --accent: #a8532f; }
  @media (prefers-color-scheme: dark) {
    :root { --bg: #0e100f; --fg: #8b938c; --line: #262b28; --accent: #e2946a; }
  }
  html, body { margin: 0; height: 100%; background: var(--bg); }
  #boot {
    display: flex; flex-direction: column; gap: 12px; align-items: center; justify-content: center;
    height: 100%; padding: 24px; text-align: center;
    font-family: -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif;
    color: var(--fg); font-size: 14px; letter-spacing: .02em;
  }
  #boot small { font-size: 12px; opacity: .72; line-height: 1.7; }
  #boot a { color: var(--accent); }
  .spin {
    width: 22px; height: 22px; border: 2px solid var(--line); border-top-color: var(--accent);
    border-radius: 50%; animation: sp .8s linear infinite;
  }
  @keyframes sp { to { transform: rotate(360deg); } }
  .err { color: #b4453a; font-size: 13px; max-width: 30em; line-height: 1.8; }
  @media (prefers-reduced-motion: reduce) { .spin { animation: none; } }
</style>
</head>
<body>
<div id="boot">
  <div class="spin"></div>
  <span id="boot-msg">正在加载编辑器…</span>
  <small id="boot-tip">首次打开需要十几秒，之后会快很多</small>
</div>
<script>
  (function () {
    var msg = document.getElementById('boot-msg');
    var tip = document.getElementById('boot-tip');
    var boot = document.getElementById('boot');
    window.__cmsBoot = function (text) {
      if (!msg) return;
      msg.className = 'err';
      msg.textContent = text;
      if (tip) tip.innerHTML = '检查一下网络，或者<a href="/admin/">点这里重新加载</a>。';
    };
    setTimeout(function () {
      if (boot && document.getElementById('boot')) {
        if (tip) tip.textContent = '网络似乎有点慢，再等一会儿…';
      }
    }, 12000);
    // 首次进后台提示一次删除入口，之后不再打扰
    window.__cmsTip = function () {
      try {
        if (localStorage.getItem('cms-tip-del')) return;
        localStorage.setItem('cms-tip-del', '1');
      } catch (e) {
        return;
      }
      var d = document.createElement('div');
      d.textContent = '删除文章：点开文章，右上角 ⋯ → Delete';
      d.style.cssText =
        'position:fixed;left:50%;transform:translateX(-50%);bottom:22px;z-index:9999;' +
        'background:#1a1a18;color:#fbfaf7;font:13px/1.6 -apple-system,"PingFang SC",sans-serif;' +
        'padding:10px 16px;border-radius:8px;opacity:0;transition:opacity .3s;max-width:88vw;text-align:center';
      document.body.appendChild(d);
      requestAnimationFrame(function () { d.style.opacity = '1'; });
      setTimeout(function () {
        d.style.opacity = '0';
        setTimeout(function () { d.remove(); }, 400);
      }, 7000);
    };
  })();
</script>
<script src="./sveltia-cms.js?v=${cmsVer}"
  onload="setTimeout(function(){var b=document.getElementById('boot');if(b)b.remove();if(window.__cmsTip)setTimeout(window.__cmsTip,1800);},1600)"
  onerror="window.__cmsBoot && window.__cmsBoot('编辑器加载失败')"></script>
<noscript><p style="text-align:center;padding:40px 20px">需要开启 JavaScript 才能使用写作后台。</p></noscript>
</body>
</html>`;
}

/* ------------------------------------------------------------
   写作后台配置（构建时写入 dist/admin/config.yml）
   ------------------------------------------------------------ */
const CONFIG_YML = `# 写作后台配置（构建时自动生成，仓库里这份不用改）
backend:
  name: github
  repo: __REPO__
  branch: main
  auth_methods:
    - token
  commit_messages:
    create: '新增文章：{{slug}}'
    update: '更新内容：{{slug}}'
    delete: '删除文章：{{slug}}'
    uploadMedia: '上传图片：{{path}}'
    deleteMedia: '删除图片：{{path}}'

media_folder: public/images
public_folder: /images

collections:
  - name: posts
    label: 文章
    label_singular: 一篇文章
    folder: content/posts
    extension: md
    format: frontmatter
    create: true
    delete: true
    description: 点开一篇文章，右上角「⋯」里有 Delete——那是真的删文件，不是隐藏。
    slug: '{{year}}-{{month}}-{{day}}-{{slug}}'
    identifier_field: title
    summary: '{{title}}'
    sortable_fields:
      - date
      - title
    fields:
      - { label: 标题, name: title, widget: string }
      - label: 日期
        name: date
        widget: datetime
        date_format: 'YYYY-MM-DD'
        time_format: false
        picker_utc: true
      - label: 摘要
        name: description
        widget: text
        required: false
        hint: 一两句话，显示在首页列表里。留空会自动截取正文开头
      - label: 标签
        name: tags
        widget: list
        required: false
        default: []
        hint: 每行一个。标签会自动生成单独的分类页
        field: { label: 标签, name: tag, widget: string }
      - label: 封面图
        name: cover
        widget: image
        required: false
        choose_url: true
        hint: 选一张图，会显示在首页列表和文章顶部。只在「资源」里上传不会自动出现，得在这里选一下
      - label: 自定义网址
        name: slug
        widget: string
        required: false
        hint: 留空即可。想网址好看就填英文，例如 hello-world
      - label: 草稿
        name: draft
        widget: boolean
        required: false
        default: false
        hint: 打开后这篇文章不会出现在网站上
      - label: 正文
        name: body
        widget: markdown
        hint: 插图用工具栏的图片按钮，或直接把图片拖进正文框

  - name: pages
    label: 页面
    files:
      - name: about
        label: 关于
        file: content/pages/about.md
        fields:
          - { label: 标题, name: title, widget: string }
          - { label: 正文, name: body, widget: markdown }

  - name: settings
    label: 站点设置
    files:
      - name: site
        label: 基本信息
        file: content/site.json
        format: json
        fields:
          - { label: 博客名称, name: title, widget: string, hint: 显示在浏览器标签和网站顶部 }
          - { label: 副标题, name: subtitle, widget: string, required: false, hint: 首页大标题下面那一行小字 }
          - { label: 网站描述, name: description, widget: text, required: false, hint: 给搜索引擎看的简介 }
          - { label: 作者, name: author, widget: string, required: false }
          - { label: 网站地址, name: url, widget: string, required: false, hint: '例如 https://my-blog.orkestr.run（结尾不要带斜杠）' }
          - { label: 页脚文字, name: footer, widget: string, required: false, hint: 显示在每页最底部 }
          - { label: 首页大图, name: cover, widget: image, required: false, choose_url: true, hint: 显示在首页标题旁边；分享到微信时也当缩略图，可留空 }
`;

/* ------------------------------------------------------------
   运行时服务器（构建时生成 server.mjs）
   目标：零依赖、gzip/br、ETag、长缓存、异常不崩
   ------------------------------------------------------------ */
const SERVER_SRC = `import { createServer } from 'node:http';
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

const COMPRESSIBLE = /^(text\\/|application\\/(json|xml|javascript)|image\\/svg)/;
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
  if (u.indexOf('\\u0000') > -1) return null;
  let rel = path.normalize(u).replace(/^[\\\\/]+/, '');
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
  if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\\r\\n\\r\\n');
});

server.on('error', (err) => {
  console.error('服务器启动失败：', err && err.message);
});

server.listen(PORT, '0.0.0.0', () => {
  console.log('站点已启动，监听端口 ' + PORT);
});
`;

/* ---------------- 工具 ---------------- */

function unquote(v) {
  const s = v.trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1).replace(/\\"/g, '"').replace(/\\n/g, '\n');
  }
  return s;
}

/** 解析 frontmatter：支持引号、块标量、块列表与 [a, b] 行内列表 */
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
      const val = kv[2];
      if (/^[|>][-+]?$/.test(val.trim())) {
        const block = [];
        while (i + 1 < lines.length && (/^\s+\S/.test(lines[i + 1]) || /^\s*$/.test(lines[i + 1]))) {
          block.push(lines[++i].replace(/^\s+/, ''));
        }
        data[key] = block.join(val.trim().startsWith('>') ? ' ' : '\n').trim();
        continue;
      }
      const flow = /^\[(.*)\]$/.exec(val.trim());
      if (flow) {
        data[key] = flow[1]
          .split(',')
          .map((s) => unquote(s.trim()))
          .filter(Boolean);
        continue;
      }
      data[key] = val.trim() === '' ? '' : unquote(val);
      continue;
    }

    const li = /^\s*-\s+(.*)$/.exec(line);
    if (li && key) {
      if (!Array.isArray(data[key])) data[key] = data[key] ? [data[key]] : [];
      data[key].push(unquote(li[1]));
    }
  }

  return { data, body: text.slice(m[0].length) };
}

/** 网址友好的 slug：保留中英文与数字 */
function toSlug(input, fallback = 'untitled') {
  const s = String(input || '').trim().toLowerCase();
  if (!s) return fallback;
  const cleaned = s
    .replace(/['"“”‘’]/g, '')
    .replace(/[\s_/\\]+/g, '-')
    .replace(/[^\p{L}\p{N}-]+/gu, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || fallback;
}

function normTags(v) {
  if (!v) return [];
  const list = Array.isArray(v) ? v : String(v).split(/[,，、]/);
  return [...new Set(list.map((t) => String(t).trim()).filter(Boolean))];
}

async function readJson(p, fallback) {
  try {
    return JSON.parse(await readFile(p, 'utf8'));
  } catch {
    return fallback;
  }
}

/* ---------------- 图片尺寸 ----------------
   缩略图如果一律按 4:3 或 16:9 裁，竖图就只剩中间一条。
   这里读出真实宽高，交给模板写进 aspect-ratio，图片就能完整显示。 */
function imageSize(buf) {
  try {
    if (buf.length > 24 && buf.readUInt32BE(0) === 0x89504e47) {
      return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
    }
    if (buf.length > 10 && buf.slice(0, 3).toString() === 'GIF') {
      return { w: buf.readUInt16LE(6), h: buf.readUInt16LE(8) };
    }
    if (buf.length > 30 && buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP') {
      const fmt = buf.slice(12, 16).toString();
      if (fmt === 'VP8X') return { w: buf.readUIntLE(24, 3) + 1, h: buf.readUIntLE(27, 3) + 1 };
      if (fmt === 'VP8 ') return { w: buf.readUInt16LE(26) & 0x3fff, h: buf.readUInt16LE(28) & 0x3fff };
      if (fmt === 'VP8L') {
        const b = buf.readUInt32LE(21);
        return { w: (b & 0x3fff) + 1, h: ((b >> 14) & 0x3fff) + 1 };
      }
    }
    if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8) {
      let i = 2;
      while (i < buf.length - 9) {
        if (buf[i] !== 0xff) { i++; continue; }
        const m = buf[i + 1];
        if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
          return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
        }
        if (m === 0xd8 || m === 0xd9 || (m >= 0xd0 && m <= 0xd7) || m === 0x01) { i += 2; continue; }
        i += 2 + buf.readUInt16BE(i + 2);
      }
    }
  } catch (e) {
    /* 读不出来就算了，模板会退回 4:3 */
  }
  return null;
}

/* ---------------- 图片：压缩 + 版本号 ---------------- */

/**
 * 图片一改内容，URL 上的 ?v= 就跟着变。
 * 否则浏览器会把旧图/加载失败的响应缓存 30 天，换了图也看不见。
 */
let IMG_VER = new Map();
const IMG_MAX_W = 1600;
const IMG_MAX_BYTES = 260 * 1024;

function imageTool() {
  const cands = [
    ['vips', ['--version']],
    ['magick', ['-version']],
    ['convert', ['-version']],
  ];
  for (const [bin, args] of cands) {
    try {
      const r = spawnSync(bin, args, { stdio: 'ignore', timeout: 8000 });
      if (r && r.status === 0) return bin;
    } catch (e) {
      /* 没装就算了 */
    }
  }
  return null;
}

/** 把 src 缩到 width 宽（只缩不放），顺带重新编码压缩 */
function shrinkImage(tool, src, out, width) {
  let args;
  if (tool === 'vips') {
    args = ['thumbnail', src, out, String(width), '--height', '100000', '--size', 'down', '--Q', '80', '--strip'];
  } else if (tool === 'magick') {
    args = [src, '-resize', width + 'x>', '-strip', '-quality', '80', '-interlace', 'Plane', out];
  } else {
    args = [src, '-resize', width + 'x>', '-strip', '-quality', '80', '-interlace', 'Plane', out];
  }
  const r = spawnSync(tool, args, { stdio: 'ignore', timeout: 120000 });
  return r && r.status === 0;
}

/**
 * 复制 public 之后调用：把 dist 里过大的图缩到手机够用的尺寸，
 * 并给每张图算内容指纹，供模板拼 ?v=。
 */
async function optimizeImages() {
  const ver = new Map();
  const dir = path.join(DIST, 'images');
  if (!existsSync(dir)) return ver;

  const tool = imageTool();
  const files = [];
  const walk = async (d) => {
    const list = await readdir(d, { withFileTypes: true }).catch(() => []);
    for (const ent of list) {
      const full = path.join(d, ent.name);
      if (ent.isDirectory()) await walk(full);
      else if (/\.(jpe?g|png|webp)$/i.test(ent.name)) files.push(full);
    }
  };
  await walk(dir);

  let saved = 0;
  let count = 0;
  for (const full of files) {
    const rel = '/' + path.relative(DIST, full).split(path.sep).join('/');
    let buf = await readFile(full);
    const dim = imageSize(buf);
    const ext = path.extname(full).toLowerCase();
    const tooBig = buf.length > IMG_MAX_BYTES;
    const tooWide = dim && dim.w > IMG_MAX_W;
    if (tool && (tooBig || tooWide)) {
      const tmp = full + '.opt' + ext;
      const targetW = Math.max(1, Math.min(dim ? dim.w : IMG_MAX_W, IMG_MAX_W));
      try {
        if (shrinkImage(tool, full, tmp, targetW) && existsSync(tmp)) {
          const nb = await readFile(tmp);
          // 只有确实变小才替换，避免越压越大
          if (nb.length > 0 && nb.length < buf.length) {
            await writeFile(full, nb);
            saved += buf.length - nb.length;
            count++;
            buf = nb;
          }
          await rm(tmp, { force: true });
        }
      } catch (e) {
        /* 单张失败不影响构建 */
      }
    }
    ver.set(rel, createHash('sha1').update(buf).digest('hex').slice(0, 8));
  }

  if (count) {
    console.log(`· 图片自动压缩：${count} 张，共省下 ${(saved / 1024 / 1024).toFixed(1)}MB（手机打开更快）`);
  } else if (!tool) {
    console.log('· 提示：构建环境没有 vips / ImageMagick，图片按原样输出');
  }
  return ver;
}

/** 给页面里所有 /images/ 的 src 加上内容指纹 */
function versionImages(html) {
  if (!IMG_VER.size) return html;
  return html.replace(/(\ssrc=")(\/images\/[^"?#]+)(")/g, (m, a, url, b) => {
    const v = IMG_VER.get(url);
    return v ? a + url + '?v=' + v + b : m;
  });
}

async function withSize(target, key) {
  if (!target || !target[key] || !String(target[key]).startsWith('/')) return;
  const rel = String(target[key]).replace(/^\//, '');
  // 优先读 dist 里已经压过的图，尺寸才和实际上线的一致
  const full = [path.join(DIST, rel), path.join(ROOT, 'public', rel)].find((f) => existsSync(f));
  if (!full) return;
  try {
    const dim = imageSize(await readFile(full));
    if (dim && dim.w > 0 && dim.h > 0) {
      target[key + 'W'] = dim.w;
      target[key + 'H'] = dim.h;
    }
  } catch (e) {
    /* 忽略 */
  }
}

/* ---------------- 内容读取 ---------------- */

async function readPosts() {
  const dir = path.join(ROOT, 'content/posts');
  if (!existsSync(dir)) return [];
  const files = (await readdir(dir)).filter((f) => f.endsWith('.md'));
  const posts = [];
  const slugSeen = new Map();

  for (const file of files) {
    let raw = '';
    try {
      raw = await readFile(path.join(dir, file), 'utf8');
    } catch {
      continue;
    }
    const { data, body } = parseFrontmatter(raw);
    if (String(data.draft).toLowerCase() === 'true') continue;

    const fileSlug = file.replace(/\.md$/, '');
    let slug = toSlug(data.slug || data.url, toSlug(fileSlug, 'post'));
    const n = slugSeen.get(slug) || 0;
    slugSeen.set(slug, n + 1);
    if (n) slug = `${slug}-${n + 1}`;

    posts.push({
      slug,
      title: data.title || fileSlug,
      date: data.date || data.published || new Date().toISOString(),
      description: data.description || data.summary || '',
      cover: data.cover || data.image || '',
      tags: normTags(data.tags),
      tagLinks: [],
      body,
      minutes: readingTime(body),
    });
  }

  posts.sort((a, b) => {
    const ta = parseDate(a.date);
    const tb = parseDate(b.date);
    return (tb ? tb.getTime() : 0) - (ta ? ta.getTime() : 0);
  });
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

/** 找出体积过大的图片，构建时提醒（手机拍的图常有 3-5MB） */
async function bigImages(dir, limit = 400 * 1024) {
  const out = [];
  const walk = async (d) => {
    let list = [];
    try {
      list = await readdir(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of list) {
      const full = path.join(d, ent.name);
      if (ent.isDirectory()) {
        await walk(full);
        continue;
      }
      if (!/\.(png|jpe?g|webp|gif)$/i.test(ent.name)) continue;
      try {
        const s = await stat(full);
        if (s.size > limit) out.push([path.relative(ROOT, full), s.size]);
      } catch {
        /* 忽略 */
      }
    }
  };
  await walk(dir);
  return out;
}

/* ---------------- 主流程 ---------------- */

async function main() {
  const t0 = Date.now();

  await prepareRepo();

  await rm(DIST, { recursive: true, force: true });
  await mkdir(DIST, { recursive: true });

  /* ---- 先把静态资源搬进 dist，再做图片压缩与版本号 ---- */
  const publicDir = path.join(ROOT, 'public');
  if (existsSync(publicDir)) {
    await cp(publicDir, DIST, { recursive: true });
  }
  IMG_VER = await optimizeImages();

  const cfg = await readJson(path.join(ROOT, 'content/site.json'), {});
  const about = await readAbout();

  const site = {
    title: cfg.title || '我的博客',
    subtitle: cfg.subtitle || '',
    description: cfg.description || '',
    author: cfg.author || '',
    footer: cfg.footer || '',
    cover: cfg.cover || '',
    url: (cfg.url || process.env.SITE_URL || '').replace(/\/$/, ''),
    aboutEnabled: Boolean(about),
  };

  const posts = await readPosts();

  /* ---- 封面图缺失时直接忽略，避免页面上出现破图 ---- */
  const missing = [];
  for (const p of posts) {
    if (!p.cover || !p.cover.startsWith('/')) continue;
    if (!existsSync(path.join(ROOT, 'public', p.cover.replace(/^\//, '')))) {
      missing.push(`${p.title} → ${p.cover}`);
      p.cover = '';
      continue;
    }
    await withSize(p, 'cover');
  }
  if (site.cover && site.cover.startsWith('/') &&
      !existsSync(path.join(ROOT, 'public', site.cover.replace(/^\//, '')))) {
    site.cover = '';
  }
  await withSize(site, 'cover');
  if (missing.length) {
    console.log(`· 提示：${missing.length} 篇文章的封面图找不到，已跳过：`);
    missing.slice(0, 5).forEach((m) => console.log(`    ${m}`));
  }

  /* ---- 标签：名称 → 安全 slug（页面目录与链接都用 slug） ---- */
  const tagMap = new Map();
  for (const p of posts) {
    for (const t of p.tags) tagMap.set(t, (tagMap.get(t) || 0) + 1);
  }
  const usedSlug = new Map();
  const tags = [...tagMap.entries()]
    .map(([name, count]) => {
      let slug = toSlug(name, 'tag');
      const n = usedSlug.get(slug) || 0;
      usedSlug.set(slug, n + 1);
      if (n) slug = `${slug}-${n + 1}`;
      return { name, count, slug };
    })
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

  const tagSlug = new Map(tags.map((t) => [t.name, t.slug]));
  for (const p of posts) {
    p.tagLinks = p.tags.map((name) => ({ name, slug: tagSlug.get(name) || toSlug(name, 'tag') }));
  }

  /* ---- 归档分组 ---- */
  const yearMap = new Map();
  for (const p of posts) {
    const d = parseDate(p.date);
    const y = d ? String(d.getFullYear()) : '未标注';
    if (!yearMap.has(y)) yearMap.set(y, []);
    yearMap.get(y).push(p);
  }
  const groups = [...yearMap.entries()]
    .map(([year, list]) => ({ year, posts: list }))
    .sort((a, b) => Number(b.year) - Number(a.year));

  const write = async (rel, content) => {
    const full = path.join(DIST, rel);
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, rel.endsWith('.html') ? versionImages(content) : content);
  };

  /* ---- 首页 ---- */
  await write(
    'index.html',
    layout({
      site,
      title: '',
      description: site.subtitle || site.description,
      body: homePage({ site, posts, tags }),
      active: 'home',
      canonical: '/',
    })
  );

  /* ---- 文章页 ---- */
  for (let i = 0; i < posts.length; i++) {
    const post = posts[i];
    const html = renderMarkdown(post.body);
    const toc = extractToc(html);

    const prev = posts[i + 1] || null; // 更早的一篇
    const next = posts[i - 1] || null; // 更新的一篇

    const related = posts
      .filter((p) => p.slug !== post.slug)
      .map((p) => ({
        post: p,
        score: p.tags.filter((t) => post.tags.includes(t)).length,
      }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score || (parseDate(b.post.date) || 0) - (parseDate(a.post.date) || 0))
      .slice(0, 3)
      .map((x) => x.post);

    await write(
      `p/${post.slug}/index.html`,
      layout({
        site,
        title: post.title,
        description: post.description || stripMarkdown(post.body, 150),
        body: postPage({ post, html, toc, prev, next, related }),
        pageClass: 'is-post',
        showProgress: true,
        canonical: `/p/${encodeURIComponent(post.slug)}/`,
        image: post.cover || '',
        post,
      })
    );
  }

  /* ---- 关于页 ---- */
  if (about) {
    await write(
      'about/index.html',
      layout({
        site,
        title: about.title,
        description: site.subtitle,
        body: aboutPage({ page: about, html: renderMarkdown(about.body) }),
        active: 'about',
        pageClass: 'is-page',
        canonical: '/about/',
      })
    );
  }

  /* ---- 标签页 ---- */
  await write(
    'tags/index.html',
    layout({
      site,
      title: '标签',
      description: '全部标签',
      body: tagsPage({ tags, total: posts.length }),
      active: 'tags',
      pageClass: 'is-list',
      canonical: '/tags/',
    })
  );

  for (const t of tags) {
    const list = posts.filter((p) => p.tags.includes(t.name));
    await write(
      `tags/${t.slug}/index.html`,
      layout({
        site,
        title: `#${t.name}`,
        description: `标签 ${t.name} 下的文章`,
        body: tagPage({ tag: t.name, posts: list }),
        active: 'tags',
        pageClass: 'is-list',
        canonical: `/tags/${encodeURIComponent(t.slug)}/`,
      })
    );
  }

  /* ---- 归档页 ---- */
  await write(
    'archive/index.html',
    layout({
      site,
      title: '归档',
      description: '全部文章的时间线',
      body: archivePage({ groups, total: posts.length }),
      active: 'archive',
      pageClass: 'is-list',
      canonical: '/archive/',
    })
  );

  /* ---- 搜索索引（全文，够小就直接全放） ---- */
  const searchIndex = posts.map((p) => ({
    slug: p.slug,
    title: p.title,
    date: fmtDate(p.date),
    tags: p.tags,
    text: stripMarkdown(p.body, 1400),
  }));
  await write('search.json', JSON.stringify(searchIndex));

  /* ---- 404 / sitemap / robots ---- */
  await write(
    '404.html',
    layout({
      site,
      title: '页面不存在',
      description: '这个地址没有内容',
      body: notFoundPage(),
      pageClass: 'is-404',
    })
  );
  await write('sitemap.xml', sitemap({ site, posts, tags }));
  await write('robots.txt', robotsTxt(site));

  /* ---- 样式表（文件名带版本号，可长期缓存） ---- */
  await mkdir(path.join(DIST, 'assets'), { recursive: true });
  await writeFile(path.join(DIST, 'assets', 'style.css'), CSS);
  await writeFile(path.join(DIST, 'assets', 'site.js'), `(${SITE_CLIENT.toString()})();\n`);

  /* ---- 写作后台 ---- */
  await mkdir(path.join(DIST, 'admin'), { recursive: true });
  const cmsCandidates = [
    path.join(ROOT, 'sveltia-cms.js'),
    path.join(ROOT, 'public', 'admin', 'sveltia-cms.js'),
    path.join(ROOT, 'admin', 'sveltia-cms.js'),
  ];
  const cmsFile = cmsCandidates.find((f) => existsSync(f));
  let cmsVer = '0';
  if (cmsFile) {
    const buf = await readFile(cmsFile);
    cmsVer = createHash('sha1').update(buf).digest('hex').slice(0, 8);
    await cp(cmsFile, path.join(DIST, 'admin', 'sveltia-cms.js'));
  } else {
    console.log('· 警告：仓库里找不到 sveltia-cms.js，写作后台将无法打开');
  }
  await writeFile(path.join(DIST, 'admin', 'index.html'), adminHtml(cmsVer));
  await writeFile(
    path.join(DIST, 'admin', 'config.yml'),
    CONFIG_YML.replace('__REPO__', REPO_SLUG)
  );

  /* ---- 图标 ---- */
  const iconCandidates = [path.join(ROOT, 'favicon.svg'), path.join(ROOT, 'public', 'favicon.svg')];
  const iconFile = iconCandidates.find((f) => existsSync(f));
  if (iconFile) await cp(iconFile, path.join(DIST, 'favicon.svg'));

  /* ---- 生成运行时服务器 ---- */
  await writeFile(path.join(ROOT, 'server.mjs'), SERVER_SRC);

  /* ---- 构建报告 ---- */
  const ms = Date.now() - t0;
  console.log(`✓ 构建完成：${posts.length} 篇文章 / ${tags.length} 个标签，用时 ${ms}ms`);
  if (!site.url) {
    console.log('· 提示：content/site.json 里的 url 为空，sitemap 与分享卡片的链接不完整');
  }
  const heavy = await bigImages(path.join(DIST, 'images'));
  if (heavy.length) {
    console.log(`· 注意：压缩后仍有 ${heavy.length} 张图片超过 400KB，手机网络下会偏慢：`);
    for (const [name, size] of heavy.slice(0, 8)) {
      console.log(`    ${name}  ${(size / 1024).toFixed(0)}KB`);
    }
  }
}

main().catch((err) => {
  console.error('构建失败：', err);
  process.exit(1);
});
