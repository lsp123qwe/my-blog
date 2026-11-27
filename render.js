const fs = require('fs');
const path = require('path');

let SCENE = '';
try {
  SCENE = fs.readFileSync(path.join(__dirname, 'scene.svg.html'), 'utf8');
} catch {
  SCENE = '';
}

const esc = (s) =>
  String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const pad = (n) => String(n).padStart(2, '0');

// 正文：空行分段、## 小标题、> 引用、单独一行 ![](...) 插图
// 图片和标题不要求上下留空行，写成单独一行就会生效
function paras(body) {
  const out = [];
  let buf = [];
  const flush = () => {
    if (!buf.length) return;
    out.push(`<p>${esc(buf.join('\n')).replace(/\n/g, '<br>')}</p>`);
    buf = [];
  };
  for (const raw of String(body == null ? '' : body).split('\n')) {
    const line = raw.trim();
    if (!line) {
      flush();
      continue;
    }
    const img = line.match(/^!\[([^\]]*)\]\(([^)\s]+)\)$/);
    if (img) {
      flush();
      out.push(`<img src="${esc(img[2])}" alt="${esc(img[1])}" loading="lazy">`);
      continue;
    }
    if (/^###\s/.test(line)) {
      flush();
      out.push(`<h3>${esc(line.replace(/^###\s+/, ''))}</h3>`);
      continue;
    }
    if (/^##\s/.test(line)) {
      flush();
      out.push(`<h2>${esc(line.replace(/^##\s+/, ''))}</h2>`);
      continue;
    }
    if (/^>\s?/.test(line)) {
      flush();
      out.push(`<p class="quote">${esc(line.replace(/^>\s?/, ''))}</p>`);
      continue;
    }
    buf.push(raw);
  }
  flush();
  return out.join('');
}

