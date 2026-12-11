// 极简 Markdown 渲染器 —— 零依赖，覆盖博客常用语法
// 块级：标题 / 段落 / 列表 / 引用 / 代码块 / 表格 / 分隔线
// 行内：粗体 / 斜体 / 删除线 / 行内代码 / 链接 / 图片

const escapeHtml = (s) =>
  String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

function inline(text) {
  let out = escapeHtml(text);

  // 行内代码（先抽出来，避免内部被后续规则影响）
  const codes = [];
  out = out.replace(/`([^`\n]+)`/g, (_, code) => {
    codes.push(code);
    return `\u0001${codes.length - 1}\u0001`;
  });

  // 图片
  out = out.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g, (_, alt, src, title) => {
    const t = title ? ` title="${title}"` : '';
    return `<img src="${src}" alt="${alt}"${t} loading="lazy">`;
  });

  // 链接
  out = out.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g, (_, text2, href, title) => {
    const t = title ? ` title="${title}"` : '';
    const external = /^https?:/i.test(href);
    const attrs = external ? ' target="_blank" rel="noopener"' : '';
    return `<a href="${href}"${t}${attrs}>${text2}</a>`;
  });

  // 粗体 / 斜体 / 删除线
  out = out
    .replace(/\*\*\*([^*]+)\*\*\*/g, '<strong><em>$1</em></strong>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>')
    .replace(/~~([^~]+)~~/g, '<del>$1</del>');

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

export function renderMarkdown(src) {
  const lines = String(src || '').replace(/\r\n/g, '\n').split('\n');
  const html = [];

  // 先抽出围栏代码块
  const codeBlocks = [];
  const stripped = [];
  let inFence = false;
  let fenceLang = '';
  let buf = [];
  for (const line of lines) {
    const m = line.match(/^\s*```\s*([\w+-]*)\s*$/);
    if (m) {
      if (!inFence) {
        inFence = true;
        fenceLang = m[1] || '';
        buf = [];
      } else {
        inFence = false;
        const cls = fenceLang ? ` class="language-${fenceLang}"` : '';
        codeBlocks.push(`<pre><code${cls}>${escapeHtml(buf.join('\n'))}</code></pre>`);
        stripped.push(`\u0000${codeBlocks.length - 1}\u0000`);
      }
      continue;
    }
    if (inFence) buf.push(line);
    else stripped.push(line);
  }
  if (inFence) {
    // 未闭合的代码块，按普通代码块处理
    const cls = fenceLang ? ` class="language-${fenceLang}"` : '';
    codeBlocks.push(`<pre><code${cls}>${escapeHtml(buf.join('\n'))}</code></pre>`);
    stripped.push(`\u0000${codeBlocks.length - 1}\u0000`);
  }

  let i = 0;
  const isBlank = (l) => /^\s*$/.test(l);

  while (i < stripped.length) {
    const line = stripped[i];

    // 代码块占位
    const ph = line.match(/^\u0000(\d+)\u0000$/);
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

    // 标题
    const h = line.match(/^\s*(#{1,6})\s+(.*)$/);
    if (h) {
      const level = h[1].length;
      html.push(`<h${level}>${inline(h[2].trim())}</h${level}>`);
      i++;
      continue;
    }

    // 表格
    if (/^\s*\|/.test(line) && i + 1 < stripped.length && /^\s*\|?[\s:-]*-[\s|:-]*$/.test(stripped[i + 1]) && stripped[i + 1].includes('-')) {
      const head = splitRow(line);
      i += 2;
      const rows = [];
      while (i < stripped.length && /^\s*\|/.test(stripped[i])) {
        rows.push(splitRow(stripped[i]));
        i++;
      }
      html.push(
        '<div class="table-wrap"><table><thead><tr>' +
          head.map((c) => `<th>${inline(c)}</th>`).join('') +
          '</tr></thead><tbody>' +
          rows
            .map((r) => '<tr>' + r.map((c) => `<td>${inline(c)}</td>`).join('') + '</tr>')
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
      html.push(`<blockquote>${renderMarkdown(quote.join('\n'))}</blockquote>`);
      continue;
    }

    // 无序列表
    if (/^\s*[-*+]\s+/.test(line)) {
      const items = [];
      while (i < stripped.length && /^\s*[-*+]\s+/.test(stripped[i])) {
        items.push(stripped[i].replace(/^\s*[-*+]\s+/, ''));
        i++;
      }
      html.push('<ul>' + items.map((t) => `<li>${inline(t)}</li>`).join('') + '</ul>');
      continue;
    }

    // 有序列表
    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items = [];
      while (i < stripped.length && /^\s*\d+[.)]\s+/.test(stripped[i])) {
        items.push(stripped[i].replace(/^\s*\d+[.)]\s+/, ''));
        i++;
      }
      html.push('<ol>' + items.map((t) => `<li>${inline(t)}</li>`).join('') + '</ol>');
      continue;
    }

    // 段落
    const para = [];
    while (
      i < stripped.length &&
      !isBlank(stripped[i]) &&
      !/^\s*(#{1,6})\s+/.test(stripped[i]) &&
      !/^\s*>/.test(stripped[i]) &&
      !/^\s*[-*+]\s+/.test(stripped[i]) &&
      !/^\s*\d+[.)]\s+/.test(stripped[i]) &&
      !/^\u0000\d+\u0000$/.test(stripped[i]) &&
      !/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(stripped[i])
    ) {
      para.push(stripped[i]);
      i++;
    }
    html.push(`<p>${para.map((l) => inline(l.trim())).join('<br>')}</p>`);
  }

  return html.join('\n');
}

// 生成纯文本摘要
export function stripMarkdown(src, max = 120) {
  let text = String(src || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length > max) text = text.slice(0, max).trim() + '…';
  return text;
}

export { escapeHtml };
