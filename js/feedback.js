// =====================================================================
//  BÀI CHỮA DÁN TỪ WORD / GOOGLE DOCS
//  Bảng 2 cột: | Bài làm đã chấm | Loại lỗi và vì sao sai |
//  - Dòng 1 ô (vd INTRO, OVERVIEW) → tiêu đề phần
//  - Cột trái: giữ gạch ngang, màu, in đậm, in nghiêng, bôi màu
//  - Cột phải: mỗi đoạn là 1 ghi chú, bắt đầu bằng [Tốt] [TA] [CC] [LR] [GRA]
// =====================================================================

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

export const FB_TAGS = {
  TA: { label: 'TA', name: 'Task Achievement', color: '#dc2626' },
  CC: { label: 'CC', name: 'Coherence & Cohesion', color: '#9333ea' },
  LR: { label: 'LR', name: 'Lexical Resource', color: '#2563eb' },
  GRA: { label: 'GRA', name: 'Grammar', color: '#ea580c' },
  GOOD: { label: 'Tốt', name: 'Điểm tốt', color: '#15803d' },
  NOTE: { label: 'Ghi chú', name: 'Ghi chú', color: '#64748b' },
};

function normTag(raw) {
  const t = String(raw || '').trim().toUpperCase();
  if (t === 'TA' || t === 'TR') return 'TA';
  if (t === 'CC') return 'CC';
  if (t === 'LR') return 'LR';
  if (t === 'GRA' || t === 'GR') return 'GRA';
  if (/^(TỐT|TOT|GOOD|\+)$/.test(t)) return 'GOOD';
  return 'NOTE';
}