function head(title, extra = '') {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#f5f1e8">
<meta name="description" content="雾屿手记，一本写给慢日子的海边小刊。"><title>${esc(title)}</title>
<link rel="stylesheet" href="/site.css">${extra}
</head>`;
}

const PRESS = `
const mode=matchMedia('(prefers-reduced-motion:no-preference)');let pressed=null,px=0,py=0,pt=null;
function down(el){if(!el||el.matches('.skip'))return;up(false);el.classList.remove('springback');pressed=el;el.classList.add('pressing')}
function up(b){if(!pressed)return;const el=pressed;pressed=null;el.classList.remove('pressing');if(b&&mode.matches)el.classList.add('springback')}
document.addEventListener('pointerdown',e=>{if(!e.isPrimary||e.button!==0)return;pt=e.pointerId;px=e.clientX;py=e.clientY;down(e.target.closest('a,button'))});
document.addEventListener('pointermove',e=>{if(e.pointerId===pt&&Math.hypot(e.clientX-px,e.clientY-py)>12)up(false)},{passive:true});
window.addEventListener('pointerup',e=>{if(e.pointerId===pt)up(true)});window.addEventListener('pointercancel',()=>up(false));window.addEventListener('blur',()=>up(false));
document.addEventListener('keydown',e=>{if(!e.repeat&&(e.key==='Enter'||(e.key===' '&&e.target.matches('button'))))down(e.target.closest('a,button'))});
document.addEventListener('keyup',e=>{if(e.key==='Enter'||e.key===' ')up(true)});
document.addEventListener('animationend',e=>{if(e.animationName==='release')e.target.classList.remove('springback')});
`;

function homePage(posts) {
  const feature = posts[0];
  const cats = ['全部'].concat([...new Set(posts.map((p) => p.cat || '手记'))]);
  const rows = posts
    .map(
      (p, i) =>
        `<a class="rowlink" href="/p/${p.id}" data-cat="${esc(p.cat || '手记')}"><span class="num">${pad(i + 1)}</span><span><strong>${esc(
          p.title
        )}</strong><small>${esc((p.cat || '手记') + (p.tag ? ' / ' + p.tag : ''))}</small></span><span class="arrow" aria-hidden="true">↗</span></a>`
    )
    .join('');
  const featureHtml = feature
    ? `<a class="feature" href="/p/${feature.id}"><div><h3>${esc(feature.title)}</h3><p>${esc(feature.intro || '')}</p></div><span class="circle" aria-hidden="true">↗</span></a>`
    : '<p class="empty">还没有文章。打开写作台写下第一篇。</p>';
  const filterHtml = posts.length
    ? `<div class="filters" role="group" aria-label="按栏目筛选">${cats
        .map((c, i) => `<button aria-pressed="${i === 0}">${esc(c)}</button>`)
        .join('')}</div>`
    : '';
  return `${head('雾屿手记 · 海边小刊')}
<body><a class="skip" href="#journal">跳到文章目录</a>
<header class="mast" id="top">
${SCENE}
<div class="container mast-inner"><div class="bar"><a class="brand" href="/"><span class="seal" aria-hidden="true"></span>雾屿手记</a><nav aria-label="主导航"><a href="#journal">目录</a><a href="/about">关于</a></nav></div><div class="cover"><span class="eyebrow">MIST ISLE JOURNAL</span><h1>雾屿手记</h1><p>写一点生活，记一点折腾。<br>一本慢慢更新的海边小刊。</p></div><div class="plate"><span>创刊号 &nbsp; / &nbsp; VOL. 01</span><span>图版 01 · 暮色灯塔</span></div></div></header>
<main class="container content"><section aria-labelledby="pick"><div class="sectionhead"><span class="kicker">01 /</span><h2 id="pick">本期选读</h2></div>${featureHtml}</section>
<section id="journal" tabindex="-1" aria-labelledby="ind"><div class="indexhead"><div class="sectionhead"><span class="kicker">02 /</span><h2 id="ind">文章目录</h2></div>${filterHtml}</div><span class="sr" aria-live="polite" id="count"></span><div class="rows">${rows}</div></section>
<section class="about"><h2><a href="/about">关于这本手记 ↗</a></h2><p>一本慢慢更新的海边小刊。<a href="/about"><u>读创刊小记</u></a></p></section></main><footer class="container end"><span>MIST ISLE / VOL. 01</span><a href="#top">回页首 ↑</a></footer>
<script>${PRESS}
const f=document.querySelector('.filters');if(f){f.addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;f.querySelectorAll('button').forEach(x=>x.setAttribute('aria-pressed',String(x===b)));let n=0;document.querySelectorAll('.rowlink').forEach(x=>{x.hidden=b.textContent!=='全部'&&x.dataset.cat!==b.textContent;if(!x.hidden)n++});document.getElementById('count').textContent='显示 '+n+' 篇文章'});}
</script></body></html>`;
}

function readnav() {
  return `<nav class="readnav" aria-label="阅读导航"><div class="container"><a href="/">← 返回目录</a><span>雾屿手记</span></div></nav>`;
}

function postPage(post, index, older, newer) {
  const links = [
    newer ? `<a class="next" href="/p/${newer.id}">← 上一篇：${esc(newer.title)}</a>` : '',
    older ? `<a class="next" href="/p/${older.id}">下一篇：${esc(older.title)} →</a>` : `<a class="next" href="/">读完了，回到目录 →</a>`,
  ]
    .filter(Boolean)
    .join('');
  return `${head(`${post.title} · 雾屿手记`)}
<body>${readnav()}
<article class="reader entering"><span class="kicker">手记 ${pad(index + 1)} / ${esc(post.cat || '手记')}</span><h1 tabindex="-1">${esc(
    post.title
  )}</h1>${post.intro ? `<p class="intro">${esc(post.intro)}</p>` : ''}<div class="copy">${paras(post.body)}</div>${links}</article>
<script>${PRESS}</script></body></html>`;
}

function aboutPage() {
  return `${head('关于这本手记 · 雾屿手记')}
<body>${readnav()}
<article class="reader entering"><span class="kicker">MIST ISLE / 创刊小记</span><h1 tabindex="-1">关于这本手记</h1><p class="intro">雾屿手记，是一块留给日常生活和小实验的地方。</p><div class="copy"><h2>为什么叫「雾屿」？</h2><p>封面上那座亮着灯的小岛，就是这个名字的来处。不必时时热闹，偶尔有人路过，知道这里有字可读就好。</p><h2>来这里读什么？</h2><p>「日常」收散步和发呆时留意到的细节；「折腾」记下把一个想法做出来的过程，也记下走过的弯路。</p></div><p class="about-sign">雾屿手记编辑桌 · 创刊号</p><nav class="about-actions" aria-label="继续浏览"><a href="/">回到首页 ↑</a></nav></article>
<script>${PRESS}</script></body></html>`;
}

// 写作台：密码进入后直接写、插图、发布，不用碰代码
function writePage(hasPassword) {
  const gate = hasPassword
    ? `<div id="gate" class="gate" hidden><h1>写作台</h1><p>输入写作密码进入。</p><input id="pw" type="password" autocomplete="current-password" placeholder="密码"><button id="enter" class="primary" type="button">进入</button><p class="hint" id="gateMsg"></p></div>`
    : `<div id="gate" class="gate"><h1>还差一步</h1><p>请在 Orkestr 的项目设置里添加环境变量 <code>ADMIN_PASSWORD</code>，值是你要用的写作密码，保存后重新部署。</p><p class="hint">没有这个密码，写作台不会开放。</p></div>`;
  return `${head('写作台 · 雾屿手记', '<link rel="stylesheet" href="/write.css">')}
<body class="admin">
<header class="admin-bar"><div class="container"><span class="admin-title">写作台</span><span class="admin-right"><a href="/" target="_blank" rel="noopener">看博客 ↗</a><button id="logout" type="button" hidden>退出</button></span></div></header>
<main class="container admin-main">${gate}
<form id="editor" hidden>
  <h2 id="formTitle">写一篇新的</h2>
  <div class="row"><label for="title">标题</label><input id="title" placeholder="今天想写的事" required></div>
  <div class="row two"><div><label for="cat">栏目</label><input id="cat" list="cats" placeholder="日常"><datalist id="cats"></datalist></div><div><label for="tag">小标签（可空）</label><input id="tag" placeholder="观察"></div></div>
  <div class="row"><label for="intro">摘要（可空）</label><input id="intro" placeholder="标题下面那一句话"></div>
  <div class="row"><label for="body">正文</label><textarea id="body" rows="12" placeholder="空一行分段，行首写 ## 是小标题。把光标放在要插图的地方，再点「插入照片」。"></textarea></div>
  <div class="row"><div class="toolbar"><label class="file-btn">选择照片<input id="file" type="file" accept="image/*" multiple hidden></label><span class="hint" id="upMsg">照片会自动压缩后插入正文</span></div><div class="thumbs" id="thumbs"></div></div>
  <div class="row actions"><button id="publish" class="primary" type="submit">发布</button><button id="cancel" type="button" hidden>取消编辑</button><span class="hint" id="msg" role="status"></span></div>