const COLOR_RE = /^(#[0-9a-f]{3,8}|rgba?\([\d\s.,%]+\)|[a-z]{3,20})$/i;
const IGNORE_COLORS = /^(black|windowtext|auto|inherit|initial|currentcolor|transparent|#000|#000000|#0d0d0d|#1f1f1f|#222|#222222|#333|#333333|rgb\(0,\s*0,\s*0\)|rgba\(0,\s*0,\s*0,\s*1\))$/i;
const IGNORE_BG = /^(white|transparent|auto|inherit|initial|none|#fff|#ffffff|rgba\(0,\s*0,\s*0,\s*0\)|rgb\(255,\s*255,\s*255\))$/i;
const MSO_HL = { yellow: '#fef08a', green: '#bbf7d0', cyan: '#a5f3fc', magenta: '#fbcfe8', pink: '#fbcfe8', red: '#fecaca', blue: '#bfdbfe', lightgray: '#e5e7eb', gray: '#d1d5db', darkyellow: '#fde68a' };

function styleProp(st, prop) {
  const m = st.match(new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`, 'i'));
  return m ? m[1].trim().replace(/\s*!important/i, '') : '';
}
function cleanColor(c, ignore) {
  c = String(c || '').trim().replace(/['"]/g, '');
  if (!c || !COLOR_RE.test(c) || ignore.test(c)) return '';
  return c;
}

// Chuyển 1 nút HTML (từ clipboard) thành HTML sạch chỉ giữ định dạng cần thiết
function cleanNode(n, opt = {}) {
  if (n.nodeType === 3) return esc(n.nodeValue.replace(/ /g, ' ').replace(/[\r\n]+/g, ' '));
  if (n.nodeType !== 1) return '';
  const tag = n.nodeName.toUpperCase();
  if (/^(SCRIPT|STYLE|META|LINK|TITLE|HEAD|XML|svg|IMG|OBJECT|IFRAME|BUTTON|INPUT|SELECT|TEXTAREA)$/i.test(tag)) return '';
  if (tag.includes(':')) return tag === 'O:P' ? '' : [...n.childNodes].map((c) => cleanNode(c, opt)).join('');
  if (tag === 'BR') return '<br>';
  let inner = [...n.childNodes].map((c) => cleanNode(c, opt)).join('');
  if (opt.keepErr && n.classList && n.classList.contains('err') && n.dataset.c) {
    const t = (n.className.match(/err-(TA|CC|LR|GRA|GOOD|NOTE|X)\b/) || [])[1] || 'X';
    return inner.trim() ? `<span class="err err-${t}" data-c="${esc(n.dataset.c)}">${inner}</span>` : '';
  }
  const block = /^(P|DIV|LI|H[1-6]|BLOCKQUOTE|TR)$/.test(tag);
  if (!inner.replace(/<br>/g, '').trim()) return block ? '' : inner;

  const st = n.getAttribute('style') || '';
  const fw = styleProp(st, 'font-weight');
  const fs = styleProp(st, 'font-style');
  const td = `${styleProp(st, 'text-decoration')} ${styleProp(st, 'text-decoration-line')}`;
  let bold = /^(B|STRONG)$/.test(tag) || /^(bold|bolder|[6-9]00)$/i.test(fw);
  if (/^(normal|lighter|[1-5]00)$/i.test(fw)) bold = false;
  let italic = /^(I|EM)$/.test(tag) || /italic|oblique/i.test(fs);
  if (/^normal$/i.test(fs)) italic = false;
  const strike = /^(S|STRIKE|DEL)$/.test(tag) || /line-through/i.test(td);
  const underline = tag === 'U' || /underline/i.test(td);
  const color = cleanColor(styleProp(st, 'color') || n.getAttribute('color'), IGNORE_COLORS);
  let bg = cleanColor(styleProp(st, 'background-color') || styleProp(st, 'background'), IGNORE_BG);
  const hl = styleProp(st, 'mso-highlight').toLowerCase();
  if (!bg && hl && MSO_HL[hl]) bg = MSO_HL[hl];
  if (tag === 'MARK' && !bg) bg = '#fef08a';

  if (strike) inner = `<s>${inner}</s>`;
  if (underline) inner = `<u>${inner}</u>`;
  if (italic) inner = `<i>${inner}</i>`;
  if (bold) inner = `<b>${inner}</b>`;
  if (color) inner = `<span style="color:${color}">${inner}</span>`;
  if (bg) inner = `<mark style="background:${bg}">${inner}</mark>`;
  if (block) inner = `<p>${inner.trim()}</p>`;
  return inner;
}

export function cleanHTML(el, opt = {}) {
  return [...el.childNodes].map((c) => cleanNode(c, opt)).join('').replace(/(<br>\s*){3,}/g, '<br><br>').trim();
}

// Lấy HTML sạch từ clipboard (để dán vào khung chữa / ô chú thích)
export function cleanPaste(html, plain) {
  if (html) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    return cleanHTML(doc.body);
  }
  return esc(plain || '').replace(/\r?\n\r?\n/g, '</p><p>').replace(/\r?\n/g, '<br>');
}

// Chuyển khung chữa trực tiếp → dữ liệu lưu (1 dòng dạng "doc")
// comments: { id: {tag, html} } ; trong khung, chỗ chú thích là <span class="err err-TAG" data-c="id">
export function buildDocRows(editorEl, comments) {
  const tmp = document.createElement('div');
  tmp.innerHTML = cleanHTML(editorEl, { keepErr: true });
  const order = [];
  tmp.querySelectorAll('.err[data-c]').forEach((sp) => {
    const id = sp.dataset.c;
    if (!comments[id]) { sp.replaceWith(...sp.childNodes); return; }
    if (!order.includes(id)) order.push(id);
  });
  const list = order.map((id) => ({ tag: comments[id].tag, html: comments[id].html }));
  const units = [];
  tmp.querySelectorAll('.err[data-c]').forEach((sp, ui) => {
    const ci = order.indexOf(sp.dataset.c);
    sp.className = `err err-${list[ci].tag}`;
    sp.dataset.c = `0-${ci}`;
    sp.dataset.e = `0-${ui}`;
    const wrong = [...sp.querySelectorAll('s')].map((x) => x.textContent).join(' ').trim();
    const right = [...sp.querySelectorAll('[style*="color"]')].filter((x) => !x.closest('s')).map((x) => x.textContent).join(' ').trim();
    units.push({ wrong, right, c: ci });
  });
  // bọc chữ rời thành đoạn
  let html = tmp.innerHTML.trim();
  if (html && !/^<p[\s>]/.test(html)) html = `<p>${html}</p>`;
  return [{ doc: true, essay: html, comments: list, units }];
}

// Ngược lại: dữ liệu lưu → nội dung khung chữa + danh sách chú thích
export function docToEditor(rows) {
  const r = rows && rows[0];
  if (!r || !r.doc) return null;
  const comments = {};
  const tmp = document.createElement('div');
  tmp.innerHTML = r.essay;
  tmp.querySelectorAll('.err[data-c]').forEach((sp) => {
    const ci = Number(String(sp.dataset.c).split('-')[1]);
    const c = r.comments[ci];
    if (!c) { sp.replaceWith(...sp.childNodes); return; }
    const id = `c${ci}`;
    comments[id] = { tag: c.tag, html: c.html };
    sp.dataset.c = id;
    sp.removeAttribute('data-e');
  });
  return { html: tmp.innerHTML, comments };
}

const textOf = (html) => {
  const d = document.createElement('div');
  d.innerHTML = html;
  return d.textContent.replace(/\s+/g, ' ').trim();
};
const norm = (s) => String(s || '').toLowerCase().normalize('NFC').replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();

// Tách ô ghi chú thành từng ghi chú theo thẻ [..]
function splitComments(cellEl) {
  const html = cleanHTML(cellEl);
  const box = document.createElement('div');
  box.innerHTML = html;
  // Gom các khối: mỗi <p> là một khối; text rời rạc gom lại
  const blocks = [];
  let loose = '';
  [...box.childNodes].forEach((ch) => {
    if (ch.nodeType === 1 && ch.nodeName === 'P') {
      if (loose.trim()) { blocks.push(loose); loose = ''; }
      blocks.push(ch.innerHTML);
    } else {
      loose += ch.nodeType === 1 ? ch.outerHTML : esc(ch.nodeValue || '');
    }
  });
  if (loose.trim()) blocks.push(loose);
  // Một khối có thể chứa nhiều ghi chú ngăn bởi <br>[Tag]
  const parts = blocks.flatMap((b) => b.split(/<br>\s*(?=(?:<[^>]+>)*\s*\[[^\]]{1,10}\])/));
  const comments = [];
  parts.forEach((p) => {
    const txt = textOf(p);
    if (!txt) return;
    const m = txt.match(/^\[([^\]]{1,10})\]/);
    if (m) {
      comments.push({ tag: normTag(m[1]), html: stripLeadingTag(p, m[0]) });
    } else if (comments.length) {
      comments[comments.length - 1].html += '<br>' + p;
    } else {
      comments.push({ tag: 'NOTE', html: p });
    }
  });
  return comments;
}

// Tách thẻ [TA] ở đầu nhận xét: trả về {tag, html}
export function splitTag(html) {
  const txt = textOf(html);
  const m = txt.match(/^\[([^\]]{1,10})\]/);
  return m ? { tag: normTag(m[1]), html: stripLeadingTag(html, m[0]) } : { tag: '', html };
}

function stripLeadingTag(html, tagText) {
  const d = document.createElement('div');
  d.innerHTML = html;
  const walker = document.createTreeWalker(d, NodeFilter.SHOW_TEXT);
  let n;
  while ((n = walker.nextNode())) {
    const i = n.nodeValue.indexOf(tagText);
    if (i >= 0) {
      n.nodeValue = (n.nodeValue.slice(0, i) + n.nodeValue.slice(i + tagText.length)).replace(/^\s+/, '');
      // bỏ các thẻ rỗng còn sót lại (vd <b><span></span></b>)
      let el = n.nodeValue ? null : n.parentElement;
      while (el && el !== d && !el.textContent.trim()) { const up = el.parentElement; el.remove(); el = up; }
      break;
    }
    if (n.nodeValue.trim()) break;
  }
  return d.innerHTML.trim();
}

const isRedish = (c) => {
  if (!c) return false;
  c = c.toLowerCase();
  if (/^(red|crimson|firebrick|darkred|tomato|orangered)$/.test(c)) return true;
  let r, g, b;
  const hex = c.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/);
  if (hex) {
    const h = hex[1].length === 3 ? hex[1].split('').map((x) => x + x).join('') : hex[1];
    [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  } else {
    const m = c.match(/rgba?\((\d+)[,\s]+(\d+)[,\s]+(\d+)/);
    if (!m) return false;
    [r, g, b] = m.slice(1).map(Number);
  }
  return r > 150 && g < 100 && b < 100;
};
const redOf = (el) => {
  let cur = el;
  while (cur && cur.nodeType === 1) {
    const c = (cur.getAttribute('style') || '').match(/color:\s*([^;]+)/i);
    if (c && isRedish(c[1].trim())) return true;
    cur = cur.parentElement;
    if (cur && cur.classList && cur.classList.contains('fb-essay')) break;
  }
  return false;
};

// Tìm các "lỗi" trong bài chữa: phần gạch ngang (+ phần sửa màu đỏ đi kèm), hoặc phần thêm màu đỏ
function findUnits(essayEl) {
  const units = [];
  const used = new Set();
  const strikes = [...essayEl.querySelectorAll('s')].filter((s) => !s.parentElement.closest('s'));
  strikes.forEach((s) => {
    let top = s;
    while (top.parentElement && top.parentElement !== essayEl && top.parentElement.childNodes.length === 1 && top.parentElement.nodeName !== 'P') top = top.parentElement;
    let next = top.nextSibling;
    while (next && next.nodeType === 3 && !next.nodeValue.trim()) next = next.nextSibling;
    let corr = null;
    if (next && next.nodeType === 1 && !next.querySelector('s') && (redOf(next) || next.querySelector('[style*="color"]'))) {
      const inner = next.querySelector('[style*="color"]') || next;
      if (redOf(inner) || redOf(next)) corr = next;
    }
    const nodes = [top];
    if (corr) { let x = top.nextSibling; while (x && x !== corr) { nodes.push(x); x = x.nextSibling; } nodes.push(corr); }
    units.push({ nodes, wrong: s.textContent, right: corr ? corr.textContent : '' });
    used.add(top); if (corr) used.add(corr);
  });
  // phần thêm vào (chỉ màu đỏ, không có gạch ngang trước)
  [...essayEl.querySelectorAll('span[style*="color"]')].forEach((sp) => {
    if (!redOf(sp) || sp.closest('s')) return;
    let top = sp;
    while (top.parentElement && top.parentElement !== essayEl && top.parentElement.childNodes.length === 1 && top.parentElement.nodeName !== 'P') top = top.parentElement;
    if ([...used].some((u) => u === top || u.contains(top) || top.contains(u))) return;
    used.add(top);
    units.push({ nodes: [top], wrong: '', right: top.textContent });
  });
  return units;
}

function quotesOf(html) {
  const d = document.createElement('div');
  d.innerHTML = html;
  return [...d.querySelectorAll('b, i, strong, em')].map((e) => norm(e.textContent)).filter((q) => q.length >= 3);
}

// Đọc HTML dán từ clipboard → danh sách dòng
export function parsePastedFeedback(html, plain) {
  const doc = new DOMParser().parseFromString(html || '', 'text/html');
  const table = doc.querySelector('table');
  const rows = [];
  if (!table) {
    if (!(html || plain || '').trim()) return rows;
    const body = html ? cleanHTML(doc.body) : esc(plain).replace(/\n/g, '<br>');
    rows.push({ essay: body, comments: [] });
    return finishRows(rows);
  }
  [...table.querySelectorAll('tr')].forEach((tr, i) => {
    if (tr.closest('table') !== table) return;
    const cells = [...tr.children].filter((c) => /^(TD|TH)$/.test(c.nodeName));
    if (!cells.length) return;
    const t0 = cells[0].textContent.replace(/\s+/g, ' ').trim();
    const t1 = cells[1] ? cells[1].textContent.replace(/\s+/g, ' ').trim() : '';
    if (i === 0 && /bài làm|loại lỗi|essay|comment/i.test(t0 + ' ' + t1)) return; // dòng tiêu đề bảng
    if (cells.length === 1 || (!t1 && t0.length <= 40 && !/[.!?]$/.test(t0))) {
      if (t0) rows.push({ section: t0 });
      return;
    }
    rows.push({ essay: cleanHTML(cells[0]), comments: splitComments(cells[1]) });
  });
  return finishRows(rows);
}

// Nối lỗi trong bài ↔ ghi chú (dựa vào chữ in đậm/nghiêng được trích trong ghi chú)
function finishRows(rows) {
  rows.forEach((r, ri) => {
    if (r.section !== undefined) return;
    const box = document.createElement('div');
    box.className = 'fb-essay';
    box.innerHTML = r.essay;
    const units = findUnits(box);
    const cq = r.comments.map((c) => ({ tag: c.tag, quotes: quotesOf(c.html) }));
    units.forEach((u, ui) => {
      const w = norm(u.wrong);
      const rt = norm(u.right);
      const both = norm(`${u.wrong} ${u.right}`);
      let best = -1;
      let score = 0;
      cq.forEach((c, ci) => {
        let sc = 0;
        c.quotes.forEach((q) => {
          let v = 0;
          if ((w && q === w) || (rt && q === rt)) v = 500 + q.length;            // khớp chính xác
          else if (w && q.includes(w)) v = w.length;                              // ghi chú trích dài hơn
          else if (rt && q.includes(rt)) v = rt.length;
          else if (q.length >= 4 && ((w && w.includes(q)) || (rt && rt.includes(q)) || both.includes(q))) v = q.length;
          sc = Math.max(sc, v);
        });
        if (sc && c.tag !== 'GOOD' && c.tag !== 'NOTE') sc += 1000;
        if (sc > score) { score = sc; best = ci; }
      });
      const tag = best >= 0 ? r.comments[best].tag : 'X';
      const wrap = document.createElement('span');
      wrap.className = `err err-${tag}`;
      wrap.dataset.e = `${ri}-${ui}`;
      if (best >= 0) wrap.dataset.c = `${ri}-${best}`;
      u.nodes[0].parentNode.insertBefore(wrap, u.nodes[0]);
      u.nodes.forEach((n) => wrap.appendChild(n));
      u.link = best;
    });
    r.essay = box.innerHTML;
    r.units = units.map((u) => ({ wrong: u.wrong.trim(), right: u.right.trim(), c: u.link }));
  });
  return rows;
}

// ----- Hiển thị (cho học sinh và xem trước) -----
// Bài chữa đọc liền mạch: mỗi phần (INTRO, OVERVIEW…) là một đoạn.
// Bấm vào chỗ sửa → hiện khung chú thích ngay dưới chữ đó.
const cardHTML = (c) => {
  const t = FB_TAGS[c.tag] || FB_TAGS.NOTE;
  return `<div class="fb-pop-card" style="--c:${t.color}"><span class="fb-tag">[${esc(t.label)}]</span> ${c.html}</div>`;
};

export function feedbackHTML(rows) {
  if (!rows || !rows.length) return '<div class="empty">Chưa có bài chữa.</div>';
  // gom các dòng thành đoạn theo phần
  const paras = [];
  let cur = null;
  rows.forEach((r, ri) => {
    if (r.section !== undefined) { cur = { title: r.section, parts: [], others: [] }; paras.push(cur); return; }
    if (r.doc) { cur = { title: '', parts: [], others: [], raw: r.essay }; paras.push(cur); }
    if (!cur) { cur = { title: '', parts: [], others: [] }; paras.push(cur); }
    if (!r.doc) cur.parts.push(r.essay.replace(/^<p>|<\/p>$/g, '').replace(/<\/p>\s*<p>/g, '<br>'));
    const linked = new Set((r.units || []).map((u) => u.c).filter((c) => c !== null && c !== undefined && c >= 0));
    (r.comments || []).forEach((c, ci) => { if (!linked.has(ci)) cur.others.push({ ...c, ri, ci }); });
  });
  const others = paras.filter((p) => p.others.length);
  // dữ liệu ghi chú cho popup
  const data = {};
  rows.forEach((r, ri) => (r.comments || []).forEach((c, ci) => { data[`${ri}-${ci}`] = c; }));
  return `<div class="fb2" data-fb="${esc(JSON.stringify(data))}">
    <div class="fb2-essay">${paras.map((p) => (p.raw !== undefined ? p.raw : `${p.title ? `<div class="fb2-sec">${esc(p.title)}</div>` : ''}<p>${p.parts.join(' ')}</p>`)).join('')}</div>
    ${others.length ? `<details class="fb2-others" open><summary>💬 Nhận xét khác (${others.reduce((n, p) => n + p.others.length, 0)})</summary>
      ${others.map((p) => `${p.title ? `<div class="fb2-sec small">${esc(p.title)}</div>` : ''}${p.others.map((c) => cardHTML(c)).join('')}`).join('')}
    </details>` : ''}
    <div class="fb-pop" hidden></div>
  </div>`;
}

export function feedbackLegendHTML() {
  return `<div class="fb-legend">${['TA', 'CC', 'LR', 'GRA'].map((k) => `<span class="err err-${k}">${k}</span>`).join('')}
    <span class="small muted">· Bấm vào chữ được tô màu để xem chú thích</span></div>`;
}

const closeIn = (root) => { root.querySelectorAll('.fb-pop').forEach((p) => { p.hidden = true; }); root.querySelectorAll('.err.on').forEach((e) => e.classList.remove('on')); };
let globalWired = false;
function wireGlobal() {
  if (globalWired) return;
  globalWired = true;
  // Chỉ gắn 1 lần cho cả trang (tránh rò bộ nhớ khi chuyển trang)
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeIn(document); });
  document.addEventListener('click', (e) => { if (!e.target.closest('.fb2, .fb-host')) closeIn(document); });
}

export function wireFeedback(root) {
  wireGlobal();
  root.classList.add('fb-host');
  const close = () => closeIn(root);
  root.addEventListener('click', (e) => {
    if (e.target.closest('.fb-pop-x')) { close(); return; }
    if (e.target.closest('.fb-pop')) return;
    const er = e.target.closest('.err[data-e]');
    const box = er && er.closest('.fb2');
    if (!er || !box) { close(); return; }
    const pop = box.querySelector('.fb-pop');
    let data = {};
    try { data = JSON.parse(box.dataset.fb || '{}'); } catch { /* bỏ qua */ }
    const c = er.dataset.c ? data[er.dataset.c] : null;
    close();
    er.classList.add('on');
    if (er.dataset.c) box.querySelectorAll(`.err[data-c="${er.dataset.c}"]`).forEach((x) => x.classList.add('on'));
    pop.innerHTML = `<button type="button" class="fb-pop-x" aria-label="Đóng">×</button>${c ? cardHTML(c) : '<div class="fb-pop-card" style="--c:#64748b"><span class="small muted">Chỗ này chưa có chú thích riêng.</span></div>'}`;
    pop.hidden = false;
    // đặt khung ngay dưới chữ được bấm
    const br = box.getBoundingClientRect();
    const rects = er.getClientRects();
    const r = [...rects].find((x) => x.left <= e.clientX && e.clientX <= x.right && x.top <= e.clientY && e.clientY <= x.bottom) || rects[rects.length - 1] || er.getBoundingClientRect();
    const w = Math.min(440, br.width - 16);
    pop.style.width = `${w}px`;
    let left = r.left - br.left;
    left = Math.max(8, Math.min(left, br.width - w - 8));
    pop.style.left = `${left}px`;
    pop.style.top = `${r.bottom - br.top + 8}px`;
    const arrow = Math.max(14, Math.min(r.left - br.left - left + Math.min(r.width / 2, 40), w - 20));
    pop.style.setProperty('--ax', `${arrow}px`);
  });
}

// ----- Đoán loại lỗi cụ thể từ lời giải thích (để thống kê) -----
const GUESS = [
  ['GRA', 'article', /mạo từ|\ba\/an\b|\bthe\b.*(thiếu|thừa)|article/i],
  ['GRA', 'tense', /\bthì\b|tense|quá khứ|hiện tại hoàn thành/i],
  ['GRA', 'sva', /hòa hợp|hoà hợp|chủ ngữ.*động từ|subject.verb/i],
  ['GRA', 'plural', /số nhiều|số ít|plural|singular/i],
  ['GRA', 'preposition', /giới từ|preposition/i],
  ['GRA', 'punctuation', /dấu câu|dấu cách|dấu chấm|dấu phẩy|punctuation|viết hoa/i],
  ['GRA', 'run_on', /câu (chạy )?dài|run.on|nối câu/i],
  ['GRA', 'fragment', /câu cụt|thiếu (động từ|chủ ngữ)|fragment/i],
  ['LR', 'spelling', /chính tả|spelling|viết sai|tên riêng/i],
  ['LR', 'collocation', /collocation|kết hợp từ/i],
  ['LR', 'word_form', /dạng từ|word form|danh từ|tính từ|trạng từ/i],
  ['LR', 'repetition', /lặp|repetit/i],
  ['LR', 'informal', /trang trọng|informal|văn nói/i],
  ['LR', 'word_choice', /dùng từ|nghĩa|word choice/i],
  ['CC', 'paragraphing', /tách đoạn|chia đoạn|đoạn văn|paragraph/i],
  ['CC', 'linking_misuse', /từ nối|linking/i],
  ['CC', 'referencing', /tham chiếu|đại từ|referenc/i],
  ['TA', 'no_overview', /(thiếu|không có|chưa có|missing)\s+overview/i],
  ['TA', 'data_error', /số liệu|data|sai số/i],
  ['TA', 'irrelevant', /không liên quan|lạc đề|irrelevant/i],
];
export function guessTag(criterion, text) {
  const g = GUESS.find(([c, , re]) => c === criterion && re.test(text));
  return g ? g[1] : `${criterion.toLowerCase()}_other`;
}

// Tạo các bản ghi lỗi (cho thống kê "Lỗi của tôi") từ ghi chú
export function deriveAnnotations(rows, submissionId) {
  const out = [];
  rows.forEach((r) => {
    if (r.section !== undefined) return;
    (r.comments || []).forEach((c, ci) => {
      if (!['TA', 'CC', 'LR', 'GRA'].includes(c.tag)) return;
      const u = (r.units || []).find((x) => x.c === ci);
      const expl = textOf(c.html).slice(0, 900);
      out.push({
        submission_id: submissionId, start_offset: 0, end_offset: 0,
        quote: (u?.wrong || '').slice(0, 300), correction: (u?.right || '').slice(0, 300),
        criterion: c.tag, tag: guessTag(c.tag, expl), explanation: expl,
      });
    });
  });
  return out;
}