</form>
<section id="manage" hidden><h2>已发布的文章</h2><div id="list" class="admin-list"></div></section>
</main>
<script>${PRESS}
${WRITE_JS}
</script></body></html>`;
}

const WRITE_JS = `
const $=s=>document.querySelector(s);let editing=null;
const api=(url,opt={})=>fetch(url,{credentials:'same-origin',headers:opt.body?{'Content-Type':'application/json'}:{},...opt}).then(async r=>{const d=await r.json().catch(()=>({}));if(!r.ok)throw new Error(d.error||('请求失败 '+r.status));return d});
function toast(t,ok=true){const m=$('#msg');if(!m)return;m.textContent=t;m.style.color=ok?'#2f6a52':'#a33b2c';clearTimeout(toast.t);toast.t=setTimeout(()=>m.textContent='',4000)}
async function boot(){
  try{await api('/api/me')}catch{
    $('#gate').hidden=false;
    $('#editor').hidden=true;$('#manage').hidden=true;$('#logout').hidden=true;
    $('#enter')&&($('#enter').onclick=async()=>{try{await api('/api/login',{method:'POST',body:JSON.stringify({password:$('#pw').value})});location.reload()}catch(e){$('#gateMsg').textContent=e.message;$('#gateMsg').style.color='#a33b2c'}});
    $('#pw')&&$('#pw').addEventListener('keydown',e=>{if(e.key==='Enter')$('#enter').click()});
    return;
  }
  $('#editor').hidden=false;$('#logout').hidden=false;await loadList();
}
async function loadList(){
  const {posts}=await api('/api/posts');
  $('#manage').hidden=false;
  const dl=$('#cats');dl.innerHTML=[...new Set(posts.map(p=>p.cat).filter(Boolean))].map(c=>'<option value="'+c+'">').join('');
  $('#list').innerHTML=posts.length?posts.map(p=>'<div class="admin-item" data-id="'+p.id+'"><div><strong>'+esc(p.title)+'</strong><small>'+esc((p.cat||'')+(p.tag?' / '+p.tag:''))+' · '+new Date(p.created_at).toLocaleDateString('zh-CN')+'</small></div><span class="admin-item-actions"><a class="mini" href="/p/'+p.id+'" target="_blank" rel="noopener">看</a><button class="mini" data-act="edit" data-id="'+p.id+'">改</button><button class="mini danger" data-act="del" data-id="'+p.id+'">删</button></span></div>').join(''):'<p class="hint">还没有文章。</p>';
}
function esc(s){return String(s==null?'':s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]))}
function fill(p){editing=p.id;$('#title').value=p.title||'';$('#cat').value=p.cat||'';$('#tag').value=p.tag||'';$('#intro').value=p.intro||'';$('#body').value=p.body||'';$('#formTitle').textContent='修改这篇';$('#cancel').hidden=false;scrollTo(0,0)}
function clearForm(){editing=null;$('#editor').reset();$('#formTitle').textContent='写一篇新的';$('#cancel').hidden=true;$('#thumbs').innerHTML=''}
$('#logout').onclick=async()=>{await api('/api/logout',{method:'POST'});location.reload()};
$('#cancel').onclick=clearForm;
document.addEventListener('click',async e=>{const b=e.target.closest('button[data-act]');if(!b)return;const id=b.dataset.id;
  if(b.dataset.act==='edit'){const {post}=await api('/api/posts/'+id);fill(post)}
  if(b.dataset.act==='del'){if(!confirm('确定删除这篇文章吗？'))return;await api('/api/posts/'+id,{method:'DELETE'});await loadList();toast('已删除')}
});
function insertAtCursor(text){const ta=$('#body');const s=ta.selectionStart==null?ta.value.length:ta.selectionStart,en=ta.selectionEnd==null?s:ta.selectionEnd;ta.value=ta.value.slice(0,s)+text+ta.value.slice(en);ta.selectionStart=ta.selectionEnd=s+text.length;ta.focus()}
async function shrink(file){const bmp=await createImageBitmap(file);const max=1600;let w=bmp.width,h=bmp.height;const k=Math.min(1,max/Math.max(w,h));w=Math.round(w*k);h=Math.round(h*k);const c=document.createElement('canvas');c.width=w;c.height=h;c.getContext('2d').drawImage(bmp,0,0,w,h);return await new Promise(r=>c.toBlob(r,'image/jpeg',0.82))}
async function toBase64(blob){return await new Promise(r=>{const f=new FileReader();f.onload=()=>r(String(f.result).split(',')[1]);f.readAsDataURL(blob)})}
$('#file').addEventListener('change',async e=>{const files=[...e.target.files];if(!files.length)return;$('#upMsg').textContent='正在处理照片…';
  for(const file of files){try{const blob=await shrink(file);const data=await toBase64(blob);const {url}=await api('/api/upload',{method:'POST',body:JSON.stringify({mime:'image/jpeg',data})});
    const box=document.createElement('span');box.className='thumb';box.innerHTML='<img src="'+url+'" alt=""><button class="mini" type="button">插入</button>';box.querySelector('button').onclick=()=>insertAtCursor('\\n\\n![]('+url+')\\n\\n');$('#thumbs').appendChild(box);insertAtCursor('\\n\\n![]('+url+')\\n\\n');
  }catch(err){$('#upMsg').textContent='照片失败：'+err.message;clearTimeout(window._t);window._t=setTimeout(()=>$('#upMsg').textContent='照片会自动压缩后插入正文',5000);return}}
  $('#upMsg').textContent='已插入 '+files.length+' 张';e.target.value=''});
$('#editor').addEventListener('submit',async e=>{e.preventDefault();const body={title:$('#title').value.trim(),cat:$('#cat').value.trim()||'日常',tag:$('#tag').value.trim(),intro:$('#intro').value.trim(),body:$('#body').value};
  if(!body.title)return toast('标题不能空',false);
  $('#publish').disabled=true;toast('正在保存…');
  try{if(editing)await api('/api/posts/'+editing,{method:'PATCH',body:JSON.stringify(body)});else await api('/api/posts',{method:'POST',body:JSON.stringify(body)});toast('已发布，一两秒后到博客看');clearForm();await loadList();setTimeout(()=>window.open('/','_blank'),600)}
  catch(err){toast(err.message,false)}finally{$('#publish').disabled=false}});
boot();
`;

module.exports = { homePage, postPage, aboutPage, writePage, paras, esc, pad, WRITE_JS };
