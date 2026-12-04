import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { SUPABASE_URL, SUPABASE_KEY, SITE_NAME, STUDENT_EMAIL_DOMAIN } from './config.js?v=202612041119';
import {
  CRITERIA, TAGS, tagLabel, countWords, overallBand, esc, fmtDuration, fmtDate, fmtBand,
  buildSegments, applyCorrections, aggregateErrors,
  chartBounds, analyzeChart, niceStep, parseChartText, formatChartText, DEGREE_WORDS, analyzeSlice, analyzeCell, isAverageRow,
} from './core.js?v=202612041119';
import { parsePastedFeedback, feedbackHTML, feedbackLegendHTML, wireFeedback, deriveAnnotations, FB_TAGS, cleanHTML, cleanPaste, buildDocRows, docToEditor, splitTag } from './feedback.js?v=202612041119';

// =====================================================================
//  KHỞI TẠO
// =====================================================================
const $app = document.getElementById('app');
const $nav = document.getElementById('nav');
const $topbar = document.getElementById('topbar');
document.title = SITE_NAME;
document.getElementById('brand').textContent = SITE_NAME;

const configured = !SUPABASE_URL.includes('YOUR-PROJECT') && !SUPABASE_KEY.includes('YOUR-');
const sb = configured ? createClient(SUPABASE_URL, SUPABASE_KEY) : null;

const state = {
  user: null,
  profile: null,
  routeToken: 0,
  cleanups: [],
};

function onCleanup(fn) { state.cleanups.push(fn); }
function runCleanups() {
  const list = state.cleanups.splice(0);
  list.forEach((fn) => { try { fn(); } catch (e) { console.error(e); } });
  closeAllModals();
}

// =====================================================================
//  TIỆN ÍCH GIAO DIỆN
// =====================================================================
function toast(msg, type = '', ms = 3200) {
  const el = document.createElement('div');
  el.className = 'toast ' + type;
  el.textContent = msg;
  document.getElementById('toast-root').appendChild(el);
  setTimeout(() => el.remove(), ms);
}

const openModals = new Set();
function modal({ title, body, actions = [{ label: 'Đóng', value: true }], dismissable = true, onMount, wide = false }) {
  return new Promise((resolve) => {
    const wrap = document.createElement('div');
    wrap.className = 'modal-backdrop';
    wrap.innerHTML = `
      <div class="modal${wide ? ' wide' : ''}" role="dialog" aria-modal="true">
        ${title ? `<h2>${title}</h2>` : ''}
        <div class="modal-body">${body || ''}</div>
        <div class="actions">
          ${actions.map((a, i) => `<button class="btn ${a.cls || ''}" data-i="${i}">${a.label}</button>`).join('')}
        </div>
      </div>`;
    const finish = (v) => { openModals.delete(entry); wrap.remove(); resolve(v); };
    const entry = { close: () => finish(null) };
    openModals.add(entry);
    wrap.querySelectorAll('.actions button').forEach((b) => {
      b.addEventListener('click', () => finish(actions[Number(b.dataset.i)].value));
    });
    if (dismissable) wrap.addEventListener('click', (e) => { if (e.target === wrap) finish(null); });
    document.getElementById('modal-root').appendChild(wrap);
    if (onMount) onMount(wrap, finish);
  });
}
function closeAllModals() { [...openModals].forEach((m) => m.close()); }

function confirmBox(title, body, okLabel = 'Đồng ý', cls = '') {
  return modal({
    title, body,
    actions: [{ label: 'Huỷ', value: false, cls: 'ghost' }, { label: okLabel, value: true, cls }],
  });
}

function renderError(msg) {
  $app.innerHTML = `<div class="card"><div class="error-box">${esc(msg)}</div>
    <p style="margin-top:12px"><a href="#/">← Về trang chính</a></p></div>`;
}

function critBadge(c) {
  return `<span class="badge crit" style="background:${CRITERIA[c]?.color || '#888'}">${c}</span>`;
}

async function fetchAll(build) {
  const out = [];
  const size = 1000;
  for (let from = 0; ; from += size) {
    const { data, error } = await build().range(from, from + size - 1);
    if (error) throw error;
    out.push(...data);
    if (data.length < size) break;
  }
  return out;
}

// Biểu đồ đường SVG đơn giản
function lineChart({ series, xLabels, yMin = 0, yMax, yStep, width = 640, height = 230 }) {
  const padL = 36, padR = 14, padT = 12, padB = 30;
  const n = xLabels.length;
  const W = width - padL - padR;
  const H = height - padT - padB;
  const x = (i) => padL + (n <= 1 ? W / 2 : (i * W) / (n - 1));
  const y = (v) => padT + H - ((v - yMin) / (yMax - yMin || 1)) * H;
  let g = '';
  for (let v = yMin; v <= yMax + 1e-9; v += yStep) {
    g += `<line x1="${padL}" x2="${width - padR}" y1="${y(v)}" y2="${y(v)}" stroke="#ece9e2"/>`;
    g += `<text x="${padL - 6}" y="${y(v) + 4}" font-size="11" text-anchor="end" fill="#8a8f97">${+v.toFixed(1)}</text>`;
  }
  const every = Math.max(1, Math.ceil(n / 8));
  xLabels.forEach((lb, i) => {
    if (i % every === 0 || i === n - 1) {
      g += `<text x="${x(i)}" y="${height - 8}" font-size="11" text-anchor="middle" fill="#8a8f97">${esc(lb)}</text>`;
    }
  });
  series.forEach((s) => {
    let d = '';
    let pen = false;
    s.values.forEach((v, i) => {
      if (v === null || v === undefined || Number.isNaN(v)) { pen = false; return; }
      d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)} `;
      pen = true;
    });
    g += `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="${s.width || 2}" stroke-linejoin="round" stroke-linecap="round"/>`;
    if (s.dots !== false) {
      s.values.forEach((v, i) => {
        if (v === null || v === undefined) return;
        g += `<circle cx="${x(i)}" cy="${y(v)}" r="3" fill="${s.color}"><title>${esc(s.name)}: ${v}</title></circle>`;
      });
    }
  });
  const legend = series.length > 1
    ? `<div class="row small" style="margin-top:6px">${series.map((s) =>
      `<span><span style="display:inline-block;width:10px;height:10px;border-radius:2px;background:${s.color};margin-right:4px"></span>${esc(s.name)}</span>`).join('')}</div>`
    : '';
  return `<svg class="chart" viewBox="0 0 ${width} ${height}" role="img">${g}</svg>${legend}`;
}

function barRows(items, max) {
  if (!items.length) return '<div class="empty">Chưa có dữ liệu</div>';
  const m = max || Math.max(...items.map((i) => i.value), 1);
  return items.map((i) => `
    <div class="bar-row">
      <div>${i.label}</div>
      <div class="bar"><span style="width:${(i.value / m) * 100}%; --c:${i.color || 'var(--accent)'}"></span></div>
      <div class="num">${i.value}</div>
    </div>`).join('');
}

// Hiển thị bài viết có tô màu lỗi (text giữ nguyên để tính vị trí chính xác)
function highlightedHTML(text, anns) {
  return buildSegments(text, anns).map((s) => {
    if (!s.anns.length) return esc(s.text);
    const a = s.anns[s.anns.length - 1];
    const ids = s.anns.map((x) => x.id).join(',');
    return `<mark data-ids="${ids}" style="--c:${CRITERIA[a.criterion]?.color || '#888'}">${esc(s.text)}</mark>`;
  }).join('');
}

function correctedHTML(text, anns) {
  return applyCorrections(text, anns).map((p) => (p.type === 'fix'
    ? `<mark style="--c:#15803d" title="Sửa từ: ${esc(p.ann.quote)}">${esc(p.text)}</mark>`
    : esc(p.text))).join('');
}

function errorItemHTML(a, { deletable = false } = {}) {
  const c = CRITERIA[a.criterion];
  const general = !(a.end_offset > a.start_offset);
  return `
    <div class="err-item" data-id="${a.id}" style="--c:${c?.color}">
      <div class="row between">
        <div class="row" style="gap:6px">${critBadge(a.criterion)} <strong>${esc(tagLabel(a.criterion, a.tag))}</strong></div>
        ${deletable ? `<button class="btn ghost small" data-del="${a.id}">Xoá</button>` : ''}
      </div>
      <div style="margin-top:6px">
        ${general ? '<span class="muted small">(Nhận xét chung cho toàn bài)</span>'
    : `<span class="wrong">${esc(a.quote)}</span>`}
        ${(a.correction || '').trim() ? ` → <span class="right">${esc(a.correction)}</span>` : ''}
      </div>
      ${(a.explanation || '').trim() ? `<div class="expl">💡 ${esc(a.explanation)}</div>` : ''}
    </div>`;
}

// Liên kết 2 chiều: bấm chỗ tô màu ↔ bấm mục lỗi
function wireEssayAndList(essayEl, listEl) {
  const focus = (id, scrollTarget) => {
    essayEl.querySelectorAll('mark.focus').forEach((m) => m.classList.remove('focus'));
    listEl.querySelectorAll('.err-item.focus').forEach((m) => m.classList.remove('focus'));
    essayEl.querySelectorAll('mark[data-ids]').forEach((m) => {
      if (m.dataset.ids.split(',').includes(String(id))) m.classList.add('focus');
    });
    const item = listEl.querySelector(`.err-item[data-id="${id}"]`);
    if (item) item.classList.add('focus');
    if (scrollTarget === 'list' && item) item.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    if (scrollTarget === 'essay') {
      const m = essayEl.querySelector('mark.focus');
      if (m) m.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };
  essayEl.addEventListener('click', (e) => {
    const m = e.target.closest('mark[data-ids]');
    if (m && window.getSelection().isCollapsed) focus(m.dataset.ids.split(',').pop(), 'list');
  });
  listEl.addEventListener('click', (e) => {
    if (e.target.closest('[data-del]')) return;
    const it = e.target.closest('.err-item');
    if (it) focus(it.dataset.id, 'essay');
  });
}

// =====================================================================
//  ĐĂNG NHẬP / PHIÊN
// =====================================================================
async function setSession(session) {
  const newId = session?.user?.id || null;
  if (newId === (state.user?.id || null) && (state.profile || !newId)) return false;
  state.user = session?.user || null;
  state.profile = null;
  if (state.user) {
    const { data } = await sb.from('profiles').select('*').eq('id', state.user.id).maybeSingle();
    state.profile = data || null;
  }
  return true;
}

// Nén ảnh trước khi tải lên: tối đa 1400px, WebP chất lượng 80 (ảnh SVG/GIF giữ nguyên)
async function compressImage(file) {
  if (!/^image\/(png|jpe?g|webp|bmp)$/i.test(file.type)) return file;
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 1400 / bmp.width);
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * scale);
    c.height = Math.round(bmp.height * scale);
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise((res) => c.toBlob(res, 'image/webp', 0.8));
    return blob && blob.size < file.size ? blob : file;
  } catch { return file; }
}

// Gợi ý khi CSDL chưa được cập nhật bản mới
function dbHint(error) {
  const m = error?.message || String(error);
  if (/column|relation|does not exist|schema cache/i.test(m)) return 'Cơ sở dữ liệu chưa được cập nhật. Hãy chạy lại file schema.sql mới trong Supabase → SQL Editor. (' + m + ')';
  return 'Lỗi: ' + m;
}

// ---------- Chế độ cho phép dán (giáo viên bật/tắt) ----------
const FOREVER = '2999-12-31T00:00:00Z';
async function fetchPasteSetting() {
  const { data, error } = await sb.from('app_settings').select('allow_paste_until').eq('id', 1).maybeSingle();
  if (error) return { until: 0, error };
  return { until: data?.allow_paste_until ? new Date(data.allow_paste_until).getTime() : 0, error: null };
}
const isForever = (t) => t > Date.now() + 365 * 24 * 3600e3;
const hhmm = (t) => new Date(t).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
function pasteStatusText(t) {
  if (!t || t <= Date.now()) return null;
  return isForever(t) ? 'cho đến khi giáo viên tắt' : `đến ${hhmm(t)}`;
}

let pillTimer = null;
async function refreshPastePill() {
  const pill = document.getElementById('paste-pill');
  if (!pill) return;
  if (!state.profile || state.profile.role !== 'teacher') { pill.hidden = true; return; }
  pill.hidden = false;
  const { until, error } = await fetchPasteSetting();
  pill.dataset.until = String(until);
  pill.dataset.error = error ? '1' : '';
  const st = pasteStatusText(until);
  pill.classList.toggle('on', !!st);
  pill.textContent = error ? '📋 Dán: chưa cài' : st ? `📋 Đang cho phép dán ${isForever(until) ? '' : '· ' + hhmm(until)}` : '🔒 Đang chặn dán';
}

async function openPasteControl() {
  const pill = document.getElementById('paste-pill');
  if (pill.dataset.error) {
    await modal({
      title: 'Chưa cài chức năng cho phép dán',
      body: '<p>Hãy chạy đoạn SQL "app_settings" trong Supabase → SQL Editor (Claude đã gửi cho bạn), rồi tải lại trang.</p>',
    });
    return;
  }
  const until = Number(pill.dataset.until || 0);
  const st = pasteStatusText(until);
  let picked = null;
  const choice = await modal({
    title: '📋 Chế độ dán văn bản',
    body: `
      <p>Hiện tại: ${st ? `<strong style="color:var(--ok)">học sinh được phép dán ${esc(st)}</strong>` : '<strong>đang chặn dán</strong> (mặc định)'}.</p>
      <p class="small muted">Áp dụng cho tất cả học sinh, có hiệu lực trong vòng 30 giây (kể cả với em đang viết dở). Dù được phép, số lần dán vẫn được ghi vào bài để bạn biết khi chấm. Hết giờ hẹn, web tự quay lại chặn dán.</p>
      <div class="paste-choices">
        <button class="btn ghost" data-v="20">Cho phép 20 phút</button>
        <button class="btn ghost" data-v="40">Cho phép 40 phút</button>
        <button class="btn ghost" data-v="60">Cho phép 60 phút</button>
        <button class="btn ghost" data-v="forever">Cho phép đến khi tôi tắt</button>
      </div>`,
    actions: [
      { label: 'Đóng', value: null, cls: 'ghost' },
      ...(st ? [{ label: '🔒 Chặn dán lại ngay', value: 'off', cls: 'orange' }] : []),
    ],
    onMount: (root) => {
      root.querySelectorAll('[data-v]').forEach((b) => b.addEventListener('click', () => {
        picked = b.dataset.v;
        root.querySelector('.actions button').click();
      }));
    },
  });
  const v = picked || choice;
  if (!v) return;
  const iso = v === 'off' ? null : v === 'forever' ? FOREVER : new Date(Date.now() + Number(v) * 60000).toISOString();
  const { error } = await sb.from('app_settings').upsert({ id: 1, allow_paste_until: iso });
  if (error) { toast('Không lưu được: ' + error.message, 'error', 7000); return; }
  toast(v === 'off' ? '🔒 Đã chặn dán lại' : v === 'forever' ? '📋 Đã cho phép dán (đến khi bạn tắt)' : `📋 Đã cho phép dán trong ${v} phút`, 'ok', 4000);
  refreshPastePill();
}

function renderNav() {
  if (!state.user || !state.profile) { $topbar.hidden = true; return; }
  $topbar.hidden = false;
  document.getElementById('user-name').textContent =
    state.profile.full_name + (state.profile.role === 'teacher' ? ' (Giáo viên)' : '');
  const links = state.profile.role === 'teacher'
    ? [['#/t/queue', 'Bài chờ chấm'], ['#/t/prompts', 'Đề bài'], ['#/t/samples', 'Bài mẫu'], ['#/t/students', 'Lớp học'], ['#/templates', 'Mẫu câu'], ['#/t/stats', 'Thống kê lỗi']]
    : [['#/home', 'Đề bài & bài đã nộp'], ['#/stats', 'Lỗi của tôi']];
  const cur = location.hash.split('?')[0];
  $nav.innerHTML = links.map(([h, t]) => `<a href="${h}" class="${cur.startsWith(h) ? 'active' : ''}">${t}</a>`).join('');
  refreshPastePill();
  if (!pillTimer) pillTimer = setInterval(refreshPastePill, 30000);
}
document.getElementById('paste-pill')?.addEventListener('click', () => openPasteControl());

document.getElementById('logout').addEventListener('click', async () => {
  await sb.auth.signOut();
  location.hash = '#/';
});

function viewAuth() {
  $app.innerHTML = `
    <div class="auth-wrap">
      <h1>${esc(SITE_NAME)}</h1>
      <p class="sub">Luyện viết IELTS – giáo viên chấm & chữa chi tiết</p>
      <div class="card">
        <form id="auth-form" class="stack">
          <div class="field"><label>Tên đăng nhập</label>
            <input type="text" name="login" required autocomplete="username" autocapitalize="off" spellcheck="false" placeholder="vd: anh.oi10">
            <div class="hint">Giáo viên cung cấp tên đăng nhập và mật khẩu cho bạn.</div></div>
          <div class="field"><label>Mật khẩu</label><input type="password" name="password" required autocomplete="current-password"></div>
          <div id="auth-msg"></div>
          <button class="btn" type="submit" id="auth-submit" style="width:100%;justify-content:center">Đăng nhập</button>
        </form>
      </div>
    </div>`;
  const form = document.getElementById('auth-form');
  const msg = document.getElementById('auth-msg');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(form);
    const login = String(f.get('login')).trim().toLowerCase();
    const password = String(f.get('password'));
    // Giáo viên đăng nhập bằng email thật; học sinh dùng tên đăng nhập
    const email = login.includes('@') ? login : `${login}@${STUDENT_EMAIL_DOMAIN}`;
    const btn = document.getElementById('auth-submit');
    btn.disabled = true;
    msg.innerHTML = '';
    try {
      const { error } = await sb.auth.signInWithPassword({ email, password });
      if (error) throw error;
    } catch (err) {
      let text = err.message || String(err);
      if (/invalid login credentials/i.test(text)) text = 'Sai tên đăng nhập hoặc mật khẩu.';
      msg.innerHTML = `<div class="error-box">${esc(text)}</div>`;
    } finally {
      btn.disabled = false;
    }
  });
}

// =====================================================================
//  ĐỊNH TUYẾN
// =====================================================================
const routes = [
  [/^#\/?$/, 'any', homeRedirect],
  [/^#\/home$/, 'student', viewStudentHome],
  [/^#\/write\/(\d+)$/, 'student', viewWrite],
  [/^#\/result\/(\d+)$/, 'any', viewResult],
  [/^#\/stats$/, 'student', viewMyStats],
  [/^#\/templates$/, 'teacher', viewTemplates],
  [/^#\/t\/queue$/, 'teacher', viewQueue],
  [/^#\/t\/grade\/(\d+)$/, 'teacher', viewGrade],
  [/^#\/t\/prompts$/, 'teacher', viewPrompts],
  [/^#\/t\/prompt\/(new|\d+)$/, 'teacher', viewPromptEdit],
  [/^#\/t\/students$/, 'teacher', viewStudents],
  [/^#\/t\/stats$/, 'teacher', viewClassStats],
  [/^#\/t\/samples$/, 'teacher', viewSamples],
  [/^#\/t\/sample\/(new|\d+)$/, 'teacher', viewSampleEdit],
  [/^#\/sample\/(\d+)$/, 'any', viewSample],
];

async function route() {
  runCleanups();
  const token = ++state.routeToken;
  const ctx = { alive: () => token === state.routeToken };
  window.scrollTo(0, 0);

  if (!state.user) { renderNav(); viewAuth(); return; }
  if (!state.profile) {
    renderNav();
    renderError('Không tìm thấy hồ sơ tài khoản. Hãy thử đăng xuất rồi đăng nhập lại, hoặc báo giáo viên.');
    $topbar.hidden = false;
    return;
  }
  const [path, qs] = (location.hash || '#/').split('?');
  ctx.query = new URLSearchParams(qs || '');
  renderNav();
  for (const [re, role, view] of routes) {
    const m = path.match(re);
    if (!m) continue;
    if (role !== 'any' && role !== state.profile.role) { homeRedirect(); return; }
    ctx.params = m.slice(1);
    $app.innerHTML = '<div class="loading">Đang tải…</div>';
    try { await view(ctx); } catch (e) {
      console.error(e);
      if (ctx.alive()) renderError('Có lỗi xảy ra: ' + (e.message || e));
    }
    return;
  }
  homeRedirect();
}

function homeRedirect() {
  location.hash = state.profile?.role === 'teacher' ? '#/t/queue' : '#/home';
}

// =====================================================================
//  HỌC SINH: TRANG CHÍNH
// =====================================================================
async function viewStudentHome(ctx) {
  const [{ data: prompts, error: e1 }, { data: subs, error: e2 }, samples] = await Promise.all([
    sb.from('prompts').select('id, task_type, category, title, prompt, time_limit_min, min_words, created_at')
      .eq('is_active', true).order('created_at', { ascending: false }),
    sb.from('submissions').select('id, prompt_id, status, band_overall, submitted_at, revision_of, word_count')
      .eq('student_id', state.user.id).order('submitted_at', { ascending: false }),
    fetchAll(() => sb.from('teacher_samples').select('id, prompt_id').order('created_at')).catch(() => []),
  ]);
  if (!ctx.alive()) return;
  if (e1 || e2) throw (e1 || e2);
  const titleOf = Object.fromEntries(prompts.map((p) => [p.id, p]));
  const pending = subs.filter((s) => s.status === 'submitted').length;

  $app.innerHTML = `
    <div class="page-head">
      <div><h1>Xin chào, ${esc(state.profile.full_name)} 👋</h1>
      <p class="muted">Chọn một đề để luyện viết. Đã nộp ${subs.length} bài${pending ? ` · ${pending} bài đang chờ chấm` : ''}.</p></div>
      <a class="btn ghost" href="#/stats">Xem lỗi hay mắc →</a>
    </div>
    <div class="row filter-bar">
      <div class="tabs" id="ftabs" style="margin:0">
        <button class="active" data-f="all">Tất cả</button>
        <button data-f="task1">Task 1</button>
        <button data-f="task2">Task 2</button>
      </div>
      <select id="fcat" class="filter-select"><option value="">Mọi dạng bài</option>${[...new Set(prompts.map((p) => p.category).filter(Boolean))].sort().map((c) => `<option>${esc(c)}</option>`).join('')}</select>
      <select id="fdone" class="filter-select"><option value="">Tất cả đề</option><option value="todo">Chưa làm</option><option value="done">Đã làm</option></select>
      <input type="search" id="fsearch" class="filter-search" placeholder="🔎 Tìm đề…">
    </div>
    <div class="grid cols-3" id="plist"></div>
    <h2 style="margin-top:32px">Bài đã nộp</h2>
    <div class="card">${subs.length ? `
      <table class="list"><thead><tr><th>Ngày nộp</th><th>Đề</th><th>Số từ</th><th>Trạng thái</th><th>Band</th></tr></thead>
      <tbody>${subs.map((s) => `
        <tr class="clickable" data-href="#/result/${s.id}">
          <td>${fmtDate(s.submitted_at)}</td>
          <td>${esc(titleOf[s.prompt_id]?.title || 'Đề đã ẩn')}${s.revision_of ? ' <span class="badge">Bài viết lại</span>' : ''}</td>
          <td>${s.word_count}</td>
          <td>${s.status === 'graded' ? '<span class="badge graded">Đã chấm</span>' : '<span class="badge submitted">Chờ chấm</span>'}</td>
          <td><strong>${fmtBand(s.band_overall)}</strong></td>
        </tr>`).join('')}</tbody></table>` : '<div class="empty">Bạn chưa nộp bài nào.</div>'}
    </div>`;

  let curF = 'all';
  const renderList = (f = curF) => {
    curF = f;
    const q = (document.getElementById('fsearch').value || '').trim().toLowerCase();
    const cat = document.getElementById('fcat').value;
    const done = document.getElementById('fdone').value;
    const doneSet = new Set(subs.map((x) => x.prompt_id));
    const list = prompts.filter((p) => (f === 'all' || p.task_type === f)
      && (!cat || p.category === cat)
      && (!done || (done === 'done') === doneSet.has(p.id))
      && (!q || `${p.title} ${p.prompt} ${p.category}`.toLowerCase().includes(q)));
    document.getElementById('plist').innerHTML = list.length ? list.map((p) => {
      const mine = subs.filter((s) => s.prompt_id === p.id);
      const best = Math.max(...mine.map((s) => Number(s.band_overall) || 0), 0);
      return `
        <div class="card prompt-card">
          <div class="row" style="gap:6px">
            <span class="badge ${p.task_type}">${p.task_type === 'task1' ? 'Task 1' : 'Task 2'}</span>
            ${p.category ? `<span class="badge">${esc(p.category)}</span>` : ''}
          </div>
          <h3>${esc(p.title)}</h3>
          <div class="excerpt">${esc(p.prompt)}</div>
          <div class="small muted">⏱ ${p.time_limit_min} phút · tối thiểu ${p.min_words} từ
            ${mine.length ? ` · đã viết ${mine.length} lần${best ? `, cao nhất ${fmtBand(best)}` : ''}` : ''}</div>
          <div class="row"><a class="btn" href="#/write/${p.id}">Viết bài</a>${(() => { const sm = samples.filter((x) => x.prompt_id === p.id); return sm.length ? `<a class="btn ghost" href="#/sample/${sm[0].id}">📘 Bài mẫu${sm.length > 1 ? ' (' + sm.length + ')' : ''}</a>` : ''; })()}</div>
        </div>`;
    }).join('') : `<div class="empty">${prompts.length ? 'Không có đề nào khớp với bộ lọc.' : 'Giáo viên chưa mở đề nào cho lớp của bạn.'}</div>`;
  };
  renderList('all');
  ['fcat', 'fdone'].forEach((id) => document.getElementById(id).addEventListener('change', () => renderList()));
  let st;
  document.getElementById('fsearch').addEventListener('input', () => { clearTimeout(st); st = setTimeout(() => renderList(), 150); });
  document.querySelectorAll('#ftabs button').forEach((b) => b.addEventListener('click', () => {
    document.querySelectorAll('#ftabs button').forEach((x) => x.classList.toggle('active', x === b));
    renderList(b.dataset.f);
  }));
  $app.querySelectorAll('tr[data-href]').forEach((tr) => tr.addEventListener('click', () => { location.hash = tr.dataset.href; }));
}

// =====================================================================
//  HỌC SINH: VIẾT BÀI
// =====================================================================
function loadDraft(key) {
  try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; }
}
function saveDraft(key, d) {
  try { localStorage.setItem(key, JSON.stringify(d)); } catch { /* bộ nhớ đầy/bị chặn */ }
}

// Hiển thị mẫu câu: [chỗ cần điền] được tô màu
// =====================================================================
//  BIỂU ĐỒ ĐƯỜNG BẤM ĐƯỢC
// =====================================================================
const KIND_LABELS = {
  intro: 'Mở bài', overview: 'Overview', start: 'Điểm khởi đầu', rise: 'Tăng', fall: 'Giảm', stable: 'Ổn định',
  peak: 'Đạt đỉnh', trough: 'Chạm đáy', fluctuate: 'Dao động', end: 'Điểm kết thúc', future: 'Số liệu dự đoán',
  degree: 'Mức độ thay đổi', time: 'Mốc thời gian', connector: 'Từ nối', phases: 'Hai giai đoạn & bước ngoặt',
  single: 'Mô tả 1 số liệu', compare: 'So sánh 2 số liệu', rank: 'Xếp hạng', similar: 'Tương đồng / bằng nhau',
};
const STATIC_CATS = ['Pie chart', 'Bar chart', 'Table', 'Mixed charts', 'Static'];
const isPie = (c) => !!(c && c.type === 'pie');
const isTable = (c) => !!(c && c.type === 'table');
const isStaticChart = (c) => isPie(c) || isTable(c);
const DYNAMIC_CATS = ['Line graph', 'Bar chart', 'Table', 'Mixed charts', 'Dynamic'];
const NOW_YEAR = new Date().getFullYear();
const hasChart = (p) => !!(p && p.chart && Array.isArray(p.chart.series) && p.chart.series.length);
const fmtVal = (v, unit) => `${+Number(v).toFixed(2)}${unit === '%' ? '%' : unit ? ' ' + unit : ''}`;

function chartSVG(chart, opts = {}) {
  if (isPie(chart)) return pieSVG(chart, opts);
  if (isTable(chart)) return tableChartHTML(chart, opts);
  const { interactive = false } = opts;
  const b = chartBounds(chart);
  const { segments, points } = analyzeChart(chart);
  const W = 640, H = 380, L = 46, R = 16, T = 44, B = 40;
  const x = (v) => L + ((v - b.xMin) / ((b.xMax - b.xMin) || 1)) * (W - L - R);
  const y = (v) => T + (1 - (v - b.yMin) / ((b.yMax - b.yMin) || 1)) * (H - T - B);
  let g = `<text x="${L}" y="20" font-size="15" font-weight="700" fill="#1f2328">${esc(chart.title || '')}</text>`;
  for (let v = b.yMin; v <= b.yMax + 1e-9; v += b.yStep) {
    g += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="#e5e2db"/>`;
    g += `<text x="${L - 7}" y="${y(v) + 4}" font-size="11.5" text-anchor="end" fill="#555">${+v.toFixed(2)}</text>`;
  }
  if (chart.unit) g += `<text x="${L - 7}" y="${T - 12}" font-size="12" text-anchor="end" font-weight="700" fill="#555">${esc(chart.unit)}</text>`;
  const xs = [...new Set(chart.series.flatMap((se) => se.points.map((pt) => pt[0])))].sort((a, c) => a - c);
  const gaps = xs.slice(1).map((v, i) => +(v - xs[i]).toFixed(6));
  let ticks;
  if (xs.length >= 2 && xs.length <= 13 && gaps.every((gp) => gp === gaps[0])) {
    ticks = new Set(xs); // mốc đều nhau (vd 1990, 1992…) → dùng đúng các năm có số liệu
  } else {
    const step = xs.every(Number.isInteger) ? Math.max(1, Math.round(b.xStep)) : b.xStep;
    ticks = new Set([b.xMin, b.xMax]);
    for (let v = Math.ceil(b.xMin / step) * step; v <= b.xMax; v += step) ticks.add(v);
  }
  [...ticks].sort((a, c) => a - c).forEach((v, i, arr) => {
    if (i > 0 && x(v) - x(arr[i - 1]) < 28) return;
    g += `<text x="${x(v)}" y="${H - B + 18}" font-size="11.5" text-anchor="middle" fill="#555">${v}</text>`;
  });
  g += `<line x1="${L}" x2="${L}" y1="${T}" y2="${H - B}" stroke="#888"/><line x1="${L}" x2="${W - R}" y1="${H - B}" y2="${H - B}" stroke="#888"/>`;
  if (NOW_YEAR > b.xMin && NOW_YEAR < b.xMax) {
    g += `<rect x="${x(NOW_YEAR)}" y="${T}" width="${x(b.xMax) - x(NOW_YEAR)}" height="${H - B - T}" fill="#fff7ed" opacity=".55"/>`;
    g += `<line x1="${x(NOW_YEAR)}" x2="${x(NOW_YEAR)}" y1="${T}" y2="${H - B}" stroke="#f59e0b" stroke-dasharray="4 4"/>`;
    g += `<text x="${x(NOW_YEAR) + 5}" y="${T + 13}" font-size="10.5" fill="#b45309">dự đoán →</text>`;
  }
  segments.forEach((sg, i) => {
    const c = chart.series[sg.series].color;
    g += `<line class="seg" data-seg="${i}" x1="${x(sg.x1)}" y1="${y(sg.y1)}" x2="${x(sg.x2)}" y2="${y(sg.y2)}" stroke="${c}" stroke-width="3" stroke-linecap="round"/>`;
  });
  points.forEach((pt, i) => {
    const c = chart.series[pt.series].color;
    g += `<circle class="pt" data-pt="${i}" cx="${x(pt.x)}" cy="${y(pt.y)}" r="${interactive ? 4 : 2.5}" fill="#fff" stroke="${c}" stroke-width="2"><title>${esc(chart.series[pt.series].name)} · ${pt.x}: ${fmtVal(pt.y, chart.unit)}</title></circle>`;
  });
  if (interactive) {
    segments.forEach((sg, i) => {
      g += `<line class="seg-hit" data-seg="${i}" x1="${x(sg.x1)}" y1="${y(sg.y1)}" x2="${x(sg.x2)}" y2="${y(sg.y2)}" stroke="transparent" stroke-width="16"><title>Bấm để xem mẫu câu</title></line>`;
    });
    points.forEach((pt, i) => {
      g += `<circle class="pt-hit" data-pt="${i}" cx="${x(pt.x)}" cy="${y(pt.y)}" r="10" fill="transparent"><title>${esc(chart.series[pt.series].name)} · ${pt.x}: ${fmtVal(pt.y, chart.unit)}</title></circle>`;
    });
  }
  const legend = `<div class="chart-legend">${chart.series.map((s) => `<span><i style="background:${s.color}"></i>${esc(s.name)}</span>`).join('')}</div>`;
  return `<svg class="chart line-chart ${interactive ? 'interactive' : ''}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(chart.title || 'Biểu đồ')}">${g}</svg>${legend}`;
}

// ---------- Biểu đồ tròn ----------
function lightColor(hex) {
  const h = hex.replace('#', '');
  const f = h.length === 3 ? h.split('').map((c) => c + c).join('') : h.slice(0, 6);
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(f.slice(i, i + 2), 16));
  return (r * 299 + g * 587 + b * 114) / 1000 > 150;
}
function pieSVG(chart, { interactive = false } = {}) {
  const n = chart.series.length;
  const W = 640;
  const colW = W / n;
  const R = Math.min(118, colW / 2 - 14);
  const H = R * 2 + 70;
  let g = chart.title ? `<text x="${W / 2}" y="18" font-size="14" font-weight="700" text-anchor="middle" fill="#1f2328">${esc(chart.title)}</text>` : '';
  chart.series.forEach((s, si) => {
    const cx = colW * si + colW / 2;
    const cy = (chart.title ? 40 : 26) + R + 14;
    g += `<text x="${cx}" y="${cy - R - 12}" font-size="14.5" font-weight="800" text-anchor="middle" fill="#1e293b">${esc(s.name)}</text>`;
    const total = s.values.reduce((a, b) => a + b, 0) || 1;
    let ang = -Math.PI / 2;
    s.values.forEach((v, ci) => {
      const a0 = ang;
      const a1 = ang + (v / total) * Math.PI * 2;
      ang = a1;
      const col = chart.categories[ci].color;
      const large = a1 - a0 > Math.PI ? 1 : 0;
      const p0 = [cx + R * Math.cos(a0), cy + R * Math.sin(a0)];
      const p1 = [cx + R * Math.cos(a1), cy + R * Math.sin(a1)];
      const d = v >= total ? `M ${cx - R} ${cy} a ${R} ${R} 0 1 0 ${2 * R} 0 a ${R} ${R} 0 1 0 ${-2 * R} 0`
        : `M ${cx} ${cy} L ${p0[0].toFixed(2)} ${p0[1].toFixed(2)} A ${R} ${R} 0 ${large} 1 ${p1[0].toFixed(2)} ${p1[1].toFixed(2)} Z`;
      const mid = (a0 + a1) / 2;
      const tip = `${s.name} · ${chart.categories[ci].name}: ${fmtVal(v, chart.unit)}`;
      g += `<path class="slice" data-slice="${si}:${ci}" d="${d}" fill="${col}" stroke="#fff" stroke-width="1.5" style="--dx:${(Math.cos(mid) * 7).toFixed(1)}px;--dy:${(Math.sin(mid) * 7).toFixed(1)}px"><title>${esc(tip)}</title></path>`;
      if (v / total >= 0.035) {
        const lx = cx + R * 0.64 * Math.cos(mid);
        const ly = cy + R * 0.64 * Math.sin(mid) + 4;
        g += `<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" font-size="${R > 90 ? 13 : 11}" font-weight="800" text-anchor="middle" fill="${lightColor(col) ? '#1f2328' : '#fff'}" pointer-events="none">${fmtVal(v, chart.unit)}</text>`;
      }
    });
  });
  const legend = `<div class="chart-legend">${chart.categories.map((c) => `<span><i class="sq" style="background:${c.color}"></i>${esc(c.name)}</span>`).join('')}</div>`;
  return `<svg class="chart pie-chart ${interactive ? 'interactive' : ''}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(chart.title || 'Biểu đồ tròn')}">${g}</svg>${legend}`;
}

// ---------- Bảng số liệu ----------
// decimals = null → hiện số đúng như nhập (33 và 43.6); có decimals → cố định số lẻ (38.0)
const fmtCell = (v, chart) => (chart.decimals === null || chart.decimals === undefined
  ? String(+Number(v).toFixed(2)) : Number(v).toFixed(chart.decimals));
const pctSuffix = (chart) => (chart.unit === '%' ? '%' : '');
function tableChartHTML(chart, opts = {}) {
  if (chart.display === 'bar') return barChartSVG(chart, opts);
  const { interactive = false } = opts;
  return `<div class="data-tables ${interactive ? 'interactive' : ''}">${chart.series.map((t, ti) => `
    ${t.name ? `<div class="dt-title">${esc(t.name)}</div>` : ''}
    <table class="dt">
      <thead><tr><th>${esc(chart.rowLabel || 'Country')}</th>${t.columns.map((c) => `<th>${esc(c)}</th>`).join('')}</tr></thead>
      <tbody>${t.rows.map((r, ri) => `<tr class="${isAverageRow(r.name) ? 'avg' : ''}"><td class="rh">${esc(r.name)}</td>${r.values.map((v, ci) =>
        `<td class="cell" data-cell="${ti}:${ri}:${ci}" title="${esc(`${r.name} · ${t.columns[ci]}: ${fmtCell(v, chart)}${pctSuffix(chart) || ' ' + (chart.unit || '')}`)}">${fmtCell(v, chart)}${pctSuffix(chart)}</td>`).join('')}</tr>`).join('')}</tbody>
    </table>`).join('')}${chart.unit && chart.unit !== '%' ? `<div class="small muted" style="text-align:right">Đơn vị: ${esc(chart.unit)}</div>` : ''}</div>`;
}

// ---------- Biểu đồ cột (dữ liệu như bảng: hàng = nhóm, cột = series) ----------
const BAR_COLORS = ['#f59e0b', '#86d9b6', '#3b82f6', '#ef4444', '#8b5cf6', '#14b8a6'];
function barChartSVG(chart, { interactive = false } = {}) {
  const t = chart.series[0];
  const cols = t.columns, rows = t.rows;
  const colors = cols.map((c, i) => chart.colors?.[c] || BAR_COLORS[i % BAR_COLORS.length]);
  const max = Math.max(...rows.flatMap((r) => r.values), 0);
  const step = niceStep(max, 5);
  const top = Math.ceil(max / step) * step || 1;
  const horiz = chart.orientation !== 'vertical';
  const f = (v) => fmtCell(v, chart) + pctSuffix(chart);
  const tip = (r, ci) => `${r.name} · ${cols[ci]}: ${f(r.values[ci])}${chart.unit && chart.unit !== '%' ? ' ' + chart.unit : ''}`;
  let g = '';
  let W, H;
  if (horiz) {
    const L = 104, R = 18, T = 10, barH = Math.max(12, Math.min(20, 110 / cols.length)), gap = 12;
    const groupH = barH * cols.length + gap;
    W = 500; H = T + groupH * rows.length + 34;
    const x = (v) => L + (v / top) * (W - L - R);
    for (let v = 0; v <= top + 1e-9; v += step) {
      g += `<line x1="${x(v)}" y1="${T}" x2="${x(v)}" y2="${H - 30}" stroke="#e7e5e4"/><text x="${x(v)}" y="${H - 12}" text-anchor="middle" class="ax">${+v.toFixed(2)}</text>`;
    }
    rows.forEach((r, ri) => {
      const y0 = T + ri * groupH + gap / 2;
      g += `<text x="${L - 8}" y="${y0 + (barH * cols.length) / 2 + 4}" text-anchor="end" class="lbl">${esc(r.name)}</text>`;
      r.values.forEach((v, ci) => {
        g += `<rect class="bar" data-cell="0:${ri}:${ci}" x="${L}" y="${y0 + ci * barH}" width="${Math.max(1, x(v) - L)}" height="${barH - 1}" fill="${colors[ci]}"><title>${esc(tip(r, ci))}</title></rect>`;
      });
    });
    g += `<line x1="${L}" y1="${T}" x2="${L}" y2="${H - 30}" stroke="#a8a29e"/>`;
  } else {
    const L = 44, R = 12, T = 14, B = 46, gap = 18;
    W = 640; H = 360;
    const groupW = (W - L - R) / rows.length;
    const barW = (groupW - gap) / cols.length;
    const y = (v) => T + (1 - v / top) * (H - T - B);
    for (let v = 0; v <= top + 1e-9; v += step) {
      g += `<line x1="${L}" y1="${y(v)}" x2="${W - R}" y2="${y(v)}" stroke="#e7e5e4"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end" class="ax">${+v.toFixed(2)}</text>`;
    }
    rows.forEach((r, ri) => {
      const x0 = L + ri * groupW + gap / 2;
      g += `<text x="${x0 + (groupW - gap) / 2}" y="${H - B + 18}" text-anchor="middle" class="lbl">${esc(r.name)}</text>`;
      r.values.forEach((v, ci) => {
        g += `<rect class="bar" data-cell="0:${ri}:${ci}" x="${x0 + ci * barW}" y="${y(v)}" width="${barW - 1}" height="${Math.max(1, y(0) - y(v))}" fill="${colors[ci]}"><title>${esc(tip(r, ci))}</title></rect>`;
      });
    });
  }
  const legend = `<div class="chart-legend">${cols.map((c, i) => `<span><i style="background:${colors[i]};height:12px;width:22px"></i>${esc(c)}</span>`).join('')}</div>`;
  return `${chart.title ? `<div class="dt-title">${esc(chart.title)}</div>` : ''}<svg class="chart bar-chart ${interactive ? 'interactive' : ''}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(chart.title || 'Biểu đồ cột')}">${g}</svg>${legend}${chart.unit && chart.unit !== '%' ? `<div class="small muted" style="text-align:right">Đơn vị: ${esc(chart.unit)}</div>` : ''}`;
}

function tablePanelHTML(chart, ti, ri, ci, tplByKind, kind) {
  const a = analyzeCell(chart, ti, ri, ci);
  const t = chart.series[ti];
  const row = t.rows[ri];
  const col = t.columns[ci];
  const u = chart.unit === '%' ? '%' : chart.unit ? ' ' + esc(chart.unit) : '';
  const f = (v) => fmtCell(v, chart) + (chart.unit === '%' ? '%' : '');
  const diff = (x, who = '') => {
    const dd = chart.decimals === null || chart.decimals === undefined ? 1 : chart.decimals;
    const d = +(a.value - x).toFixed(dd);
    if (d === 0) return 'bằng nhau';
    const amt = `${+Math.abs(d).toFixed(dd)}${chart.unit === '%' ? ' điểm %' : chart.unit ? ' ' + esc(chart.unit) : ''}`;
    return `${who}${d > 0 ? 'cao hơn' : 'thấp hơn'} ${amt}`;
  };
  // Tên ngắn cho bảng khác: lấy phần chữ khác biệt (vd "part-time")
  const shortName = (other) => {
    const mine = new Set(t.name.toLowerCase().split(/\s+/));
    const w = other.split(/\s+/).filter((x) => !mine.has(x.toLowerCase()));
    const label = w.join(' ') || (other.length > 30 ? other.slice(0, 28) + '…' : other);
    return label.charAt(0).toUpperCase() + label.slice(1);
  };
  const kinds = ['single', 'rank', 'compare', 'similar'].filter((k) => tplByKind[k]);
  const hasNear = a.nearCols.length || a.nearRows.length;
  const def = kind || (hasNear ? 'similar' : (a.isTop || a.isBottom) ? 'rank' : 'compare');
  const cur = kinds.includes(def) ? def : kinds[0];
  const cw = chart.display === 'bar' ? 'nhóm' : 'cột';
  const badge = a.isAvg ? '<span class="trend-badge none">Mức trung bình</span>'
    : a.isTop ? `<span class="trend-badge peak">🥇 Cao nhất ${cw} ${esc(col)}</span>`
      : a.isBottom ? `<span class="trend-badge trough">Thấp nhất ${cw} ${esc(col)}</span>`
        : `<span class="trend-badge none">Xếp ${a.rank}/${a.total} ${cw} ${esc(col)}</span>`;
  return `
    <div class="panel-head">${badge} <strong>${esc(row.name)}</strong> <span class="muted">${esc(col)}: <b>${f(a.value)}${chart.unit === '%' ? '' : u}</b></span></div>
    ${t.name && chart.series.length > 1 ? `<div class="small muted" style="margin:-4px 0 6px">${esc(t.name)}</div>` : ''}
    <div class="data-chips">
      ${a.otherCols.map((o) => `<span>${esc(o.name)}: <b>${f(o.value)}</b> (${diff(o.value, esc(col) + ' ')})</span>`).join('')}
      ${a.avg ? `<span>${esc(a.avg.name)}: <b>${f(a.avg.value)}</b> (${diff(a.avg.value)})</span>` : ''}
      ${a.otherTables.map((o) => `<span>${esc(shortName(o.name))} (${esc(col)}): <b>${f(o.value)}</b></span>`).join('')}
    </div>
    ${a.nearCols.length ? `<div class="degree-hint">≈ Bằng / gần bằng ${cw} ${a.nearCols.map((o) => `<b>${esc(o.name)}</b> (${f(o.value)})`).join(', ')}</div>` : ''}
    ${a.nearRows.length ? `<div class="degree-hint">≈ Gần bằng trong ${cw} ${esc(col)}: ${a.nearRows.map((o) => `<b>${esc(o.name)}</b> (${f(o.value)})`).join(', ')}</div>` : ''}
    ${kinds.length ? `<div class="panel-tabs">${kinds.map((k) => `<button type="button" class="${k === cur ? 'active' : ''}" data-ptab="${k}">${KIND_LABELS[k]}</button>`).join('')}</div>
      <div class="tpl-lines">${templateLinesHTML(tplByKind[cur].content)}</div>` : '<p class="small muted">Chưa có mẫu câu cho biểu đồ tĩnh.</p>'}`;
}

const ordinalVi = (n) => (n === 1 ? 'cao nhất' : `thứ ${n}`);
function piePanelHTML(chart, si, ci, tplByKind, kind) {
  const a = analyzeSlice(chart, si, ci);
  const unit = chart.unit || '';
  const pieName = chart.series[si].name;
  const cat = chart.categories[ci].name;
  const kinds = ['single', 'rank', 'compare', 'similar'].filter((k) => tplByKind[k]);
  const def = kind || (a.isTop || a.isBottom ? 'rank' : (a.near.length || a.nearAcross.length) ? 'similar' : 'single');
  const cur = kinds.includes(def) ? def : kinds[0];
  const ratioTxt = (r) => (r >= 1.8 ? ` (≈ ${(+r.toFixed(1))} lần)` : r && r <= 0.56 ? ` (≈ 1/${(+(1 / r).toFixed(1))})` : '');
  return `
    <div class="panel-head"><span class="trend-badge ${a.isTop ? 'peak' : a.isBottom ? 'trough' : 'none'}">${a.isTop ? '🥇 Cao nhất' : a.isBottom ? 'Thấp nhất' : `Xếp ${ordinalVi(a.rank)}`}</span>
      <strong>${esc(pieName)}</strong> <span class="muted">${esc(cat)}: <b>${fmtVal(a.value, unit)}</b></span></div>
    <div class="data-chips">
      <span>Xếp hạng trong ${esc(pieName)}: <b>${a.rank}/${a.total}</b></span>
      ${a.others.map((o, i) => `<span>${esc(o.name)} (${esc(cat)}): <b>${fmtVal(o.value, unit)}</b>${ratioTxt(a.ratios[i].r)}</span>`).join('')}
    </div>
    ${a.near.length ? `<div class="degree-hint">≈ Gần bằng trong ${esc(pieName)}: <b>${a.near.map((x) => `${esc(x.name)} (${fmtVal(x.value, unit)})`).join(', ')}</b></div>` : ''}
    ${a.nearAcross.length ? `<div class="degree-hint">≈ Cùng nhóm ${esc(cat)} gần bằng ở: <b>${a.nearAcross.map((x) => `${esc(x.name)} (${fmtVal(x.value, unit)})`).join(', ')}</b></div>` : ''}
    ${kinds.length ? `<div class="panel-tabs">${kinds.map((k) => `<button type="button" class="${k === cur ? 'active' : ''}" data-ptab="${k}">${KIND_LABELS[k]}</button>`).join('')}</div>
      <div class="tpl-lines">${templateLinesHTML(tplByKind[cur].content)}</div>` : '<p class="small muted">Chưa có mẫu câu cho biểu đồ tĩnh.</p>'}`;
}

// Nút chuyển: ảnh gốc của đề (mặc định) ⇄ biểu đồ vẽ lại bấm được
function viewSwitchHTML() {
  return `<div class="view-switch" role="tablist">
    <button type="button" class="active" data-pv="img">🖼 Ảnh gốc của đề</button>
    <button type="button" data-pv="chart">👆 Biểu đồ gợi ý</button></div>`;
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-pv]');
  if (!b) return;
  const wrap = b.closest('.pv-wrap');
  if (!wrap) return;
  const showChart = b.dataset.pv === 'chart';
  wrap.querySelectorAll('[data-pv]').forEach((x) => x.classList.toggle('active', x === b));
  wrap.querySelector('.pv-img').hidden = showChart;
  wrap.querySelector('.pv-chart').hidden = !showChart;
  wrap.querySelectorAll('.pv-hint').forEach((x) => { x.hidden = showChart; });
});
function promptVisualHTML(p) {
  if (hasChart(p)) {
    if (!p.image_url) return `<div class="chart-box">${chartSVG(p.chart)}</div>`;
    return `<div class="pv-wrap">${viewSwitchHTML()}<img class="prompt-img pv-img" loading="lazy" src="${esc(p.image_url)}" alt="Đề bài"><div class="chart-box pv-chart" hidden>${chartSVG(p.chart)}</div></div>`;
  }
  return p.image_url ? `<img class="prompt-img" src="${esc(p.image_url)}" alt="">` : '';
}

function chartPanelHTML(chart, sel, tplByKind) {
  const { segments, points } = analyzeChart(chart);
  const unit = chart.unit || '';
  const tpl = (k) => (tplByKind[k] ? `<div class="tpl-lines">${templateLinesHTML(tplByKind[k].content)}</div>` : `<p class="small muted">${state.profile?.role === 'teacher' ? `Chưa có mẫu câu "${KIND_LABELS[k] || k}" (hoặc chưa mở cho lớp). Thêm ở trang Mẫu câu, mở ở Lớp học → Mẫu câu.` : `Giáo viên chưa mở mẫu câu "${KIND_LABELS[k] || k}" cho lớp của bạn.`}</p>`);
  const futureBox = () => `<div class="future-box"><strong>⚠️ Đây là số liệu dự đoán</strong>${tpl('future')}</div>`;
  if (sel.type === 'seg') {
    const sg = segments[sel.i];
    const name = chart.series[sg.series].name;
    const arrow = { rise: '↑', fall: '↓', stable: '→' }[sg.kind];
    const deg = DEGREE_WORDS[sg.kind]?.[sg.degree];
    const diff = +(sg.y2 - sg.y1).toFixed(2);
    return `
      <div class="panel-head"><span class="trend-badge ${sg.kind}">${arrow} ${deg ? deg.vi : KIND_LABELS[sg.kind]}</span>
        <strong>${esc(name)}</strong> <span class="muted">${sg.x1} → ${sg.x2}</span></div>
      <div class="data-chips"><span>${sg.x1}: <b>${fmtVal(sg.y1, unit)}</b></span><span>${sg.x2}: <b>${fmtVal(sg.y2, unit)}</b></span>
        <span>Thay đổi: <b>${diff > 0 ? '+' : ''}${diff}${unit === '%' ? ' điểm %' : unit ? ' ' + esc(unit) : ''}</b></span></div>
      ${deg ? `<div class="degree-hint">Từ gợi ý cho mức độ này: <b>${esc(deg.words)}</b></div>` : ''}
      ${sg.x2 > NOW_YEAR ? futureBox() : ''}
      ${tpl(sg.kind)}`;
  }
  const pt = points[sel.i];
  const name = chart.series[pt.series].name;
  const k = pt.kind || '';
  return `
    <div class="panel-head"><span class="trend-badge ${k || 'none'}">${k ? KIND_LABELS[k] : 'Điểm số liệu'}</span>
      <strong>${esc(name)}</strong> <span class="muted">${pt.x}: <b>${fmtVal(pt.y, unit)}</b></span></div>
    ${k ? '' : '<p class="small muted">Điểm này nằm giữa xu hướng. Bấm vào đoạn đường hai bên để xem mẫu câu tăng / giảm / ổn định.</p>'}
    ${pt.x > NOW_YEAR ? futureBox() : ''}
    ${k ? tpl(k) : ''}`;
}

function bindChart(box, chart, tplByKind) {
  const panel = box.querySelector('.chart-panel');
  const svg = box.querySelector('.interactive');
  if (!svg || !panel) return;
  svg.addEventListener('click', (e) => {
    const cell = e.target.closest('[data-cell]');
    if (cell) {
      const [ti, ri, ci] = cell.dataset.cell.split(':').map(Number);
      svg.querySelectorAll('.sel').forEach((el) => el.classList.remove('sel'));
      cell.classList.add('sel');
      const render = (k) => {
        panel.innerHTML = tablePanelHTML(chart, ti, ri, ci, tplByKind, k);
        panel.querySelectorAll('[data-ptab]').forEach((b) => b.addEventListener('click', () => render(b.dataset.ptab)));
      };
      render();
      panel.classList.add('active');
      panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      return;
    }
    const sl = e.target.closest('[data-slice]');
    if (sl) {
      const [si, ci] = sl.dataset.slice.split(':').map(Number);
      svg.querySelectorAll('.sel').forEach((el) => el.classList.remove('sel'));
      sl.classList.add('sel');
      const render = (k) => {
        panel.innerHTML = piePanelHTML(chart, si, ci, tplByKind, k);
        panel.querySelectorAll('[data-ptab]').forEach((b) => b.addEventListener('click', () => render(b.dataset.ptab)));
      };
      render();
      panel.classList.add('active');
      panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      return;
    }
    const t = e.target.closest('[data-seg],[data-pt]');
    if (!t) return;
    const sel = t.dataset.seg !== undefined ? { type: 'seg', i: Number(t.dataset.seg) } : { type: 'pt', i: Number(t.dataset.pt) };
    svg.querySelectorAll('.sel').forEach((el) => el.classList.remove('sel'));
    svg.querySelectorAll(sel.type === 'seg' ? `.seg[data-seg="${sel.i}"]` : `.pt[data-pt="${sel.i}"]`).forEach((el) => el.classList.add('sel'));
    panel.innerHTML = chartPanelHTML(chart, sel, tplByKind);
    panel.classList.add('active');
    panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  });
  box.querySelectorAll('[data-kind]').forEach((b) => b.addEventListener('click', () => {
    const k = b.dataset.kind;
    modal({ title: `📈 ${KIND_LABELS[k] || k}`, wide: true, body: tplByKind[k] ? `<div class="tpl-lines">${templateLinesHTML(tplByKind[k].content)}</div>` : '<div class="empty">Chưa có mẫu câu.</div>' });
  }));
}

const phHTML = (t) => esc(t).replace(/\[([^\]]+)\]/g, '<span class="ph">[$1]</span>');
// Tô màu trong mẫu câu: năm → xanh lá; số (X, Y, Z, 50, 40%, $10…) → đỏ; [chỗ cần điền] khác → cam
const TOKEN_RE = /(\[(?:year|years|năm)\])|(\b(?:1[6-9]\d{2}|20\d{2})s?\b)|(\[(?:X|Y|Z|số)[^\]]*\]|\b[XYZ](?:\s+units)?\b|\$?\d[\d,]*(?:\.\d+)?(?:\s?%|\s(?:million|billion|thousand|percentage points?|kWh|tonnes))?)|(\[[^\]]+\])/g;
function colorize(text) {
  let out = '';
  let last = 0;
  String(text).replace(TOKEN_RE, (m, yrPh, yr, num, ph, idx) => {
    out += esc(text.slice(last, idx));
    if (yrPh || yr) out += `<span class="t-year">${esc(m)}</span>`;
    else if (num) {
      const core = m.replace(/\s+$/, '');
      out += `<span class="t-num">${esc(core)}</span>${esc(m.slice(core.length))}`;
    } else out += `<span class="ph">${esc(m)}</span>`;
    last = idx + m.length;
    return m;
  });
  return out + esc(text.slice(last));
}
// Quy ước khi soạn mẫu câu:
//   ## tiêu đề · ### nhãn cấu trúc · > ghi chú · VD: ví dụ · TỪ: từ1, từ2 · MẸO: lưu ý · còn lại = cấu trúc
function templateLinesHTML(content) {
  return (content || '').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
    if (l.startsWith('###')) {
      const [, pre = '', rest = ''] = l.replace(/^#+\s*/, '').match(/^((?:Cấu trúc|Cách|Structure)\s*\d*\s*:?\s*)?(.*)$/i) || [];
      return `<div class="tpl-label">${esc(pre)}${colorize(rest)}</div>`;
    }
    if (l.startsWith('##')) return `<div class="tpl-sub">${esc(l.replace(/^#+\s*/, ''))}</div>`;
    if (l.startsWith('>')) return `<div class="tpl-desc">${esc(l.replace(/^>\s*/, ''))}</div>`;
    if (/^VD\s*:/i.test(l)) return `<div class="tpl-ex">${colorize(l.replace(/^VD\s*:\s*/i, ''))}</div>`;
    if (/^TỪ\s*:/i.test(l)) return `<div class="vocab-chips small-chips">${l.replace(/^TỪ\s*:\s*/i, '').split(/\s*,\s*(?![^()]*\))/).filter(Boolean).map((w) => `<span class="vocab-chip">${phHTML(w)}</span>`).join('')}</div>`;
    if (/^MẸO\s*:/i.test(l)) return `<div class="tpl-tip">💡 ${colorize(l.replace(/^MẸO\s*:\s*/i, ''))}</div>`;
    return `<div class="tpl-pat">${colorize(l)}</div>`;
  }).join('');
}
function templatesHTML(list) {
  if (!list.length) return '<div class="empty">Chưa có mẫu câu cho dạng bài này.</div>';
  return list.map((t) => `
    <div class="tpl-section">
      <div class="tpl-head">${esc(t.section)} ${t.category ? `<span class="badge">${esc(t.category)}</span>` : ''}</div>
      <div class="tpl-lines">${templateLinesHTML(t.content)}</div>
    </div>`).join('');
}
function vocabChipsHTML(text) {
  const items = String(text || '').split(/\s*[•·;\n,]\s*/).map((x) => x.trim()).filter(Boolean);
  return `<div class="vocab-chips">${items.map((w) => `<span class="vocab-chip">${esc(w)}</span>`).join('')}</div>`;
}
function readingLinksHTML(links) {
  const list = (Array.isArray(links) ? links : []).filter((l) => l && l.url);
  if (!list.length) return '';
  return `
    <div class="reading-box">
      <div class="reading-head">📖 Bài đọc về chủ đề này</div>
      <p class="small muted" style="margin:2px 0 8px">Đọc để lấy ý tưởng và từ vựng. Bài đọc mở ở tab mới, việc này <strong>không</strong> bị tính là rời trang.</p>
      ${list.map((l, i) => `<a class="reading-link" href="${esc(l.url)}" target="_blank" rel="noopener" data-reading="${i}">${esc(l.title || l.url)} ↗</a>`).join('')}
    </div>`;
}

// =====================================================================
//  BRAINSTORMING SPACE (Task 1): ô ghi chú có định dạng + bút chì vẽ / tẩy
// =====================================================================
const BS_COLORS = [['#1f2937', 'Đen'], ['#dc2626', 'Đỏ'], ['#2563eb', 'Xanh dương'], ['#16a34a', 'Xanh lá']];
const BS_MAX_POINTS = 30000; // giới hạn để dữ liệu nộp không quá nặng (~150KB)
function bsHasContent(bs) {
  if (!bs) return false;
  const txt = String(bs.html || '').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim();
  return !!txt || (bs.ink || []).length > 0;
}
function bsPaint(canvas, ink, w, h) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
  canvas.style.width = w + 'px'; canvas.style.height = h + 'px';
  const g = canvas.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  (ink || []).forEach((st) => bsStroke(g, st));
}
function bsStroke(g, st, from = 0) {
  const pts = st.p; if (!pts || pts.length < 2) return;
  g.globalCompositeOperation = st.e ? 'destination-out' : 'source-over';
  g.strokeStyle = st.c || '#1f2937'; g.lineWidth = st.e ? 18 : 2.2;
  g.lineCap = 'round'; g.lineJoin = 'round';
  g.beginPath();
  const i0 = Math.max(0, from - 2);
  g.moveTo(pts[i0], pts[i0 + 1]);
  if (pts.length === 2) g.lineTo(pts[0] + 0.1, pts[1]);
  for (let i = i0 + 2; i < pts.length; i += 2) g.lineTo(pts[i], pts[i + 1]);
  g.stroke();
  g.globalCompositeOperation = 'source-over';
}
function brainstormBoxHTML() {
  return `
    <div class="bs-box" id="bs-box">
      <div class="bs-head"><strong>🧠 Brainstorming space</strong><span class="small muted">Ghi ý, dàn bài, số liệu nổi bật… Không tính vào số từ.</span>
        <span class="spacer"></span><button type="button" class="btn ghost small" id="bs-fold">Thu gọn</button></div>
      <div class="bs-body" id="bs-body">
        <div class="bs-toolbar">
          <div class="bs-modes">
            <button type="button" data-bs-mode="text" class="active" title="Gõ chữ">✍️ Gõ chữ</button>
            <button type="button" data-bs-mode="pen" title="Bút chì để vẽ">✏️ Bút chì</button>
            <button type="button" data-bs-mode="erase" title="Tẩy nét vẽ">🧽 Tẩy</button>
          </div>
          <span class="bs-colors">${BS_COLORS.map(([c, n], i) => `<button type="button" class="bs-color ${i ? '' : 'active'}" data-bs-color="${c}" title="${n}" style="--c:${c}"></button>`).join('')}</span>
          <span class="bs-sep"></span>
          <button type="button" data-bs-cmd="bold" title="In đậm (Ctrl+B)"><b>B</b></button>
          <button type="button" data-bs-cmd="italic" title="In nghiêng (Ctrl+I)"><i>I</i></button>
          <button type="button" data-bs-cmd="underline" title="Gạch chân (Ctrl+U)"><u>U</u></button>
          <button type="button" data-bs-cmd="strikeThrough" title="Gạch ngang"><s>S</s></button>
          <button type="button" data-bs-cmd="hilite" title="Tô vàng"><mark>Tô</mark></button>
          <button type="button" data-bs-cmd="removeFormat" title="Xoá định dạng">⌫</button>
          <span class="spacer"></span>
          <button type="button" data-bs-cmd="undoInk" title="Bỏ nét vẽ vừa rồi">↶</button>
          <button type="button" data-bs-cmd="clearInk" title="Xoá hết nét vẽ">🗑</button>
        </div>
        <div class="bs-wrap" id="bs-wrap"><div class="bs-inner" id="bs-inner">
          <div class="bs-ed" id="bs-ed" contenteditable="false" spellcheck="false" data-ph="Gõ ý tưởng ở đây, hoặc chọn ✏️ Bút chì để vẽ / khoanh / nối ý…"></div>
          <canvas class="bs-ink" id="bs-ink"></canvas>
        </div></div>
      </div>
    </div>`;
}
// Gắn chức năng cho ô brainstorm đang viết. Trả về { enable(), get() }
function mountBrainstorm(init, { onChange, onPaste }) {
  const box = document.getElementById('bs-box');
  const wrap = document.getElementById('bs-wrap');
  const inner = document.getElementById('bs-inner');
  const ed = document.getElementById('bs-ed');
  const cv = document.getElementById('bs-ink');
  const ink = Array.isArray(init?.ink) ? init.ink : [];
  ed.innerHTML = init?.html ? cleanPaste(init.html) : '';
  let mode = 'text', color = BS_COLORS[0][0], cur = null, enabled = false;
  const totalPts = () => ink.reduce((a, s) => a + s.p.length / 2, 0);
  const inkBottom = () => ink.reduce((m, s) => { for (let i = 1; i < s.p.length; i += 2) if (s.p[i] > m) m = s.p[i]; return m; }, 0);
  const size = () => {
    inner.style.minHeight = Math.max(wrap.clientHeight, inkBottom() + 10) + 'px';
    ed.style.minHeight = wrap.clientHeight + 'px';
    bsPaint(cv, ink, inner.clientWidth, inner.clientHeight);
  };
  const data = () => ({ html: ed.innerHTML, ink, w: inner.clientWidth, h: inner.clientHeight });
  const changed = () => onChange(data());
  const ro = new ResizeObserver(() => { if (!cur) size(); });
  ro.observe(wrap); ro.observe(ed);
  onCleanup(() => ro.disconnect());
  size();

  const setMode = (m) => {
    mode = m;
    box.querySelectorAll('[data-bs-mode]').forEach((b) => b.classList.toggle('active', b.dataset.bsMode === m));
    inner.classList.toggle('drawing', m !== 'text');
    inner.classList.toggle('erasing', m === 'erase');
    if (m === 'text' && enabled) ed.focus();
  };
  box.querySelectorAll('[data-bs-mode]').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.bsMode)));
  box.querySelectorAll('[data-bs-color]').forEach((b) => b.addEventListener('mousedown', (e) => e.preventDefault()));
  box.querySelectorAll('[data-bs-color]').forEach((b) => b.addEventListener('click', () => {
    color = b.dataset.bsColor;
    box.querySelectorAll('[data-bs-color]').forEach((x) => x.classList.toggle('active', x === b));
    const sel = window.getSelection();
    if (mode === 'text' && enabled && sel.rangeCount && !sel.isCollapsed && ed.contains(sel.anchorNode)) {
      document.execCommand('styleWithCSS', false, true);
      document.execCommand('foreColor', false, color); changed();
    } else if (mode === 'erase') setMode('pen');
  }));
  box.querySelectorAll('[data-bs-cmd]').forEach((b) => {
    b.addEventListener('mousedown', (e) => e.preventDefault()); // giữ vùng chọn
    b.addEventListener('click', () => {
      if (!enabled) return;
      const c = b.dataset.bsCmd;
      if (c === 'undoInk') { ink.pop(); size(); changed(); return; }
      if (c === 'clearInk') { if (ink.length && confirm('Xoá hết nét vẽ?')) { ink.length = 0; size(); changed(); } return; }
      if (mode !== 'text') setMode('text');
      ed.focus();
      document.execCommand('styleWithCSS', false, c === 'hilite');
      if (c === 'hilite') document.execCommand('hiliteColor', false, '#fef08a');
      else document.execCommand(c, false, null);
      changed();
    });
  });
  ed.addEventListener('input', changed);
  ed.addEventListener('paste', (e) => {
    if (!onPaste(e)) return;
    e.preventDefault(); // chỉ cho dán chữ thường
    document.execCommand('insertText', false, e.clipboardData.getData('text/plain'));
  });
  ed.addEventListener('drop', (e) => { e.preventDefault(); onPaste(e); });

  const pos = (e) => { const r = inner.getBoundingClientRect(); return [Math.round(e.clientX - r.left), Math.round(e.clientY - r.top)]; };
  cv.addEventListener('pointerdown', (e) => {
    if (!enabled || mode === 'text' || e.button > 0) return;
    if (totalPts() > BS_MAX_POINTS) { toast('Ô brainstorm đã vẽ quá nhiều. Hãy xoá bớt nét vẽ.', 'warn'); return; }
    e.preventDefault();
    cv.setPointerCapture(e.pointerId);
    cur = { c: color, p: pos(e) };
    if (mode === 'erase') cur.e = 1;
    bsStroke(cv.getContext('2d'), cur);
  });
  cv.addEventListener('pointermove', (e) => {
    if (!cur) return;
    const [x, y] = pos(e); const n = cur.p.length;
    if (Math.abs(x - cur.p[n - 2]) + Math.abs(y - cur.p[n - 1]) < 2) return;
    cur.p.push(x, y);
    bsStroke(cv.getContext('2d'), cur, n);
  });
  const end = () => {
    if (!cur) return;
    ink.push(cur); cur = null;
    if (inkBottom() + 10 > inner.clientHeight) size();
    changed();
  };
  cv.addEventListener('pointerup', end);
  cv.addEventListener('pointercancel', end);

  document.getElementById('bs-fold').addEventListener('click', (e) => {
    const body = document.getElementById('bs-body');
    body.hidden = !body.hidden;
    e.target.textContent = body.hidden ? 'Mở ra' : 'Thu gọn';
    if (!body.hidden) size();
  });
  return {
    enable() { enabled = true; ed.contentEditable = 'true'; },
    get: data,
  };
}
// Xem lại (chỉ đọc) — cho học sinh xem lại & giáo viên khi chấm
function brainstormViewHTML(bs) {
  if (!bsHasContent(bs)) return '';
  return `
    <details class="card bs-view-card" style="margin-top:16px">
      <summary><strong>🧠 Brainstorming space</strong></summary>
      <div class="bs-wrap ro"><div class="bs-inner" style="width:${Math.max(200, Number(bs.w) || 600)}px;min-height:${Math.max(60, Number(bs.h) || 150)}px">
        <div class="bs-ed">${cleanPaste(String(bs.html || ''))}</div><canvas class="bs-ink"></canvas></div></div>
    </details>`;
}
function paintBrainstormView(root, bs) {
  const card = root.querySelector('.bs-view-card');
  if (!card) return;
  const paint = () => {
    const inner = card.querySelector('.bs-inner');
    bsPaint(card.querySelector('canvas'), bs.ink, inner.clientWidth, inner.clientHeight);
  };
  card.addEventListener('toggle', () => { if (card.open) paint(); });
}

// =====================================================================
//  Ô SOẠN THẢO CÓ ĐỊNH DẠNG (nhận xét giáo viên, bài sửa hoàn chỉnh)
// =====================================================================
const RICH_COLORS = [['#dc2626', 'Đỏ'], ['#2563eb', 'Xanh dương'], ['#16a34a', 'Xanh lá'], ['#ea580c', 'Cam'], ['#9333ea', 'Tím'], ['#1f2937', 'Đen']];
const looksRich = (t) => /<(p|b|i|u|s|strike|span|mark|br)\b/i.test(t || '');
// Hiển thị an toàn: HTML được lọc lại; chữ thường giữ xuống dòng
function richTextHTML(t) {
  if (!t) return '';
  return looksRich(t) ? `<div class="rich-view">${cleanPaste(t)}</div>` : `<div class="rich-view" style="white-space:pre-wrap">${esc(t)}</div>`;
}
function richBoxHTML(id, value, placeholder, { tall = false } = {}) {
  const init = !value ? '' : looksRich(value) ? cleanPaste(value) : esc(value).replace(/\n/g, '<br>');
  return `
    <div class="rich-box" data-rich="${id}">
      <div class="rich-toolbar">
        <button type="button" data-rc="bold" title="In đậm (Ctrl+B)"><b>B</b></button>
        <button type="button" data-rc="italic" title="In nghiêng (Ctrl+I)"><i>I</i></button>
        <button type="button" data-rc="underline" title="Gạch chân (Ctrl+U)"><u>U</u></button>
        <button type="button" data-rc="strikeThrough" title="Gạch ngang"><s>S</s></button>
        <span class="bs-sep"></span>
        ${RICH_COLORS.map(([c, n]) => `<button type="button" class="bs-color" data-rcolor="${c}" title="Chữ ${n}" style="--c:${c}"></button>`).join('')}
        <button type="button" data-rc="hilite" title="Tô vàng"><mark>Tô</mark></button>
        <button type="button" data-rc="insertUnorderedList" title="Gạch đầu dòng">• List</button>
        <button type="button" data-rc="removeFormat" title="Xoá định dạng">⌫</button>
      </div>
      <div class="rich-ed ${tall ? 'tall' : ''}" id="${id}" contenteditable="true" spellcheck="false" data-ph="${esc(placeholder)}">${init}</div>
    </div>`;
}
function bindRichBox(id, onInput) {
  const ed = document.getElementById(id);
  if (!ed) return;
  const box = ed.closest('.rich-box');
  const exec = (cmd, val) => { ed.focus(); document.execCommand('styleWithCSS', false, cmd === 'hiliteColor' || cmd === 'foreColor'); document.execCommand(cmd, false, val); onInput?.(); };
  box.querySelectorAll('[data-rc],[data-rcolor]').forEach((b) => {
    b.addEventListener('mousedown', (e) => e.preventDefault());
    b.addEventListener('click', () => {
      if (b.dataset.rcolor) exec('foreColor', b.dataset.rcolor);
      else if (b.dataset.rc === 'hilite') exec('hiliteColor', '#fef08a');
      else exec(b.dataset.rc, null);
    });
  });
  ed.addEventListener('paste', (e) => {
    e.preventDefault();
    const html = cleanPaste(e.clipboardData.getData('text/html'), e.clipboardData.getData('text/plain'));
    document.execCommand('insertHTML', false, html);
    onInput?.();
  });
  ed.addEventListener('input', () => onInput?.());
}
// Lấy HTML sạch để lưu ('' nếu trống)
function richValue(id) {
  const ed = document.getElementById(id);
  if (!ed || !ed.textContent.trim()) return '';
  const tmp = document.createElement('div');
  tmp.innerHTML = ed.innerHTML.replace(/<li[^>]*>/gi, '<p>• ').replace(/<\/li>/gi, '</p>');
  return cleanHTML(tmp);
}

// =====================================================================
//  CHẾ ĐỘ VIẾT THEO KHUNG (bật theo lớp): Introduction / Overview / Body…
// =====================================================================
function guidedParts(p) {
  if (p.task_type === 'task1') return [
    { key: 'intro', label: 'Introduction', ph: 'Viết lại đề bằng từ của bạn (1–2 câu). Bấm 💡 để xem mẫu câu.', rows: 3 },
    { key: 'overview', label: 'Overview', ph: 'Nêu 2 đặc điểm nổi bật nhất, KHÔNG dùng số liệu cụ thể. Bấm 💡 để xem mẫu câu.', rows: 3 },
    { key: 'body', label: 'Body 1', ph: 'Mô tả chi tiết nhóm số liệu thứ nhất, có số liệu và so sánh.', rows: 6 },
    { key: 'body', label: 'Body 2', ph: 'Mô tả chi tiết nhóm số liệu thứ hai, có số liệu và so sánh.', rows: 6 },
  ];
  return [
    { key: 'intro', label: 'Introduction', ph: 'Viết lại đề + nêu quan điểm / nội dung bài sẽ bàn.', rows: 3 },
    { key: 'body', label: 'Body 1', ph: 'Luận điểm 1: câu chủ đề → giải thích → ví dụ.', rows: 7 },
    { key: 'body', label: 'Body 2', ph: 'Luận điểm 2: câu chủ đề → giải thích → ví dụ.', rows: 7 },
    { key: 'conclusion', label: 'Conclusion', ph: 'Tóm tắt lại các ý chính và khẳng định quan điểm.', rows: 3 },
  ];
}
function tplPartKey(t) {
  const s = `${t.kind || ''} ${t.section || ''}`.toLowerCase();
  if (/\bintro|mở bài|mo bai/.test(s)) return 'intro';
  if (/overview/.test(s)) return 'overview';
  if (/conclusion|kết bài|ket bai|kết luận/.test(s)) return 'conclusion';
  return 'body';
}
function guidedPartsHTML(defs, templates) {
  const byKey = {};
  templates.forEach((t) => { (byKey[tplPartKey(t)] ||= []).push(t); });
  return `<div class="g-parts">${defs.map((d, i) => {
    const tl = byKey[d.key] || [];
    return `
      <div class="g-part" data-part="${d.key}">
        <div class="g-head"><strong>${d.label}</strong><span class="g-wc small muted"></span><span class="spacer"></span>
          ${tl.length ? `<button type="button" class="btn ghost small g-tip" data-gi="${i}">💡 Mẫu câu</button>` : ''}</div>
        ${tl.length ? `<div class="g-tpl" data-gp="${i}" hidden>
          ${tl.length > 1 ? `<div class="g-chips">${tl.map((t, j) => `<button type="button" class="chip-btn ${j ? '' : 'active'}" data-gt="${j}">${esc(t.section)}</button>`).join('')}</div>` : ''}
          ${tl.map((t, j) => `<div class="tpl-lines" data-gtc="${j}" ${j ? 'hidden' : ''}>${templateLinesHTML(t.content)}</div>`).join('')}
        </div>` : ''}
        <textarea rows="${d.rows}" spellcheck="false" autocomplete="off" autocorrect="off" autocapitalize="off" placeholder="${esc(d.ph)}" disabled></textarea>
      </div>`;
  }).join('')}</div>`;
}
function bindGuidedParts(root) {
  root.querySelectorAll('.g-tip').forEach((b) => b.addEventListener('click', () => {
    const panel = root.querySelector(`[data-gp="${b.dataset.gi}"]`);
    panel.hidden = !panel.hidden;
    b.classList.toggle('active', !panel.hidden);
    b.textContent = panel.hidden ? '💡 Mẫu câu' : '✕ Ẩn mẫu câu';
  }));
  root.querySelectorAll('.g-tpl').forEach((panel) => panel.querySelectorAll('[data-gt]').forEach((c) => c.addEventListener('click', () => {
    panel.querySelectorAll('[data-gt]').forEach((x) => x.classList.toggle('active', x === c));
    panel.querySelectorAll('[data-gtc]').forEach((x) => { x.hidden = x.dataset.gtc !== c.dataset.gt; });
  })));
}
// Chia bài cũ (viết lại / nháp) thành các khung theo đoạn
function splitIntoParts(text, n) {
  const paras = String(text || '').split(/\n\s*\n+/).map((x) => x.trim()).filter(Boolean);
  const out = Array(n).fill('');
  paras.forEach((para, i) => { const k = Math.min(i, n - 1); out[k] = out[k] ? out[k] + '\n\n' + para : para; });
  return out;
}

async function viewWrite(ctx) {
  const promptId = Number(ctx.params[0]);
  let rev = ctx.query.get('rev') ? Number(ctx.query.get('rev')) : null;
  const { data: p, error } = await sb.from('prompts').select('*').eq('id', promptId).maybeSingle();
  if (!ctx.alive()) return;
  if (error) throw error;
  if (!p) { renderError('Không tìm thấy đề bài, hoặc đề chưa được mở cho lớp của bạn.'); return; }

  let initialText = '';
  if (rev) {
    const { data: orig } = await sb.from('submissions').select('id, content, prompt_id').eq('id', rev).maybeSingle();
    if (!ctx.alive()) return;
    if (orig && orig.prompt_id === promptId) initialText = orig.content; else rev = null;
  }

  const [pasteRes, tplRes, clsRes] = await Promise.all([
    fetchPasteSetting(),
    sb.from('sentence_templates').select('*').eq('task_type', p.task_type).order('sort_order'),
    state.profile?.class_id ? sb.from('classes').select('*').eq('id', state.profile.class_id).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  if (!ctx.alive()) return;
  const qg = ctx.query.get('guided');
  const guided = qg === '1' ? true : qg === '0' ? false : !!clsRes?.data?.guided_mode;
  let pasteUntil = pasteRes.until;
  const pasteAllowed = () => pasteUntil > Date.now();
  const chartIsPie = hasChart(p) && isStaticChart(p.chart);
  const isDynamic = (hasChart(p) && !chartIsPie) || (!chartIsPie && DYNAMIC_CATS.includes(p.category));
  const isStatic = chartIsPie || STATIC_CATS.includes(p.category);
  const templates = (tplRes.data || []).filter((t) => !t.category || t.category === p.category
    || (isDynamic && t.category === 'Dynamic') || (isStatic && t.category === 'Static'));
  const tplByKind = {};
  templates.forEach((t) => { if (t.kind && !tplByKind[t.kind]) tplByKind[t.kind] = t; });
  const hasFuture = hasChart(p) && !chartIsPie && p.chart.series.some((s) => s.points.some((pt) => pt[0] > NOW_YEAR));

  const key = `iwl-draft:${state.user.id}:${promptId}:${rev || 0}`;
  const existing = loadDraft(key);
  const d = {
    content: initialText, elapsed: 0, paste: 0, tabs: 0, away: 0, hints: [], progress: [],
    startedAt: null, leftAt: null, readingOpens: 0, readingSec: 0,
    ...(existing || {}),
  };
  const resuming = !!(existing && existing.startedAt);

  const limit = p.time_limit_min * 60;
  const hintDefs = [
    [1, 'Câu hỏi gợi mở', p.hint_questions, 'q'],
    [2, 'Gợi ý dàn ý', p.hint_outline, 'o'],
    [3, 'Từ vựng gợi ý', p.hint_vocab, 'v'],
  ].filter((h) => (h[2] || '').trim());

  $app.innerHTML = `
    <div class="ai-banner">🚫 <span><strong>Không dùng AI, Google Dịch hay công cụ sửa lỗi.</strong> Hãy tự viết. Đó là cách duy nhất để tiến bộ.</span></div>
    <div id="paste-banner"></div>
    <div class="write-layout">
      <div class="card prompt-pane">
        <div class="row" style="gap:6px;margin-bottom:8px">
          <span class="badge ${p.task_type}">${p.task_type === 'task1' ? 'Task 1' : 'Task 2'}</span>
          ${p.category ? `<span class="badge">${esc(p.category)}</span>` : ''}
          ${rev ? '<span class="badge">Viết lại</span>' : ''}
          <span class="small muted">⏱ ${p.time_limit_min} phút · tối thiểu ${p.min_words} từ</span>
        </div>
        <h2>${esc(p.title)}</h2>
        <div class="prompt-text">${esc(p.prompt)}</div>
        ${hasChart(p) ? `
          ${p.image_url ? `<div class="pv-wrap">${viewSwitchHTML()}
            <img class="prompt-img pv-img" src="${esc(p.image_url)}" alt="Biểu đồ đề bài">
            <div class="pv-hint small muted">💡 Muốn xem gợi ý cho từng ${chartIsPie ? (isTable(p.chart) ? (p.chart.display === 'bar' ? 'cột' : 'ô số liệu') : 'miếng') : 'đoạn, từng đường'}? Bấm <strong>👆 Biểu đồ gợi ý</strong> ở trên.</div>` : ''}
          <div class="chart-box ${p.image_url ? 'pv-chart' : ''}" id="chart-box" ${p.image_url ? 'hidden' : ''}>
            ${chartSVG(p.chart, { interactive: true })}
            <div class="chart-help-chips">
              <span class="small muted">Mẫu câu:</span>
              ${(chartIsPie ? ['single', 'compare', 'rank', 'similar'] : ['intro', 'overview', 'phases', 'fluctuate', 'degree', 'time', 'connector', ...(hasFuture ? ['future'] : [])]).filter((k) => tplByKind[k])
                .map((k) => `<button type="button" class="chip-btn" data-kind="${k}">${KIND_LABELS[k]}</button>`).join('')}
            </div>
            <div class="chart-panel">${chartIsPie
              ? (isTable(p.chart)
                ? p.chart.display === 'bar' ? '👆 <strong>Bấm vào một cột</strong> của biểu đồ để xem cột đó cao/thấp thứ mấy, chênh lệch với nhóm bên cạnh và mẫu câu phù hợp (mô tả, xếp hạng, so sánh, tương đồng).' : '👆 <strong>Bấm vào một ô số liệu</strong> trong bảng để xem ô đó cao/thấp thứ mấy, chênh lệch với cột bên cạnh, với mức trung bình, với bảng còn lại và mẫu câu phù hợp.'
                : '👆 <strong>Bấm vào một miếng</strong> của biểu đồ tròn để xem số liệu, miếng đó đứng thứ mấy, so sánh với các biểu đồ khác và mẫu câu phù hợp (mô tả, xếp hạng, so sánh, tương đồng).')
              : '👆 <strong>Bấm vào một đoạn đường</strong> trên biểu đồ để xem mẫu câu phù hợp (tăng, giảm, ổn định) kèm số liệu. <strong>Bấm vào một điểm</strong> để xem mẫu câu đạt đỉnh, chạm đáy, điểm đầu và điểm cuối.'}</div>
          </div>
          ${p.image_url ? '</div>' : ''}`
          : p.image_url ? `<img class="prompt-img" src="${esc(p.image_url)}" alt="Biểu đồ đề bài">` : ''}
        ${readingLinksHTML(p.reading_links)}
        <hr style="border:none;border-top:1px solid var(--line);margin:18px 0">
        <h3>Bí ý tưởng?</h3>
        ${templates.length ? `<button class="btn ghost small tpl-btn" id="open-tpl" type="button">📐 Mẫu câu cho dạng bài này (${templates.length})</button>` : ''}
        ${hintDefs.length ? `
          <p class="small muted" style="margin-top:10px">Gợi ý bên dưới sẽ được ghi lại cho giáo viên. Hãy thử tự nghĩ trước nhé!</p>
          <div class="hint-buttons">${hintDefs.map(([lv, name, , t]) => `<button class="btn ghost small hint-btn-${t}" data-hint="${lv}">Gợi ý ${lv}: ${name}</button>`).join('')}</div>
          <div id="hint-area" class="stack" style="margin-top:12px"></div>` : '<p class="small muted" style="margin-top:10px">Đề này chưa có gợi ý.</p>'}
      </div>
      <div class="writer-wrap">
        <div class="writer-bar">
          <span class="timer-box">⏱ <span class="timer-label" id="timer-label">Thời gian</span>
            <span class="timer" id="timer">--:--</span><span class="timer-total" id="timer-total"></span></span>
          <span class="wordcount" id="wc">0 từ</span>
          <span class="small muted" id="monitor"></span>
          <span class="spacer"></span>
          <button class="btn orange" id="submit" disabled>Nộp bài</button>
        </div>
        ${p.task_type === 'task1' ? brainstormBoxHTML() : ''}
        <textarea class="essay" id="essay" spellcheck="false" autocomplete="off" autocorrect="off" autocapitalize="off"
          placeholder="Bắt đầu viết bài của bạn ở đây…" disabled ${guided ? 'hidden' : ''}></textarea>
        ${guided ? guidedPartsHTML(guidedParts(p), templates) : ''}
        <div class="small muted" style="margin-top:6px">Bài được tự động lưu nháp trên máy này.</div>

        <div class="start-overlay" id="start-overlay">
          <div class="start-card">
            <div class="big-timer">${resuming ? fmtDuration(Math.max(0, limit - d.elapsed)) : fmtDuration(limit)}</div>
            ${resuming
              ? `<h2>Tiếp tục bài đang viết dở</h2><p>Bạn đã dùng <strong>${fmtDuration(d.elapsed)}</strong>. Bấm <strong>Tiếp tục viết</strong> để đồng hồ chạy tiếp.</p>`
              : `<h2>Đọc kỹ đề bài trước đã 👈</h2><p>Đồng hồ <strong>${p.time_limit_min} phút</strong> chỉ bắt đầu chạy khi bạn bấm <strong>Bắt đầu viết</strong>. Bạn có thể đọc đề, bài đọc và mẫu câu trước.</p>`}
            ${rev ? '<div class="info-box" style="margin:10px 0">Bạn đang <strong>viết lại</strong> bài đã được chấm. Hãy sửa các lỗi giáo viên đã chỉ ra.</div>' : ''}
            <ul class="start-rules">
              <li>Tự viết 100%. <strong>Không dùng AI</strong>, Google Dịch, Grammarly hay công cụ sửa lỗi.</li>
              <li>${pasteAllowed() ? 'Giáo viên đang <strong>tạm cho phép dán</strong>, nhưng mỗi lần dán vẫn được ghi lại.' : 'Không dán (paste) văn bản vào bài. Việc dán sẽ bị chặn và ghi lại.'}</li>
              <li>Hết giờ bạn vẫn viết tiếp được, nhưng thời gian thêm sẽ được ghi lại.</li>
            </ul>
            <label class="pledge"><input type="checkbox" id="pledge"> <span>Tôi cam kết tự viết bài này, không dùng AI hay công cụ hỗ trợ viết.</span></label>
            <div class="row" style="justify-content:center;margin-top:14px">
              <a class="btn ghost" href="#/home">Quay lại</a>
              <button class="btn orange" id="start-btn" disabled>${resuming ? '▶ Tiếp tục viết' : '▶ Bắt đầu viết'}</button>
            </div>
          </div>
        </div>
      </div>
    </div>`;

  const ta = document.getElementById('essay');
  const $timer = document.getElementById('timer');
  const $timerLabel = document.getElementById('timer-label');
  const $timerTotal = document.getElementById('timer-total');
  const $wc = document.getElementById('wc');
  const $mon = document.getElementById('monitor');
  ta.value = d.content || '';
  let submitted = false;
  let bsCtl = null;
  const parts = guided ? [...document.querySelectorAll('.g-part textarea')] : [];
  const focusEd = () => {
    if (!parts.length) { focusEd(); return; }
    (parts.find((x) => x === document.activeElement) || parts.find((x) => !x.value.trim()) || parts[parts.length - 1]).focus();
  };
  if (parts.length) {
    const saved = Array.isArray(d.parts) && d.parts.length === parts.length ? d.parts : splitIntoParts(ta.value, parts.length);
    parts.forEach((x, i) => { x.value = saved[i] || ''; });
    const join = () => parts.map((x) => x.value.trim()).filter(Boolean).join('\n\n');
    ta.value = join();
    parts.forEach((x, i) => {
      const pwc = x.closest('.g-part').querySelector('.g-wc');
      const upd = () => { const n = countWords(x.value); pwc.textContent = n ? n + ' từ' : ''; };
      upd();
      x.addEventListener('input', (e) => {
        d.parts = parts.map((y) => y.value);
        ta.value = join();
        upd();
        ta.dispatchEvent(new InputEvent('input', { inputType: e.inputType || 'insertText' }));
      });
    });
    bindGuidedParts(document.querySelector('.g-parts'));
  }
  let started = false;
  let warned5 = d.elapsed >= limit - 300;
  let warned0 = d.elapsed >= limit;

  // ----- Biểu đồ bấm được
  const chartBox = document.getElementById('chart-box');
  if (chartBox) bindChart(chartBox, p.chart, tplByKind);

  // ----- Mẫu câu
  document.getElementById('open-tpl')?.addEventListener('click', () => {
    modal({
      title: `📐 Mẫu câu: ${p.task_type === 'task1' ? 'Task 1' : 'Task 2'}${p.category ? ' · ' + esc(p.category) : ''}`,
      body: `<p class="small muted">Thay phần <span class="ph">[trong ngoặc]</span> bằng ý của bạn. Đừng chép nguyên câu, hãy biến tấu cho hợp với bài.</p>${templatesHTML(templates)}`,
      wide: true,
    });
  });

  // ----- Gợi ý
  const showHint = (lv) => {
    const h = hintDefs.find((x) => x[0] === lv);
    const area = document.getElementById('hint-area');
    if (!h || !area || area.querySelector(`[data-shown="${lv}"]`)) return;
    const el = document.createElement('div');
    el.dataset.shown = lv;
    el.className = `hint-card hint-${h[3]}`;
    el.innerHTML = `<div class="hint-title">Gợi ý ${lv}: ${h[1]}</div>` +
      (h[3] === 'v' ? vocabChipsHTML(h[2]) : `<div class="hint-body">${esc(h[2])}</div>`);
    const after = [...area.children].find((c) => Number(c.dataset.shown) > lv);
    area.insertBefore(el, after || null);
    const btn = document.querySelector(`[data-hint="${lv}"]`);
    if (btn) btn.disabled = true;
  };
  d.hints.forEach(showHint);
  document.querySelectorAll('[data-hint]').forEach((b) => b.addEventListener('click', async () => {
    const lv = Number(b.dataset.hint);
    const yes = await confirmBox('Mở gợi ý?', '<p>Bạn đã thử tự suy nghĩ chưa? Việc dùng gợi ý sẽ được ghi lại để giáo viên biết.</p>', 'Mở gợi ý');
    if (!yes || !ctx.alive()) return;
    if (!d.hints.includes(lv)) d.hints.push(lv);
    showHint(lv);
    saveDraft(key, d);
  }));

  // ----- Bài đọc (mở tab mới, không tính là rời trang)
  let readingClickAt = 0;
  document.querySelectorAll('[data-reading]').forEach((a) => a.addEventListener('click', () => {
    readingClickAt = Date.now();
    d.readingOpens++;
    saveDraft(key, d);
  }));

  // ----- Đồng hồ & hiển thị
  const updateUI = () => {
    const words = countWords(ta.value);
    $wc.textContent = `${words} / ${p.min_words} từ`;
    $wc.className = 'wordcount ' + (words >= p.min_words ? 'ok' : 'low');
    const remain = limit - d.elapsed;
    if (!started) {
      $timerLabel.textContent = resuming ? 'Còn lại' : 'Thời gian';
      $timer.textContent = fmtDuration(Math.max(0, remain));
      $timer.className = 'timer';
      $timerTotal.textContent = '';
    } else if (remain >= 0) {
      $timerLabel.textContent = 'Còn lại';
      $timer.textContent = fmtDuration(remain);
      $timer.className = 'timer' + (remain <= 300 ? ' warn' : '');
      $timerTotal.textContent = '';
    } else {
      $timerLabel.textContent = 'Hết giờ · thêm';
      $timer.textContent = '+' + fmtDuration(-remain);
      $timer.className = 'timer over';
      $timerTotal.textContent = `Tổng: ${fmtDuration(d.elapsed)}`;
    }
    $mon.textContent = `🔒 Ghi nhận: dán ${d.paste} · rời trang ${d.tabs}`;
  };

  let iv = null;
  const startTimer = () => {
    started = true;
    if (!d.startedAt) d.startedAt = new Date().toISOString();
    if (d.leftAt) {
      const sec = Math.round((Date.now() - d.leftAt) / 1000);
      d.tabs++; d.away += sec; d.leftAt = null;
    }
    saveDraft(key, d);
    document.getElementById('start-overlay').remove();
    ta.disabled = false;
    parts.forEach((x) => { x.disabled = false; });
    bsCtl?.enable();
    document.getElementById('submit').disabled = false;
    let last = Date.now();
    let lastProg = d.progress.length ? d.progress[d.progress.length - 1][0] : -999;
    let tick = 0;
    iv = setInterval(() => {
      const now = Date.now();
      d.elapsed += (now - last) / 1000;
      last = now;
      if (!warned5 && d.elapsed >= limit - 300) { warned5 = true; toast('⏰ Còn 5 phút!', 'warn', 5000); }
      if (!warned0 && d.elapsed >= limit) {
        warned0 = true;
        toast('⏰ Đã hết giờ! Bạn vẫn viết tiếp được, thời gian thêm sẽ được ghi lại.', 'error', 8000);
      }
      if (d.elapsed - lastProg >= 30) {
        lastProg = Math.round(d.elapsed);
        d.progress.push([lastProg, countWords(ta.value)]);
        if (d.progress.length > 400) d.progress.shift();
      }
      updateUI();
      if (++tick % 3 === 0) { d.content = ta.value; saveDraft(key, d); }
    }, 1000);
    updateUI();
    focusEd();
  };
  onCleanup(() => { if (iv) clearInterval(iv); });
  const startBtn = document.getElementById('start-btn');
  document.getElementById('pledge').addEventListener('change', (e) => { startBtn.disabled = !e.target.checked; });
  startBtn.addEventListener('click', startTimer);

  // ----- Chặn dán / kéo thả (trừ khi giáo viên đang cho phép)
  let pasteShown = null;
  const renderPasteBanner = () => {
    const on = pasteAllowed();
    if (on === pasteShown) return;
    pasteShown = on;
    const el = document.getElementById('paste-banner');
    if (el) el.innerHTML = on ? `<div class="paste-banner">📋 Giáo viên đang <strong>cho phép dán</strong> ${esc(pasteStatusText(pasteUntil))}. Mỗi lần dán vẫn được ghi lại.</div>` : '';
  };
  renderPasteBanner();
  const ivPaste = setInterval(async () => {
    const r = await fetchPasteSetting();
    if (!ctx.alive()) return;
    pasteUntil = r.until;
    pasteShown = null;
    renderPasteBanner();
  }, 30000);
  const ivPasteTick = setInterval(renderPasteBanner, 1000);
  onCleanup(() => { clearInterval(ivPaste); clearInterval(ivPasteTick); });

  let justPasted = false;
  const onPaste = (e) => {
    d.paste++;
    saveDraft(key, d);
    updateUI();
    if (pasteAllowed()) { justPasted = true; return; }
    e.preventDefault();
    toast('⚠️ Không được dán văn bản vào bài. Hãy tự viết!', 'warn', 4000);
  };
  [ta, ...parts].forEach((el) => { el.addEventListener('paste', onPaste); el.addEventListener('drop', onPaste); });
  if (document.getElementById('bs-box')) {
    bsCtl = mountBrainstorm(d.bs, {
      onChange: (bs) => { d.bs = bs; },
      onPaste: (e) => { onPaste(e); return pasteAllowed() && e.type === 'paste'; },
    });
  }
  [ta, ...parts].forEach((el) => el.addEventListener('beforeinput', (e) => {
    if (/^insertFrom(Paste|Drop|PasteAsQuotation)/.test(e.inputType || '') && !pasteAllowed()) e.preventDefault();
  }));
  let prevLen = ta.value.length;
  ta.addEventListener('input', (e) => {
    const diff = ta.value.length - prevLen;
    if (justPasted) {
      justPasted = false;
    } else if (diff > 40 && !/^(history|delete)/.test(e.inputType || '')) {
      d.paste++;
      if (!pasteAllowed()) toast('⚠️ Phát hiện một đoạn văn bản dài được chèn vào cùng lúc. Việc này đã được ghi lại.', 'warn', 4500);
    }
    prevLen = ta.value.length;
    updateUI();
  });

  // ----- Theo dõi rời trang (chỉ tính sau khi đã bắt đầu viết)
  let hiddenAt = null;
  let hiddenForReading = false;
  const onVis = () => {
    if (!started || submitted) return;
    if (document.hidden) {
      hiddenAt = Date.now();
      hiddenForReading = Date.now() - readingClickAt < 5000;
      readingClickAt = 0; // mỗi lần bấm link chỉ miễn cho 1 lần rời trang
      d.content = ta.value; saveDraft(key, d);
      return;
    }
    if (!hiddenAt) return;
    const sec = Math.round((Date.now() - hiddenAt) / 1000);
    hiddenAt = null;
    if (hiddenForReading) {
      hiddenForReading = false;
      d.readingSec += sec;
      saveDraft(key, d);
      toast('👋 Chào mừng quay lại! Nhớ dùng từ vựng vừa đọc vào bài nhé.', 'ok', 4000);
      focusEd();
      return;
    }
    d.tabs++; d.away += sec;
    saveDraft(key, d);
    updateUI();
    if (sec >= 2) {
      modal({
        title: '👀 Bạn vừa rời khỏi trang bài viết',
        body: `<p>Bạn đã rời trang khoảng <strong>${fmtDuration(sec)}</strong>. Việc này đã được ghi lại cho giáo viên.</p>
          <div class="warn-box">Nhắc lại: không dùng AI, Google Dịch hay công cụ sửa lỗi trong khi viết.</div>`,
        actions: [{ label: 'Tôi hiểu, tiếp tục viết', value: true }],
      }).then(() => focusEd());
    }
  };
  document.addEventListener('visibilitychange', onVis);
  const onUnload = (e) => {
    if (submitted || !started) return;
    d.content = ta.value; d.leftAt = Date.now(); saveDraft(key, d);
    if (ta.value.trim()) { e.preventDefault(); e.returnValue = ''; }
  };
  window.addEventListener('beforeunload', onUnload);
  onCleanup(() => {
    document.removeEventListener('visibilitychange', onVis);
    window.removeEventListener('beforeunload', onUnload);
    if (!submitted && started) { d.content = ta.value; d.leftAt = Date.now(); saveDraft(key, d); }
  });

  // ----- Nộp bài
  document.getElementById('submit').addEventListener('click', async () => {
    const content = ta.value.replace(/\r\n?/g, '\n').trim();
    const words = countWords(content);
    if (words < 20) { toast('Bài viết quá ngắn để nộp.', 'error'); return; }
    const over = d.elapsed > limit;
    const yes = await confirmBox('Nộp bài?', `
      <p>Số từ: <strong>${words}</strong>${words < p.min_words ? ` <span class="badge warn">dưới ${p.min_words} từ</span>` : ''}</p>
      <p>Tổng thời gian: <strong>${fmtDuration(d.elapsed)}</strong>${over ? ` <span class="badge warn">thêm ${fmtDuration(d.elapsed - limit)}</span>` : ''}</p>
      <p class="muted small">Sau khi nộp bạn sẽ không sửa được bài này nữa.</p>`, 'Nộp bài', 'orange');
    if (!yes || !ctx.alive()) return;
    const btn = document.getElementById('submit');
    btn.disabled = true;
    const row = {
      prompt_id: promptId,
      revision_of: rev,
      content,
      word_count: words,
      started_at: d.startedAt,
      time_spent_sec: Math.round(d.elapsed),
      paste_attempts: d.paste,
      tab_switches: d.tabs,
      tab_away_sec: d.away,
      hints_used: d.hints.length ? Math.max(...d.hints) : 0,
      progress: [...d.progress, [Math.round(d.elapsed), words]],
      reading_opens: d.readingOpens || 0,
      reading_sec: d.readingSec || 0,
    };
    if (bsCtl) { const bs = bsCtl.get(); if (bsHasContent(bs)) row.brainstorm = bs; }
    let { data, error: err } = await sb.from('submissions').insert(row).select('id').single();
    if (err && /brainstorm/.test(err.message)) {
      delete row.brainstorm; // CSDL chưa có cột brainstorm → nộp bài không kèm ô nháp
      ({ data, error: err } = await sb.from('submissions').insert(row).select('id').single());
    }
    if (err && /reading_(opens|sec)/.test(err.message)) {
      // CSDL chưa cập nhật cột mới → nộp không kèm thông tin bài đọc
      delete row.reading_opens; delete row.reading_sec;
      ({ data, error: err } = await sb.from('submissions').insert(row).select('id').single());
    }
    if (err) {
      btn.disabled = false;
      toast('Không nộp được bài: ' + err.message, 'error', 6000);
      return;
    }
    submitted = true;
    localStorage.removeItem(key);
    toast('✅ Đã nộp bài!', 'ok');
    location.hash = '#/result/' + data.id;
  });

  updateUI();
}

// =====================================================================
//  KẾT QUẢ (học sinh xem feedback; giáo viên xem trước)
// =====================================================================
async function viewResult(ctx) {
  const id = Number(ctx.params[0]);
  const { data: s, error } = await sb.from('submissions')
    .select('*, prompts(*), profiles(full_name)').eq('id', id).maybeSingle();
  if (!ctx.alive()) return;
  if (error) throw error;
  if (!s) { renderError('Không tìm thấy bài làm.'); return; }
  const p = s.prompts || {};
  const [{ data: anns }, { data: ans }, fbRes, samples] = await Promise.all([
    sb.from('annotations').select('*').eq('submission_id', id).order('start_offset'),
    sb.from('prompt_answers').select('model_answer').eq('prompt_id', s.prompt_id).maybeSingle(),
    sb.from('submission_feedback').select('rows').eq('submission_id', id).maybeSingle(),
    fetchAll(() => sb.from('teacher_samples').select('id, title, word_count, published').eq('prompt_id', s.prompt_id).order('created_at')).catch(() => []),
  ]);
  if (!ctx.alive()) return;
  const list = anns || [];
  const pubSamples = samples.filter((x) => x.published);
  const fbRows = fbRes && !fbRes.error && fbRes.data && Array.isArray(fbRes.data.rows) && fbRes.data.rows.length ? fbRes.data.rows : null;
  const graded = s.status === 'graded';
  const isTeacher = state.profile.role === 'teacher';
  const counts = { TA: 0, CC: 0, LR: 0, GRA: 0 };
  list.forEach((a) => { counts[a.criterion]++; });
  const hasFixes = list.some((a) => a.end_offset > a.start_offset && (a.correction || '').trim());

  $app.innerHTML = `
    <div class="page-head">
      <div>
        <div class="row" style="gap:6px;margin-bottom:6px">
          <span class="badge ${p.task_type}">${p.task_type === 'task1' ? 'Task 1' : 'Task 2'}</span>
          ${graded ? '<span class="badge graded">Đã chấm</span>' : '<span class="badge submitted">Chờ chấm</span>'}
          ${s.revision_of ? `<a class="badge" href="#/result/${s.revision_of}">Bài viết lại · xem bài gốc</a>` : ''}
        </div>
        <h1>${esc(p.title || 'Bài làm')}</h1>
        <p class="muted small">${isTeacher ? esc(s.profiles?.full_name || '') + ' · ' : ''}Nộp ${fmtDate(s.submitted_at)} · ${s.word_count} từ · làm trong ${fmtDuration(s.time_spent_sec)}</p>
      </div>
      <div class="row">
        ${isTeacher ? `<a class="btn ghost" href="#/t/grade/${s.id}">✏️ Chấm / sửa</a>` : ''}
        ${!isTeacher && graded ? `<a class="btn" href="#/write/${s.prompt_id}?rev=${s.id}">Viết lại bài này</a>` : ''}
      </div>
    </div>

    ${graded ? `
      <div class="band-grid">
        ${['TA', 'CC', 'LR', 'GRA'].map((c) => `
          <div class="band-tile" style="--c:${CRITERIA[c].color}">
            <div class="label">${CRITERIA[c].name}</div>
            <div class="value">${fmtBand(s['band_' + c.toLowerCase()])}</div>
            <div class="small muted">${counts[c]} lỗi</div>
          </div>`).join('')}
        <div class="band-tile overall"><div class="label">Overall</div><div class="value">${fmtBand(s.band_overall)}</div></div>
      </div>
    ` : '<div class="info-box">⏳ Bài của bạn đang chờ giáo viên chấm. Trong lúc chờ, bạn có thể đọc bài mẫu bên dưới.</div>'}

    <div class="write-layout result-layout" style="margin-top:16px">
    <aside class="prompt-pane">
      <div class="card">
        <div class="row between"><h3 style="margin:0">📄 Đề bài</h3><span class="small muted">${p.task_type === 'task1' ? 'Task 1' : 'Task 2'}${p.category ? ' · ' + esc(p.category) : ''}</span></div>
        <div class="prompt-text" style="margin-top:10px">${esc(p.prompt || '')}</div>
        ${promptVisualHTML(p)}
      </div>
      ${brainstormViewHTML(s.brainstorm)}
    </aside>
    <div class="result-main">
    ${graded && s.teacher_comment ? `<div class="card"><h3>💬 Nhận xét của giáo viên</h3>${richTextHTML(s.teacher_comment)}</div>` : ''}

    ${graded && fbRows ? `
    <div class="card">
      <div class="row between" style="margin-bottom:6px">
        <h2 style="margin:0">✍️ Bài chữa chi tiết</h2>
        <div class="tabs" id="fbtabs" style="margin:0"><button class="active" data-v="fb">Bài chữa</button><button data-v="orig">Bài gốc</button></div>
      </div>
      ${feedbackLegendHTML()}
      <div id="fb-view">${feedbackHTML(fbRows)}</div>
      <div id="fb-orig" class="essay-view" hidden>${esc(s.content)}</div>
    </div>` : `
    <div class="grade-layout stack">
      <div>
        <div class="row between" style="margin-bottom:8px">
          <h2 style="margin:0">Bài viết của bạn</h2>
          ${graded && hasFixes ? `<div class="tabs" id="vtabs" style="margin:0">
            <button class="active" data-v="orig">Bài gốc + lỗi</button><button data-v="fixed">Bài đã sửa</button></div>` : ''}
        </div>
        <div class="essay-view" id="essay"></div>
      </div>
      <div class="grade-side">
        ${graded ? `
          <h2>Lỗi & cách sửa (${list.length})</h2>
          <div class="tabs" id="ctabs">
            <button class="active" data-c="all">Tất cả</button>
            ${['TA', 'CC', 'LR', 'GRA'].map((c) => `<button data-c="${c}">${c} (${counts[c]})</button>`).join('')}
          </div>
          <div id="errlist"></div>` : ''}
      </div>
    </div>`}

    ${graded && s.corrected_html ? `
      <div class="card" id="corrected-card">
        <h2 style="margin-top:0">✅ Bài đã sửa hoàn chỉnh</h2>
        <p class="small muted" style="margin-top:-4px">Bản giáo viên đã sửa toàn bộ. So sánh với bài của bạn để thấy cách viết tốt hơn.</p>
        <div class="corrected-full">${richTextHTML(s.corrected_html)}</div>
      </div>` : ''}

    ${ans?.model_answer ? `
      <details class="card" ${graded ? '' : 'open'}>
        <summary><strong>📘 Bài mẫu tham khảo</strong></summary>
        <div class="model-answer" style="margin-top:12px">${esc(ans.model_answer)}</div>
      </details>` : ''}
    ${pubSamples.length ? `<div class="card"><h3 style="margin-top:0">📘 Bài mẫu của giáo viên</h3>
      <div class="row" style="gap:8px;flex-wrap:wrap">${pubSamples.map((x) => `<a class="btn ghost small" href="#/sample/${x.id}">${esc(x.title || 'Bài mẫu')} · ${x.word_count} từ</a>`).join('')}</div></div>` : ''}
    </div>
    </div>`;

  paintBrainstormView($app, s.brainstorm);
  if (graded && fbRows) {
    wireFeedback(document.getElementById('fb-view'));
    document.querySelectorAll('#fbtabs button').forEach((b) => b.addEventListener('click', () => {
      document.querySelectorAll('#fbtabs button').forEach((x) => x.classList.toggle('active', x === b));
      document.getElementById('fb-view').hidden = b.dataset.v !== 'fb';
      document.getElementById('fb-orig').hidden = b.dataset.v !== 'orig';
    }));
    return;
  }
  const essayEl = document.getElementById('essay');
  essayEl.innerHTML = highlightedHTML(s.content, list);
  if (!graded) return;

  const listEl = document.getElementById('errlist');
  const renderErrs = (c) => {
    const items = list.filter((a) => c === 'all' || a.criterion === c);
    listEl.innerHTML = items.length ? items.map((a) => errorItemHTML(a)).join('')
      : '<div class="empty">Không có lỗi nào ở mục này 🎉</div>';
  };
  renderErrs('all');
  wireEssayAndList(essayEl, listEl);
  document.querySelectorAll('#ctabs button').forEach((b) => b.addEventListener('click', () => {
    document.querySelectorAll('#ctabs button').forEach((x) => x.classList.toggle('active', x === b));
    renderErrs(b.dataset.c);
  }));
  document.querySelectorAll('#vtabs button').forEach((b) => b.addEventListener('click', () => {
    document.querySelectorAll('#vtabs button').forEach((x) => x.classList.toggle('active', x === b));
    essayEl.innerHTML = b.dataset.v === 'fixed' ? correctedHTML(s.content, list) : highlightedHTML(s.content, list);
  }));
}

// =====================================================================
//  THỐNG KÊ LỖI (dùng chung cho học sinh & giáo viên)
// =====================================================================
async function renderStats(container, { studentId = null, studentIds = null, ctx }) {
  const subsQ = () => {
    let q = sb.from('submissions')
      .select('id, student_id, submitted_at, band_ta, band_cc, band_lr, band_gra, band_overall, prompts(title, task_type)')
      .eq('status', 'graded').order('submitted_at', { ascending: true });
    if (studentId) q = q.eq('student_id', studentId);
    else if (studentIds) q = q.in('student_id', studentIds);
    return q;
  };
  const annQ = () => {
    let q = sb.from('annotations')
      .select('id, criterion, tag, quote, correction, explanation, start_offset, end_offset, submission_id, submissions!inner(student_id, status)')
      .eq('submissions.status', 'graded');
    if (studentId) q = q.eq('submissions.student_id', studentId);
    else if (studentIds) q = q.in('submissions.student_id', studentIds);
    return q;
  };
  const [subs, anns] = await Promise.all([fetchAll(subsQ), fetchAll(annQ)]);
  if (!ctx.alive()) return;
  const individual = !!studentId || state.profile.role === 'student';

  if (!subs.length) {
    container.innerHTML = '<div class="card empty">Chưa có bài nào được chấm.</div>';
    return;
  }

  const draw = (period) => {
    let S = subs;
    if (period === 'last5') S = subs.slice(-5);
    const ids = new Set(S.map((s) => s.id));
    const A = anns.filter((a) => ids.has(a.submission_id));
    const agg = aggregateErrors(A);
    const avg = (k) => {
      const v = S.map((s) => Number(s[k])).filter(Number.isFinite);
      return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
    };
    const avgs = { TA: avg('band_ta'), CC: avg('band_cc'), LR: avg('band_lr'), GRA: avg('band_gra') };
    const weakest = Object.entries(avgs).filter(([, v]) => v !== null).sort((a, b) => a[1] - b[1])[0];
    const top = agg.tags.slice(0, 3);

    container.innerHTML = `
      <div class="grid cols-4">
        <div class="card"><div class="muted small">Bài đã chấm</div><div class="stat-big">${S.length}</div></div>
        <div class="card"><div class="muted small">Band trung bình</div><div class="stat-big">${avg('band_overall') !== null ? avg('band_overall').toFixed(1) : '–'}</div></div>
        <div class="card"><div class="muted small">Tổng số lỗi</div><div class="stat-big">${agg.total}</div></div>
        <div class="card"><div class="muted small">Lỗi trung bình / bài</div><div class="stat-big">${(agg.total / S.length).toFixed(1)}</div></div>
      </div>

      ${top.length ? `
      <div class="card" style="margin-top:16px;border-left:4px solid var(--accent-2)">
        <h2>🎯 Cần tập trung cải thiện</h2>
        ${weakest ? `<p>Tiêu chí yếu nhất: <strong>${CRITERIA[weakest[0]].name}</strong> (trung bình ${weakest[1].toFixed(1)}).</p>` : ''}
        <ol style="margin:0;padding-left:20px">
          ${top.map((t) => `<li><strong>${esc(tagLabel(t.criterion, t.tag))}</strong> ${critBadge(t.criterion)} · ${t.count} lần</li>`).join('')}
        </ol>
      </div>` : ''}

      ${individual && S.length > 1 ? `
      <div class="card" style="margin-top:16px">
        <h2>📈 Band qua từng bài</h2>
        ${lineChart({
          xLabels: S.map((s) => new Date(s.submitted_at).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' })),
          yMin: 3, yMax: 9, yStep: 1,
          series: [
            { name: 'Overall', color: '#1e3a5f', width: 3, values: S.map((s) => (s.band_overall === null ? null : Number(s.band_overall))) },
            ...['TA', 'CC', 'LR', 'GRA'].map((c) => ({
              name: c, color: CRITERIA[c].color, width: 1.5,
              values: S.map((s) => (s['band_' + c.toLowerCase()] === null ? null : Number(s['band_' + c.toLowerCase()]))),
            })),
          ],
        })}
      </div>` : ''}

      <div class="grid cols-2" style="margin-top:16px">
        <div class="card">
          <h2>Lỗi theo tiêu chí</h2>
          ${barRows(['TA', 'CC', 'LR', 'GRA'].map((c) => ({
            label: `${critBadge(c)} ${CRITERIA[c].vi}`, value: agg.byCrit[c], color: CRITERIA[c].color,
          })))}
          <h3 style="margin-top:18px">Band trung bình theo tiêu chí</h3>
          ${barRows(['TA', 'CC', 'LR', 'GRA'].map((c) => ({
            label: `${critBadge(c)} ${CRITERIA[c].vi}`, value: avgs[c] !== null ? +avgs[c].toFixed(1) : 0, color: CRITERIA[c].color,
          })), 9)}
        </div>
        <div class="card">
          <h2>Lỗi hay mắc nhất</h2>
          ${barRows(agg.tags.slice(0, 10).map((t) => ({
            label: esc(tagLabel(t.criterion, t.tag)), value: t.count, color: CRITERIA[t.criterion].color,
          })))}
        </div>
      </div>

      <div class="card" style="margin-top:16px">
        <h2>Ví dụ lỗi & cách sửa</h2>
        ${agg.tags.slice(0, 8).map((t) => `
          <details style="margin-bottom:10px">
            <summary>${critBadge(t.criterion)} <strong>${esc(tagLabel(t.criterion, t.tag))}</strong> <span class="muted">(${t.count} lần)</span></summary>
            <div style="margin-top:8px">${t.examples.map((a) => errorItemHTML(a)).join('')}</div>
          </details>`).join('') || '<div class="empty">Chưa có lỗi nào được đánh dấu.</div>'}
      </div>`;
  };

  container.innerHTML = '';
  const tabs = document.createElement('div');
  tabs.className = 'tabs';
  tabs.innerHTML = '<button class="active" data-p="all">Tất cả các bài</button><button data-p="last5">5 bài gần nhất</button>';
  container.before(tabs);
  onCleanup(() => tabs.remove());
  tabs.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
    tabs.querySelectorAll('button').forEach((x) => x.classList.toggle('active', x === b));
    draw(b.dataset.p);
  }));
  draw('all');
}

async function viewMyStats(ctx) {
  $app.innerHTML = `
    <div class="page-head"><div><h1>Lỗi của tôi</h1>
    <p class="muted">Tổng hợp từ tất cả bài đã được chấm, giúp bạn biết mình hay sai ở đâu.</p></div></div>
    <div id="stats"><div class="loading">Đang tải…</div></div>`;
  await renderStats(document.getElementById('stats'), { studentId: state.user.id, ctx });
}

// =====================================================================
//  GIÁO VIÊN: DANH SÁCH BÀI
// =====================================================================
function integrityBadges(s, p) {
  const out = [];
  if (s.paste_attempts > 0) out.push(`<span class="badge warn">Dán ${s.paste_attempts}</span>`);
  if (s.tab_switches > 0) out.push(`<span class="badge ${s.tab_switches >= 3 ? 'warn' : ''}">Rời trang ${s.tab_switches}</span>`);
  if (s.hints_used > 0) out.push(`<span class="badge">Gợi ý cấp ${s.hints_used}</span>`);
  if (p && s.time_spent_sec > p.time_limit_min * 60) out.push('<span class="badge warn">Quá giờ</span>');
  if (p && s.word_count < p.min_words) out.push('<span class="badge warn">Thiếu từ</span>');
  return out.join(' ') || '<span class="muted small">–</span>';
}

async function viewQueue(ctx) {
  const tab = ctx.query.get('tab') || 'submitted';
  const classFilter = ctx.query.get('class') || '';
  let q = sb.from('submissions')
    .select('id, student_id, submitted_at, graded_at, word_count, time_spent_sec, paste_attempts, tab_switches, hints_used, status, band_overall, revision_of, prompts(title, task_type, min_words, time_limit_min), profiles(full_name, class_id)')
    .eq('status', tab);
  q = tab === 'submitted' ? q.order('submitted_at', { ascending: true }) : q.order('graded_at', { ascending: false }).limit(300);
  const [{ data: all, error }, { data: classes }] = await Promise.all([q, sb.from('classes').select('id, code, level').order('code')]);
  if (!ctx.alive()) return;
  if (error) throw error;
  const codeOf = Object.fromEntries((classes || []).map((c) => [c.id, c.code]));
  const data = classFilter ? all.filter((s) => String(s.profiles?.class_id) === classFilter) : all;
  const qs = (extra) => {
    const u = new URLSearchParams();
    if (tab !== 'submitted') u.set('tab', tab);
    if (classFilter) u.set('class', classFilter);
    Object.entries(extra).forEach(([k, v]) => (v ? u.set(k, v) : u.delete(k)));
    const str = u.toString();
    return '#/t/queue' + (str ? '?' + str : '');
  };
  $app.innerHTML = `
    <div class="page-head"><div><h1>${tab === 'submitted' ? 'Bài chờ chấm' : 'Bài đã chấm'}</h1>
    <p class="muted">${tab === 'submitted' ? 'Bài nộp sớm nhất ở trên cùng.' : '300 bài chấm gần nhất.'} ${data.length} bài.</p></div>
    ${(classes || []).length ? `<div style="min-width:200px"><select id="qclass">
      <option value="">Tất cả các lớp</option>
      ${classes.map((c) => `<option value="${c.id}" ${String(c.id) === classFilter ? 'selected' : ''}>Lớp ${esc(c.code)} ${esc(c.level)}</option>`).join('')}
    </select></div>` : ''}</div>
    <div class="tabs">
      <a class="btn small ${tab === 'submitted' ? '' : 'ghost'}" href="${qs({ tab: '' })}">Chờ chấm</a>
      <a class="btn small ${tab === 'graded' ? '' : 'ghost'}" href="${qs({ tab: 'graded' })}">Đã chấm</a>
    </div>
    <div class="card">${data.length ? `
      <table class="list"><thead><tr><th>Học sinh</th><th>Lớp</th><th>Đề</th><th>Nộp lúc</th><th>Số từ</th><th>Thời gian</th><th>Giám sát</th><th>Band</th></tr></thead>
      <tbody>${data.map((s) => `
        <tr class="clickable" data-href="#/t/grade/${s.id}">
          <td><strong>${esc(s.profiles?.full_name || '')}</strong></td>
          <td>${esc(codeOf[s.profiles?.class_id] || '')}</td>
          <td><span class="badge ${s.prompts?.task_type}">${s.prompts?.task_type === 'task1' ? 'T1' : 'T2'}</span> ${esc(s.prompts?.title || '')}
            ${s.revision_of ? '<span class="badge">Viết lại</span>' : ''}</td>
          <td class="small">${fmtDate(s.submitted_at)}</td>
          <td>${s.word_count}</td>
          <td>${fmtDuration(s.time_spent_sec)}</td>
          <td>${integrityBadges(s, s.prompts)}</td>
          <td><strong>${fmtBand(s.band_overall)}</strong></td>
        </tr>`).join('')}</tbody></table>` : '<div class="empty">Không có bài nào 🎉</div>'}
    </div>`;
  $app.querySelectorAll('tr[data-href]').forEach((tr) => tr.addEventListener('click', () => { location.hash = tr.dataset.href; }));
  const qc = document.getElementById('qclass');
  if (qc) qc.addEventListener('change', () => { location.hash = qs({ class: qc.value }); });
}

// =====================================================================
//  GIÁO VIÊN: CHẤM BÀI
// =====================================================================
async function viewGrade(ctx) {
  const id = Number(ctx.params[0]);
  const [{ data: s, error }, { data: anns }, { data: historyData }, fbRes] = await Promise.all([
    sb.from('submissions').select('*, prompts(*), profiles(full_name)').eq('id', id).maybeSingle(),
    sb.from('annotations').select('*').eq('submission_id', id).order('start_offset'),
    sb.from('annotations').select('criterion, tag, correction, explanation').order('created_at', { ascending: false }).limit(500),
    sb.from('submission_feedback').select('rows').eq('submission_id', id).maybeSingle(),
  ]);
  const fbTableMissing = !!(fbRes && fbRes.error);
  let fbRows = fbRes && fbRes.data && Array.isArray(fbRes.data.rows) && fbRes.data.rows.length ? fbRes.data.rows : null;
  let fbDirty = false;
  if (!ctx.alive()) return;
  if (error) throw error;
  if (!s) { renderError('Không tìm thấy bài làm.'); return; }
  const p = s.prompts || {};
  let list = anns || [];
  const history = historyData || [];
  const text = s.content;
  const bandOpts = (v) => ['<option value="">–</option>',
    ...Array.from({ length: 19 }, (_, i) => i / 2).map((b) => `<option value="${b}" ${Number(v) === b && v !== null ? 'selected' : ''}>${b.toFixed(1)}</option>`)].join('');

  $app.innerHTML = `
    <div class="page-head">
      <div>
        <div class="row" style="gap:6px;margin-bottom:6px">
          <span class="badge ${p.task_type}">${p.task_type === 'task1' ? 'Task 1' : 'Task 2'}</span>
          ${s.status === 'graded' ? '<span class="badge graded">Đã chấm</span>' : '<span class="badge submitted">Chờ chấm</span>'}
          ${s.revision_of ? `<a class="badge" href="#/result/${s.revision_of}" target="_blank">Bài viết lại · xem bài gốc ↗</a>` : ''}
        </div>
        <h1>${esc(s.profiles?.full_name || '')} – ${esc(p.title || '')}</h1>
        <p class="muted small">Nộp ${fmtDate(s.submitted_at)}</p>
      </div>
      <div class="row">
        <a class="btn ghost" href="#/result/${s.id}">Xem như học sinh</a>
        <button class="btn ghost small" id="del-sub" style="color:var(--danger);border-color:var(--danger)">Xoá bài</button>
      </div>
    </div>

    <div class="grade-layout">
      <div>
        <details class="card"><summary><strong>Đề bài</strong></summary>
          <div class="prompt-text" style="margin-top:10px">${esc(p.prompt || '')}</div>
          ${promptVisualHTML(p)}
        </details>
        <div class="tabs mode-tabs" id="mode-tabs" style="margin-top:14px">
          <button data-mode="direct">✍️ Chữa trực tiếp</button>
          <button data-mode="paste">📋 Dán bảng từ Word</button>
          <button data-mode="mark">🖱️ Đánh dấu nhanh</button>
        </div>
        <div id="mode-direct">
          <div class="info-box">Sửa thẳng vào bài: gõ hoặc <b>dán chữ đã sửa</b> (giữ gạch ngang, màu, đậm, nghiêng). <b>Bôi đen</b> chỗ sai rồi bấm <b>💬 Chú thích</b> để thêm nhận xét. Bấm vào chỗ đã chú thích để sửa hoặc xoá.</div>
          <div class="ed-toolbar" id="ed-toolbar">
            <button type="button" data-cmd="strike" title="Gạch ngang (chữ sai)"><s>Sai</s></button>
            <button type="button" data-cmd="red" title="Chữ sửa: đỏ, in đậm"><b style="color:#dc2626">Sửa</b></button>
            <button type="button" data-cmd="bold" title="In đậm (Ctrl+B)"><b>B</b></button>
            <button type="button" data-cmd="italic" title="In nghiêng (Ctrl+I)"><i>I</i></button>
            <button type="button" data-cmd="clear" title="Xoá định dạng của phần đang chọn">Xoá định dạng</button>
            <span class="spacer"></span>
            <button type="button" data-cmd="comment" class="ed-cbtn">💬 Chú thích</button>
            <button type="button" data-cmd="reset" title="Bỏ hết phần sửa, lấy lại bài gốc của học sinh">↺ Bài gốc</button>
          </div>
          <div class="ed-wrap" id="ed-wrap">
            <div class="ed" id="ed" contenteditable="true" spellcheck="false"></div>
            <button type="button" class="ed-float" id="ed-float" hidden>💬 Chú thích</button>
            <div class="ed-pop" id="ed-pop" hidden></div>
          </div>
          <div class="small muted" id="ed-stats" style="margin-top:6px"></div>
        </div>
        <div id="mode-paste">
          <div class="info-box">Copy <b>cả bảng 2 cột</b> (Bài làm đã chấm | Loại lỗi) trong Word hoặc Google Docs, bấm vào ô bên dưới rồi <b>Ctrl + V</b>.
            Gạch ngang, màu chữ, in đậm, in nghiêng và bôi màu đều được giữ nguyên. Mỗi ghi chú bắt đầu bằng <b>[Tốt]</b>, <b>[TA]</b>, <b>[CC]</b>, <b>[LR]</b> hoặc <b>[GRA]</b>.</div>
          ${fbTableMissing ? '<div class="error-box" style="margin-top:8px">Cơ sở dữ liệu chưa có bảng lưu bài chữa (submission_feedback). Hãy chạy đoạn SQL Claude gửi trước khi dùng chức năng này.</div>' : ''}
          <div class="paste-zone" id="paste-zone" contenteditable="true" spellcheck="false" data-ph="📋 Bấm vào đây rồi Ctrl + V để dán bảng chấm…"></div>
          <div class="row" style="margin:6px 0 10px"><span id="fb-stats" class="small muted"></span><span class="spacer"></span>
            <button class="btn ghost small" id="fb-clear" type="button">Xoá bản dán</button></div>
          <div class="small muted" style="margin-bottom:4px">Xem trước: học sinh sẽ thấy đúng như dưới đây.</div>
          ${feedbackLegendHTML()}
          <div id="fb-preview"></div>
          <details style="margin-top:10px"><summary class="small">Bài gốc của học sinh</summary><div class="essay-view" style="margin-top:6px">${esc(s.content)}</div></details>
        </div>
        <div id="mode-mark" hidden>
          <div class="info-box" style="margin:0 0 10px">🖱️ <strong>Bôi đen</strong> một từ/câu trong bài để đánh dấu lỗi. Bấm vào chỗ đã tô màu để xem lỗi.</div>
          <div class="essay-view selectable" id="essay"></div>
        </div>
        <div class="card" style="margin-top:16px">
          <div class="row between"><h3 style="margin:0">✅ Bài đã sửa hoàn chỉnh (bản full)</h3><span class="small muted">Không bắt buộc</span></div>
          <p class="small muted" style="margin:4px 0 8px">Dán toàn bộ bài đã sửa (từ Word / Google Docs, giữ màu, đậm, nghiêng, gạch ngang) hoặc gõ trực tiếp. Học sinh sẽ thấy bản này sau khi bạn trả bài.</p>
          ${richBoxHTML('corrected-full', s.corrected_html, '📋 Bấm vào đây rồi Ctrl + V để dán bản đã sửa hoàn chỉnh…', { tall: true })}
        </div>
        ${brainstormViewHTML(s.brainstorm)}
        <div class="card" style="margin-top:16px">
          <h3>Giám sát quá trình viết</h3>
          <div class="grid cols-2">
            <div class="integrity">
              <div><span>Số từ</span><strong>${s.word_count} / ${p.min_words}</strong></div>
              <div><span>Thời gian</span><strong>${fmtDuration(s.time_spent_sec)} / ${p.time_limit_min}:00</strong></div>
              <div><span>Lần dán bị chặn / chèn hàng loạt</span><strong>${s.paste_attempts}</strong></div>
              <div><span>Số lần rời trang</span><strong>${s.tab_switches} (${fmtDuration(s.tab_away_sec)})</strong></div>
              <div><span>Gợi ý đã dùng</span><strong>${s.hints_used ? 'đến cấp ' + s.hints_used : 'không'}</strong></div>
              <div><span>Mở bài đọc (không tính rời trang)</span><strong>${s.reading_opens ? `${s.reading_opens} lần · ${fmtDuration(s.reading_sec)}` : 'không'}</strong></div>
            </div>
            <div>
              <div class="small muted">Số từ theo thời gian (phút)</div>
              ${Array.isArray(s.progress) && s.progress.length > 1 ? (() => {
                const maxW = Math.max(...s.progress.map((x) => x[1]), 50);
                const yMax = Math.ceil(maxW / 50) * 50;
                return lineChart({
                  xLabels: s.progress.map((x) => String(Math.round(x[0] / 60))),
                  yMin: 0, yMax, yStep: yMax / 5, width: 400, height: 180,
                  series: [{ name: 'Số từ', color: '#1e3a5f', values: s.progress.map((x) => x[1]), dots: false }],
                });
              })() : '<div class="empty small">Không đủ dữ liệu</div>'}
              <div class="hint">Người tự viết thường có đường tăng dần đều. Đường nhảy vọt đột ngột là dấu hiệu đáng chú ý.</div>
            </div>
          </div>
        </div>
      </div>

      <div class="grade-side">
        <div id="mark-side">
        <div class="card ann-form" id="ann-form" hidden>
          <h3>Đánh dấu lỗi</h3>
          <div class="quote-preview" id="ann-quote"></div>
          <div class="field" style="margin-top:10px"><label>Tiêu chí</label>
            <div class="row" id="ann-crit" style="gap:6px">${Object.keys(CRITERIA).map((c) =>
              `<button type="button" class="btn small ghost" data-c="${c}" style="border-color:${CRITERIA[c].color};color:${CRITERIA[c].color}">${c}</button>`).join('')}</div></div>
          <div class="field"><label>Loại lỗi</label><select id="ann-tag"></select></div>
          <div class="field"><label>Sửa thành (câu/từ đúng)</label><input type="text" id="ann-corr" placeholder="vd: has increased significantly"></div>
          <div class="field"><label>Giải thích</label><textarea id="ann-expl" rows="3" placeholder="Vì sao sai, quy tắc cần nhớ…"></textarea>
            <div class="suggestions" id="ann-sugg"></div></div>
          <div class="row" style="margin-top:12px"><button class="btn" id="ann-save">Lưu lỗi</button><button class="btn ghost" id="ann-cancel">Huỷ</button></div>
        </div>

        <div class="card">
          <div class="row between"><h3 style="margin:0">Lỗi đã đánh dấu (<span id="ann-count">0</span>)</h3>
            <button class="btn ghost small" id="ann-general">+ Nhận xét chung</button></div>
          <div id="errlist" style="margin-top:10px"></div>
        </div>
        </div>

        <div class="card">
          <h3>Chấm điểm</h3>
          <div class="band-inputs">
            ${['TA', 'CC', 'LR', 'GRA'].map((c) => `<div><label style="color:${CRITERIA[c].color}">${c}</label>
              <select id="band-${c}">${bandOpts(s['band_' + c.toLowerCase()])}</select></div>`).join('')}
          </div>
          <div class="field" style="margin-top:10px"><label>Overall (tự tính, có thể chỉnh)</label>
            <select id="band-overall">${bandOpts(s.band_overall)}</select></div>
          <div class="field"><label>Nhận xét chung</label>
            ${richBoxHTML('comment', s.teacher_comment, 'Điểm mạnh, điểm cần cải thiện, lời khuyên cho bài sau… (dán từ Word giữ nguyên định dạng)')}</div>
          <div class="row" style="margin-top:12px">
            <button class="btn ghost" id="save-draft">Lưu tạm</button>
            <button class="btn orange" id="finish">${s.status === 'graded' ? 'Cập nhật bài đã trả' : 'Hoàn thành & trả bài'}</button>
          </div>
          <div class="hint">Học sinh chỉ thấy lỗi và điểm sau khi bạn bấm "Hoàn thành & trả bài".</div>
        </div>
      </div>
    </div>`;

  const essayEl = document.getElementById('essay');
  const listEl = document.getElementById('errlist');
  const form = document.getElementById('ann-form');
  const tagSel = document.getElementById('ann-tag');
  const corr = document.getElementById('ann-corr');
  const expl = document.getElementById('ann-expl');
  const sugg = document.getElementById('ann-sugg');
  let pending = null; // {start, end, quote}
  let crit = null;

  const renderAll = () => {
    essayEl.innerHTML = highlightedHTML(text, list);
    listEl.innerHTML = list.length ? list.map((a) => errorItemHTML(a, { deletable: true })).join('')
      : '<div class="empty small">Chưa có lỗi nào.</div>';
    document.getElementById('ann-count').textContent = list.length;
  };
  renderAll();
  wireEssayAndList(essayEl, listEl);

  const setCrit = (c) => {
    crit = c;
    document.querySelectorAll('#ann-crit button').forEach((b) => {
      const on = b.dataset.c === c;
      b.classList.toggle('ghost', !on);
      b.style.background = on ? CRITERIA[b.dataset.c].color : '';
      b.style.color = on ? '#fff' : CRITERIA[b.dataset.c].color;
    });
    tagSel.innerHTML = TAGS[c].map(([code, label]) => `<option value="${code}">${esc(label)}</option>`).join('');
    renderSugg();
  };
  const renderSugg = () => {
    if (!crit) { sugg.innerHTML = ''; return; }
    const seen = new Set();
    const items = history.filter((h) => h.criterion === crit && h.tag === tagSel.value && (h.explanation || '').trim())
      .filter((h) => (seen.has(h.explanation) ? false : seen.add(h.explanation))).slice(0, 5);
    sugg.innerHTML = items.length ? '<span class="small muted">Giải thích đã dùng trước đây:</span>' +
      items.map((h, i) => `<button type="button" data-i="${i}">${esc(h.explanation)}</button>`).join('') : '';
    sugg.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => { expl.value = items[Number(b.dataset.i)].explanation; }));
  };
  tagSel.addEventListener('change', renderSugg);
  document.querySelectorAll('#ann-crit button').forEach((b) => b.addEventListener('click', () => setCrit(b.dataset.c)));

  const openForm = (sel) => {
    pending = sel;
    form.hidden = false;
    document.getElementById('ann-quote').textContent = sel.quote ? `"${sel.quote}"` : '(Nhận xét chung cho toàn bài, không gắn với đoạn văn cụ thể)';
    corr.value = sel.quote || '';
    expl.value = '';
    if (!crit) setCrit(sel.quote ? 'GRA' : 'TA'); else renderSugg();
    form.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    corr.focus();
    corr.select();
  };
  const closeForm = () => { form.hidden = true; pending = null; };

  const onSelect = () => {
    const sel = window.getSelection();
    if (!sel.rangeCount || sel.isCollapsed) return;
    const range = sel.getRangeAt(0);
    if (!essayEl.contains(range.startContainer) || !essayEl.contains(range.endContainer)) return;
    const pre = document.createRange();
    pre.selectNodeContents(essayEl);
    pre.setEnd(range.startContainer, range.startOffset);
    let start = pre.toString().length;
    let end = start + range.toString().length;
    while (start < end && /\s/.test(text[start])) start++;
    while (end > start && /\s/.test(text[end - 1])) end--;
    if (end <= start) return;
    openForm({ start, end, quote: text.slice(start, end) });
  };
  essayEl.addEventListener('mouseup', () => setTimeout(onSelect, 0));
  essayEl.addEventListener('touchend', () => setTimeout(onSelect, 300));
  essayEl.addEventListener('keyup', onSelect);

  document.getElementById('ann-general').addEventListener('click', () => openForm({ start: 0, end: 0, quote: '' }));
  document.getElementById('ann-cancel').addEventListener('click', closeForm);
  document.getElementById('ann-save').addEventListener('click', async () => {
    if (!pending || !crit) { toast('Hãy chọn tiêu chí.', 'warn'); return; }
    const row = {
      submission_id: id, start_offset: pending.start, end_offset: pending.end, quote: pending.quote,
      criterion: crit, tag: tagSel.value, correction: corr.value.trim(), explanation: expl.value.trim(),
    };
    if (row.correction === row.quote) row.correction = '';
    const { data, error: err } = await sb.from('annotations').insert(row).select('*').single();
    if (err) { toast('Lỗi khi lưu: ' + err.message, 'error'); return; }
    list.push(data);
    list.sort((a, b) => a.start_offset - b.start_offset);
    history.unshift({ criterion: data.criterion, tag: data.tag, correction: data.correction, explanation: data.explanation });
    window.getSelection().removeAllRanges();
    closeForm();
    renderAll();
    toast('Đã lưu lỗi', 'ok', 1500);
  });
  listEl.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-del]');
    if (!b) return;
    const annId = Number(b.dataset.del);
    const { error: err } = await sb.from('annotations').delete().eq('id', annId);
    if (err) { toast('Không xoá được: ' + err.message, 'error'); return; }
    list = list.filter((a) => a.id !== annId);
    renderAll();
  });

  // ----- Chế độ chữa: dán từ Word / đánh dấu trên web
  const setMode = (m) => {
    document.querySelectorAll('#mode-tabs button').forEach((b) => b.classList.toggle('active', b.dataset.mode === m));
    document.getElementById('mode-paste').hidden = m !== 'paste';
    document.getElementById('mode-direct').hidden = m !== 'direct';
    curMode = m;
    document.getElementById('mode-mark').hidden = m !== 'mark';
    document.getElementById('mark-side').hidden = m !== 'mark';
  };
  let curMode = 'direct';
  document.querySelectorAll('#mode-tabs button').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));
  const isDocFb = !!(fbRows && fbRows[0] && fbRows[0].doc);
  setMode(isDocFb || (!fbRows && !list.length) ? 'direct' : fbRows ? 'paste' : 'mark');

  // ===== Chữa trực tiếp =====
  paintBrainstormView($app, s.brainstorm);
  bindRichBox('comment');
  bindRichBox('corrected-full');
  const ed = document.getElementById('ed');
  const edWrap = document.getElementById('ed-wrap');
  const edFloat = document.getElementById('ed-float');
  const edPop = document.getElementById('ed-pop');
  let edComments = {};
  let edSeq = 0;
  let directDirty = false;
  let savedRange = null;
  let lastTag = 'TA';
  const originalHTML = () => (s.content || '').split(/\n+/).map((x) => x.trim()).filter(Boolean).map((x) => `<p>${esc(x)}</p>`).join('');
  const loadDoc = () => {
    const d = isDocFb ? docToEditor(fbRows) : null;
    ed.innerHTML = d ? d.html : originalHTML();
    edComments = d ? d.comments : {};
    edSeq = Object.keys(edComments).length + 1;
  };
  loadDoc();
  const edStats = () => {
    const c = { TA: 0, CC: 0, LR: 0, GRA: 0, GOOD: 0, NOTE: 0 };
    Object.values(edComments).forEach((x) => { c[x.tag] = (c[x.tag] || 0) + 1; });
    document.getElementById('ed-stats').innerHTML = `Chú thích: ${['TA', 'CC', 'LR', 'GRA', 'GOOD'].map((k) => `<b style="color:${FB_TAGS[k].color}">${FB_TAGS[k].label} ${c[k]}</b>`).join(' · ')}${directDirty ? ' · <span style="color:var(--warn)">chưa lưu</span>' : ''}`;
  };
  edStats();
  const markDirty = () => { directDirty = true; edStats(); };
  try { document.execCommand('styleWithCSS', false, true); } catch { /* bỏ qua */ }
  const exec = (cmd, val) => { ed.focus(); document.execCommand(cmd, false, val); markDirty(); };
  document.querySelectorAll('#ed-toolbar button').forEach((b) => {
    b.addEventListener('mousedown', (e) => e.preventDefault()); // giữ vùng đang chọn
    b.addEventListener('click', async () => {
      const c = b.dataset.cmd;
      if (c === 'strike') exec('strikeThrough');
      else if (c === 'red') { exec('foreColor', '#dc2626'); if (!document.queryCommandState('bold')) exec('bold'); }
      else if (c === 'bold') exec('bold');
      else if (c === 'italic') exec('italic');
      else if (c === 'clear') exec('removeFormat');
      else if (c === 'comment') { captureRange(); openEdPop(null); }
      else if (c === 'reset') {
        const yes = await confirmBox('Lấy lại bài gốc?', '<p>Mọi phần sửa và chú thích trong khung sẽ bị xoá.</p>', 'Lấy lại bài gốc', 'danger');
        if (!yes) return;
        ed.innerHTML = originalHTML(); edComments = {}; closeEdPop(); markDirty();
      }
    });
  });
  ed.addEventListener('input', markDirty);
  ed.addEventListener('paste', (e) => {
    e.preventDefault();
    const html = cleanPaste(e.clipboardData.getData('text/html'), e.clipboardData.getData('text/plain'));
    document.execCommand('insertHTML', false, html);
    markDirty();
  });
  const inEd = (node) => node && ed.contains(node.nodeType === 1 ? node : node.parentNode);
  const captureRange = () => {
    const sel = window.getSelection();
    if (sel.rangeCount && !sel.isCollapsed && inEd(sel.anchorNode) && inEd(sel.focusNode)) savedRange = sel.getRangeAt(0).cloneRange();
  };
  const placeBox = (box, rect) => {
    const wr = edWrap.getBoundingClientRect();
    const w = Math.min(460, wr.width - 16);
    box.style.width = box === edPop ? `${w}px` : '';
    const left = Math.max(8, Math.min(rect.left - wr.left, wr.width - (box === edPop ? w : 140) - 8));
    box.style.left = `${left}px`;
    box.style.top = `${rect.bottom - wr.top + 8}px`;
  };
  const showFloat = () => {
    const sel = window.getSelection();
    if (!sel.rangeCount || sel.isCollapsed || !inEd(sel.anchorNode) || !edPop.hidden) { edFloat.hidden = true; return; }
    captureRange();
    const rects = sel.getRangeAt(0).getClientRects();
    const r = rects[rects.length - 1];
    if (!r) return;
    edFloat.hidden = false;
    placeBox(edFloat, r);
  };
  ed.addEventListener('mouseup', () => setTimeout(showFloat, 0));
  ed.addEventListener('keyup', (e) => { if (e.shiftKey || e.key === 'Shift') showFloat(); else edFloat.hidden = true; });
  edFloat.addEventListener('mousedown', (e) => e.preventDefault());
  edFloat.addEventListener('click', () => { edFloat.hidden = true; openEdPop(null); });
  ed.addEventListener('click', (e) => {
    const sp = e.target.closest('.err[data-c]');
    if (sp && window.getSelection().isCollapsed) openEdPop(sp);
  });
  const closeEdPop = () => { edPop.hidden = true; edPop.innerHTML = ''; ed.querySelectorAll('.err.on').forEach((x) => x.classList.remove('on')); };
  document.addEventListener('mousedown', (e) => { if (!edPop.hidden && !edPop.contains(e.target) && !e.target.closest('#ed .err')) closeEdPop(); });
  function openEdPop(span) {
    let id = span ? span.dataset.c : null;
    if (!span) {
      if (!savedRange || savedRange.collapsed) { toast('Hãy bôi đen chỗ sai trước, rồi bấm 💬 Chú thích.', 'warn'); return; }
      const inside = savedRange.commonAncestorContainer.nodeType === 1 ? savedRange.commonAncestorContainer.closest('.err[data-c]') : savedRange.commonAncestorContainer.parentElement.closest('.err[data-c]');
      if (inside && ed.contains(inside)) { span = inside; id = inside.dataset.c; }
    }
    const c = id ? edComments[id] : { tag: lastTag, html: '' };
    let tag = c.tag;
    edPop.innerHTML = `
      <div class="ed-pop-head">${span ? 'Sửa chú thích' : 'Thêm chú thích'}<button type="button" class="fb-pop-x" data-x>×</button></div>
      <div class="ed-tags">${['TA', 'CC', 'LR', 'GRA', 'GOOD', 'NOTE'].map((k) => `<button type="button" data-tag="${k}" style="--c:${FB_TAGS[k].color}" class="${k === tag ? 'on' : ''}">${FB_TAGS[k].label}</button>`).join('')}</div>
      <div class="ed-cbox" contenteditable="true" spellcheck="false" data-ph="Dán hoặc gõ nhận xét (giữ màu, đậm, nghiêng). Bắt đầu bằng [TA] thì web tự chọn TA.">${c.html}</div>
      <div class="row" style="margin-top:8px"><button type="button" class="btn small" data-save>Lưu chú thích</button>
        ${span ? '<button type="button" class="btn ghost small" data-del style="color:var(--danger);border-color:var(--danger)">Xoá chú thích</button>' : ''}
        <span class="spacer"></span><button type="button" class="btn ghost small" data-x>Huỷ</button></div>`;
    edPop.hidden = false;
    const anchorRect = span ? span.getBoundingClientRect() : (() => { const rs = savedRange.getClientRects(); return rs[rs.length - 1] || savedRange.getBoundingClientRect(); })();
    placeBox(edPop, anchorRect);
    if (span) ed.querySelectorAll(`.err[data-c="${id}"]`).forEach((x) => x.classList.add('on'));
    const cbox = edPop.querySelector('.ed-cbox');
    const setTag = (k) => { tag = k; edPop.querySelectorAll('[data-tag]').forEach((b) => b.classList.toggle('on', b.dataset.tag === k)); };
    edPop.querySelectorAll('[data-tag]').forEach((b) => b.addEventListener('click', () => setTag(b.dataset.tag)));
    cbox.addEventListener('paste', (e) => {
      e.preventDefault();
      let html = cleanPaste(e.clipboardData.getData('text/html'), e.clipboardData.getData('text/plain')).replace(/^<p>([\s\S]*)<\/p>$/, '$1');
      if (!cbox.textContent.trim()) { const st = splitTag(html); if (st.tag) { setTag(st.tag); html = st.html; } }
      document.execCommand('insertHTML', false, html);
    });
    edPop.querySelectorAll('[data-x]').forEach((b) => b.addEventListener('click', closeEdPop));
    edPop.querySelector('[data-save]').addEventListener('click', () => {
      let html = cleanHTML(cbox);
      const st = splitTag(html);
      if (st.tag) { tag = st.tag; html = st.html; }
      if (!cbox.textContent.trim()) { toast('Hãy nhập nhận xét.', 'warn'); return; }
      if (!tag) tag = 'NOTE';
      lastTag = tag;
      if (span) {
        edComments[id] = { tag, html };
        ed.querySelectorAll(`.err[data-c="${id}"]`).forEach((x) => { x.className = `err err-${tag}`; });
      } else {
        id = `c${edSeq++}`;
        edComments[id] = { tag, html };
        const wrap = document.createElement('span');
        wrap.className = `err err-${tag}`;
        wrap.dataset.c = id;
        wrap.appendChild(savedRange.extractContents());
        savedRange.insertNode(wrap);
        window.getSelection().removeAllRanges();
      }
      savedRange = null;
      closeEdPop(); markDirty();
    });
    const del = edPop.querySelector('[data-del]');
    if (del) del.addEventListener('click', () => {
      ed.querySelectorAll(`.err[data-c="${id}"]`).forEach((x) => x.replaceWith(...x.childNodes));
      delete edComments[id];
      closeEdPop(); markDirty();
    });
    setTimeout(() => cbox.focus(), 0);
  }
  const fbPreview = document.getElementById('fb-preview');
  const pasteZone = document.getElementById('paste-zone');
  const renderFb = () => {
    fbPreview.innerHTML = fbRows ? feedbackHTML(fbRows) : '<div class="empty small">Chưa dán bài chữa.</div>';
    const st = document.getElementById('fb-stats');
    if (!fbRows) { st.textContent = ''; return; }
    const c = { TA: 0, CC: 0, LR: 0, GRA: 0, GOOD: 0 };
    let errs = 0; let linked = 0;
    fbRows.forEach((r) => { (r.comments || []).forEach((x) => { if (c[x.tag] !== undefined) c[x.tag]++; }); (r.units || []).forEach((u) => { errs++; if (u.c !== null && u.c !== undefined && u.c >= 0) linked++; }); });
    st.innerHTML = `✅ ${fbRows.filter((r) => r.section === undefined).length} đoạn · ghi chú: <b style="color:${FB_TAGS.TA.color}">TA ${c.TA}</b> · <b style="color:${FB_TAGS.CC.color}">CC ${c.CC}</b> · <b style="color:${FB_TAGS.LR.color}">LR ${c.LR}</b> · <b style="color:${FB_TAGS.GRA.color}">GRA ${c.GRA}</b> · <b style="color:${FB_TAGS.GOOD.color}">Tốt ${c.GOOD}</b> · ${linked}/${errs} chỗ sửa đã nối với ghi chú`;
  };
  wireFeedback(fbPreview);
  renderFb();
  pasteZone.addEventListener('paste', (e) => {
    e.preventDefault();
    const html = e.clipboardData.getData('text/html');
    const plain = e.clipboardData.getData('text/plain');
    const rows = parsePastedFeedback(html, plain);
    if (!rows.length) { toast('Không đọc được nội dung dán.', 'error'); return; }
    if (!html.includes('<table') && !/<td/i.test(html)) toast('Không thấy bảng 2 cột, nên toàn bộ nội dung được coi là bài chữa (không có ghi chú).', 'warn', 6000);
    fbRows = rows;
    fbDirty = true;
    pasteZone.innerHTML = '';
    renderFb();
    toast('Đã dán bài chữa. Bấm "Lưu tạm" hoặc "Hoàn thành & trả bài" để lưu.', 'ok', 4000);
  });
  pasteZone.addEventListener('input', () => { pasteZone.innerHTML = ''; });
  document.getElementById('fb-clear').addEventListener('click', async () => {
    if (!fbRows) return;
    const yes = await confirmBox('Xoá bản dán?', '<p>Bài chữa đã dán sẽ bị xoá (sau khi bấm Lưu).</p>', 'Xoá', 'danger');
    if (!yes) return;
    fbRows = null; fbDirty = true; renderFb();
  });
  const saveFeedback = async () => {
    if (curMode === 'direct' && directDirty) {
      fbRows = buildDocRows(ed, edComments);
      if (!fbRows[0].essay) fbRows = null;
      fbDirty = true;
    }
    if (!fbDirty) return true;
    if (fbRows) {
      if (list.length && !confirm('Các lỗi đã đánh dấu trên web của bài này sẽ được thay bằng các lỗi trong bản dán (để thống kê). Tiếp tục?')) return false;
      const { error: e1 } = await sb.from('submission_feedback').upsert({ submission_id: id, rows: fbRows, updated_at: new Date().toISOString() });
      if (e1) { toast(dbHint(e1), 'error', 9000); return false; }
      await sb.from('annotations').delete().eq('submission_id', id);
      const derived = deriveAnnotations(fbRows, id);
      if (derived.length) {
        const { data: ins, error: e2 } = await sb.from('annotations').insert(derived).select('*');
        if (e2) { toast('Lưu thống kê lỗi lỗi: ' + e2.message, 'error', 8000); return false; }
        list = ins || [];
      } else list = [];
      renderAll();
    } else {
      const { error: e3 } = await sb.from('submission_feedback').delete().eq('submission_id', id);
      if (e3) { toast(dbHint(e3), 'error', 9000); return false; }
    }
    fbDirty = false;
    directDirty = false;
    edStats();
    return true;
  };

  // Điểm
  const bandEls = ['TA', 'CC', 'LR', 'GRA'].map((c) => document.getElementById('band-' + c));
  const overallEl = document.getElementById('band-overall');
  bandEls.forEach((el) => el.addEventListener('change', () => {
    const v = bandEls.map((x) => (x.value === '' ? NaN : Number(x.value)));
    const o = overallBand(...v);
    if (o !== null) overallEl.value = String(o);
  }));
  const saveGrade = async (finish) => {
    const vals = bandEls.map((x) => (x.value === '' ? null : Number(x.value)));
    if (finish && (vals.some((v) => v === null) || overallEl.value === '')) {
      toast('Hãy chấm đủ 4 tiêu chí trước khi trả bài.', 'warn'); return;
    }
    const upd = {
      band_ta: vals[0], band_cc: vals[1], band_lr: vals[2], band_gra: vals[3],
      band_overall: overallEl.value === '' ? null : Number(overallEl.value),
      teacher_comment: richValue('comment'),
      corrected_html: richValue('corrected-full') || null,
    };
    if (finish) { upd.status = 'graded'; upd.graded_at = new Date().toISOString(); }
    if (!(await saveFeedback())) return;
    let { error: err } = await sb.from('submissions').update(upd).eq('id', id);
    if (err && /corrected_html/.test(err.message)) {
      delete upd.corrected_html; // CSDL chưa có cột → lưu phần còn lại
      ({ error: err } = await sb.from('submissions').update(upd).eq('id', id));
      if (!err) toast('Chưa lưu được bản sửa hoàn chỉnh: CSDL thiếu cột corrected_html.', 'warn', 8000);
    }
    if (err) { toast('Không lưu được: ' + err.message, 'error'); return; }
    toast(finish ? '✅ Đã trả bài cho học sinh' : 'Đã lưu tạm', 'ok');
    if (finish) location.hash = '#/t/queue';
  };
  document.getElementById('save-draft').addEventListener('click', () => saveGrade(false));
  document.getElementById('finish').addEventListener('click', () => saveGrade(true));
  document.getElementById('del-sub').addEventListener('click', async () => {
    const yes = await confirmBox('Xoá bài làm?', '<p>Bài làm và toàn bộ lỗi đã đánh dấu sẽ bị xoá vĩnh viễn, không khôi phục được.</p>', 'Xoá vĩnh viễn', 'danger');
    if (!yes) return;
    const { error: err } = await sb.from('submissions').delete().eq('id', id);
    if (err) { toast('Không xoá được: ' + err.message, 'error'); return; }
    toast('Đã xoá bài', 'ok');
    location.hash = '#/t/queue';
  });
}

// =====================================================================
//  GIÁO VIÊN: QUẢN LÝ ĐỀ
// =====================================================================
// =====================================================================
//  BÀI MẪU CỦA GIÁO VIÊN: viết, lưu nháp, publish cho học sinh
// =====================================================================
const SAMPLE_VIS = { after_submit: 'Sau khi học sinh nộp bài đề này', always: 'Ngay cả trước khi làm bài' };
function sampleStatusHTML(x) {
  return x.published
    ? `<span class="badge graded">Đã publish</span> <span class="small muted">${x.visibility === 'always' ? 'hiện ngay' : 'sau khi nộp bài'}</span>`
    : '<span class="badge">Nháp</span>';
}
async function viewSamples(ctx) {
  const pf = Number(ctx.query.get('prompt')) || null;
  const [list, prompts] = await Promise.all([
    fetchAll(() => sb.from('teacher_samples').select('id, prompt_id, title, word_count, published, visibility, updated_at').order('updated_at', { ascending: false })),
    fetchAll(() => sb.from('prompts').select('id, task_type, category, title').order('created_at', { ascending: false })),
  ]);
  if (!ctx.alive()) return;
  const pOf = Object.fromEntries(prompts.map((x) => [x.id, x]));
  const rows = list.filter((x) => !pf || x.prompt_id === pf);
  $app.innerHTML = `
    <div class="page-head"><div><h1>Bài mẫu</h1>
      <p class="muted">Bài bạn tự viết cho từng đề. Nháp chỉ bạn thấy; bấm publish thì học sinh của các lớp đang mở đề đó mới xem được.</p></div>
      <button class="btn" id="new-sample">✍️ Viết bài mẫu mới</button></div>
    ${pf ? `<div class="info-box" style="margin-bottom:12px">Đang lọc theo đề: <strong>${esc(pOf[pf]?.title || '')}</strong> · <a href="#/t/samples">Xem tất cả</a></div>` : ''}
    <div class="card">${rows.length ? `
      <table class="list"><thead><tr><th>Đề</th><th>Tiêu đề bài mẫu</th><th>Số từ</th><th>Trạng thái</th><th>Cập nhật</th><th></th></tr></thead>
      <tbody>${rows.map((x) => { const pr = pOf[x.prompt_id] || {}; return `<tr>
        <td><span class="badge ${pr.task_type}">${pr.task_type === 'task1' ? 'Task 1' : 'Task 2'}</span> ${esc(pr.title || '')}</td>
        <td><strong>${esc(x.title || '(chưa đặt tiêu đề)')}</strong></td>
        <td>${x.word_count}</td><td>${sampleStatusHTML(x)}</td><td class="small">${fmtDate(x.updated_at)}</td>
        <td style="white-space:nowrap"><a class="btn ghost small" href="#/sample/${x.id}">Xem</a> <a class="btn ghost small" href="#/t/sample/${x.id}">Sửa</a></td></tr>`; }).join('')}</tbody></table>`
    : `<div class="empty">Chưa có bài mẫu nào${pf ? ' cho đề này' : ''}. Bấm <strong>✍️ Viết bài mẫu mới</strong> để bắt đầu.</div>`}</div>`;
  document.getElementById('new-sample').addEventListener('click', async () => {
    if (pf) { location.hash = `#/t/sample/new?prompt=${pf}`; return; }
    const v = await modal({
      title: 'Viết bài mẫu cho đề nào?',
      body: `<input type="search" id="sp-q" class="filter-search" placeholder="🔎 Tìm đề…" style="width:100%;margin-bottom:8px">
        <div class="sp-list">${prompts.map((x) => `<button type="button" class="sp-item" data-pid="${x.id}" data-q="${esc(`${x.title} ${x.category}`.toLowerCase())}"><span class="badge ${x.task_type}">${x.task_type === 'task1' ? 'Task 1' : 'Task 2'}</span> ${esc(x.title)} <span class="small muted">${esc(x.category || '')}</span></button>`).join('')}</div>`,
      actions: [{ label: 'Huỷ', value: null }],
      onMount: (root, close) => {
        root.querySelector('#sp-q').addEventListener('input', (e) => {
          const q = e.target.value.trim().toLowerCase();
          root.querySelectorAll('.sp-item').forEach((b) => { b.hidden = q && !b.dataset.q.includes(q); });
        });
        root.querySelectorAll('.sp-item').forEach((b) => b.addEventListener('click', () => close(Number(b.dataset.pid))));
      },
    });
    if (v) location.hash = `#/t/sample/new?prompt=${v}`;
  });
}

async function viewSampleEdit(ctx) {
  const isNew = ctx.params[0] === 'new';
  let x = { title: '', content_html: '', published: false, visibility: 'after_submit' };
  if (!isNew) {
    const { data, error } = await sb.from('teacher_samples').select('*').eq('id', Number(ctx.params[0])).maybeSingle();
    if (!ctx.alive()) return;
    if (error) throw error;
    if (!data) { renderError('Không tìm thấy bài mẫu.'); return; }
    x = data;
  }
  const pid = isNew ? Number(ctx.query.get('prompt')) : x.prompt_id;
  const { data: p } = pid ? await sb.from('prompts').select('*').eq('id', pid).maybeSingle() : { data: null };
  if (!ctx.alive()) return;
  if (!p) { renderError('Chưa chọn đề. Vào trang <a href="#/t/samples">Bài mẫu</a> và bấm "Viết bài mẫu mới".'); return; }
  $app.innerHTML = `
    <div class="page-head"><div>
      <div class="row" style="gap:6px;margin-bottom:6px"><span class="badge ${p.task_type}">${p.task_type === 'task1' ? 'Task 1' : 'Task 2'}</span>${p.category ? `<span class="badge">${esc(p.category)}</span>` : ''}<span id="sp-status">${isNew ? '<span class="badge">Bài mới</span>' : sampleStatusHTML(x)}</span></div>
      <h1>✍️ Bài mẫu: ${esc(p.title)}</h1></div>
      <a class="btn ghost" href="#/t/samples?prompt=${p.id}">← Các bài mẫu của đề này</a></div>
    <div class="write-layout">
      <aside class="prompt-pane"><div class="card">
        <h3 style="margin-top:0">📄 Đề bài</h3>
        <div class="prompt-text">${esc(p.prompt || '')}</div>
        ${promptVisualHTML(p)}
      </div></aside>
      <div>
        <div class="card">
          <div class="row" style="gap:10px;align-items:flex-end;flex-wrap:wrap">
            <div class="field" style="flex:1;min-width:220px;margin:0"><label>Tiêu đề bài mẫu</label>
              <input type="text" id="sp-title" value="${esc(x.title)}" placeholder="vd: Band 8.0 sample · cách viết 2"></div>
            <span class="wordcount" id="sp-wc">0 từ</span>
            <span class="small muted" title="Đồng hồ bấm giờ, chỉ để bạn tự canh thời gian">⏱ <span id="sp-clock">00:00</span></span>
          </div>
          <div style="margin-top:10px">${richBoxHTML('sp-ed', x.content_html, 'Viết bài mẫu ở đây (hoặc dán từ Word). Có thể in đậm, tô màu các cấu trúc hay để học sinh chú ý…', { tall: true })}</div>
          <div class="sp-publish">
            <label class="guided-toggle"><span>📢 Publish cho học sinh</span>
              <span class="switch"><input type="checkbox" id="sp-pub" ${x.published ? 'checked' : ''}><span class="slider"></span></span></label>
            <label class="small" id="sp-vis-wrap" ${x.published ? '' : 'hidden'}>Học sinh xem được:
              <select id="sp-vis" class="filter-select">${Object.entries(SAMPLE_VIS).map(([k, v]) => `<option value="${k}" ${x.visibility === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
          </div>
          <div class="row" style="margin-top:12px;gap:8px">
            <button class="btn orange" id="sp-save">💾 Lưu</button>
            ${isNew ? '' : `<a class="btn ghost" href="#/sample/${x.id}">👁 Xem như học sinh</a><span class="spacer"></span><button class="btn danger" id="sp-del">Xoá bài mẫu</button>`}
          </div>
          <div class="hint">Học sinh chỉ thấy bài mẫu khi đã publish, và chỉ ở những lớp đang mở đề này. Mẹo: Ctrl + S để lưu nhanh.</div>
        </div>
      </div>
    </div>`;
  const ed = document.getElementById('sp-ed');
  const wc = document.getElementById('sp-wc');
  let dirty = false;
  const updWc = () => { wc.textContent = countWords(ed.innerText) + ' từ'; };
  updWc();
  bindRichBox('sp-ed', () => { dirty = true; updWc(); });
  document.getElementById('sp-title').addEventListener('input', () => { dirty = true; });
  const pub = document.getElementById('sp-pub');
  pub.addEventListener('change', () => { document.getElementById('sp-vis-wrap').hidden = !pub.checked; dirty = true; });
  document.getElementById('sp-vis').addEventListener('change', () => { dirty = true; });
  const t0 = Date.now();
  const clock = setInterval(() => { const sec = Math.floor((Date.now() - t0) / 1000); document.getElementById('sp-clock').textContent = `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`; }, 1000);
  const onUnload = (e) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } };
  window.addEventListener('beforeunload', onUnload);
  const save = async () => {
    const html = richValue('sp-ed');
    if (!html) { toast('Bài mẫu đang trống.', 'warn'); return; }
    const row = {
      prompt_id: p.id, title: document.getElementById('sp-title').value.trim(), content_html: html,
      word_count: countWords(ed.innerText), published: pub.checked, visibility: document.getElementById('sp-vis').value,
      updated_at: new Date().toISOString(),
    };
    if (pub.checked && !x.published) row.published_at = new Date().toISOString();
    const res = x.id
      ? await sb.from('teacher_samples').update(row).eq('id', x.id).select('*').single()
      : await sb.from('teacher_samples').insert(row).select('*').single();
    if (res.error) { toast(dbHint(res.error), 'error', 8000); return; }
    const first = !x.id;
    x = res.data || { ...x, ...row }; dirty = false;
    document.getElementById('sp-status').innerHTML = sampleStatusHTML(x);
    toast(x.published ? '✅ Đã lưu và publish cho học sinh' : '💾 Đã lưu nháp (học sinh chưa thấy)', 'ok');
    if (first) { window.removeEventListener('beforeunload', onUnload); location.hash = `#/t/sample/${x.id}`; }
  };
  document.getElementById('sp-save').addEventListener('click', save);
  const onKey = (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save(); } };
  document.addEventListener('keydown', onKey);
  onCleanup(() => { clearInterval(clock); window.removeEventListener('beforeunload', onUnload); document.removeEventListener('keydown', onKey); });
  document.getElementById('sp-del')?.addEventListener('click', async () => {
    if (!(await confirmBox('Xoá bài mẫu?', '<p>Bài mẫu sẽ bị xoá vĩnh viễn, học sinh cũng không xem được nữa.</p>', 'Xoá vĩnh viễn', 'danger'))) return;
    const { error: err } = await sb.from('teacher_samples').delete().eq('id', x.id);
    if (err) { toast(dbHint(err), 'error'); return; }
    dirty = false; toast('Đã xoá bài mẫu', 'ok'); location.hash = `#/t/samples?prompt=${p.id}`;
  });
}

async function viewSample(ctx) {
  const id = Number(ctx.params[0]);
  const { data: x, error } = await sb.from('teacher_samples').select('*').eq('id', id).maybeSingle();
  if (!ctx.alive()) return;
  if (error) throw error;
  if (!x) { renderError('Bài mẫu này chưa được mở cho bạn.'); return; }
  const [{ data: p }, others] = await Promise.all([
    sb.from('prompts').select('*').eq('id', x.prompt_id).maybeSingle(),
    fetchAll(() => sb.from('teacher_samples').select('id, title, word_count, published').eq('prompt_id', x.prompt_id).order('created_at')).catch(() => []),
  ]);
  if (!ctx.alive()) return;
  const isT = state.profile.role === 'teacher';
  const sibs = others.filter((o) => isT || o.published);
  $app.innerHTML = `
    <div class="page-head"><div>
      <div class="row" style="gap:6px;margin-bottom:6px"><span class="badge ${p?.task_type}">${p?.task_type === 'task1' ? 'Task 1' : 'Task 2'}</span>${p?.category ? `<span class="badge">${esc(p.category)}</span>` : ''}${isT ? sampleStatusHTML(x) : ''}</div>
      <h1>📘 Bài mẫu: ${esc(p?.title || '')}</h1></div>
      <div class="row">${isT ? `<a class="btn ghost" href="#/t/sample/${x.id}">✏️ Sửa</a>` : `<a class="btn ghost" href="#/home">← Về trang chính</a>`}</div></div>
    <div class="write-layout">
      <aside class="prompt-pane"><div class="card">
        <h3 style="margin-top:0">📄 Đề bài</h3>
        <div class="prompt-text">${esc(p?.prompt || '')}</div>
        ${p ? promptVisualHTML(p) : ''}
      </div></aside>
      <div class="result-main">
        ${sibs.length > 1 ? `<div class="tabs" style="margin:0">${sibs.map((o) => `<a class="sample-tab ${o.id === x.id ? 'active' : ''}" href="#/sample/${o.id}">${esc(o.title || 'Bài mẫu')}</a>`).join('')}</div>` : ''}
        <div class="card">
          <div class="row between"><h2 style="margin:0">${esc(x.title || 'Bài mẫu')}</h2><span class="small muted">${x.word_count} từ</span></div>
          <div class="corrected-full" style="margin-top:10px">${richTextHTML(x.content_html)}</div>
        </div>
        ${isT ? '' : '<div class="info-box">Đọc bài mẫu để học cách triển khai ý và dùng cấu trúc, đừng học thuộc. Hãy thử tự viết lại bằng từ của bạn.</div>'}
      </div>
    </div>`;
}

async function viewPrompts(ctx) {
  const [{ data, error }, classes, openRows, sampleRows] = await Promise.all([
    sb.from('prompts').select('id, task_type, category, title, is_active, time_limit_min, min_words, created_at').order('created_at', { ascending: false }),
    fetchAll(() => sb.from('classes').select('id, code').order('code')).catch(() => []),
    fetchAll(() => sb.from('class_prompts').select('class_id, prompt_id')).catch(() => []),
    fetchAll(() => sb.from('teacher_samples').select('prompt_id, published')).catch(() => []),
  ]);
  const nSamples = (pid) => sampleRows.filter((r) => r.prompt_id === pid).length;
  if (!ctx.alive()) return;
  if (error) throw error;
  const codeOf = Object.fromEntries(classes.map((c) => [c.id, c.code]));
  const openFor = (pid) => openRows.filter((r) => r.prompt_id === pid).map((r) => codeOf[r.class_id]).filter(Boolean).sort();
  $app.innerHTML = `
    <div class="page-head"><div><h1>Đề bài</h1><p class="muted">${data.length} đề. Mở đề cho từng lớp ở trang <a href="#/t/students?tab=prompts">Lớp học → Đề bài</a>, hoặc ngay trong trang sửa đề.</p></div>
      <a class="btn" href="#/t/prompt/new">+ Thêm đề mới</a></div>
    <div class="row filter-bar" style="margin-bottom:10px">
      <input type="search" id="pl-search" class="filter-search" placeholder="🔎 Tìm đề…">
      <select id="pl-type" class="filter-select"><option value="">Task 1 + 2</option><option value="task1">Task 1</option><option value="task2">Task 2</option></select>
      <select id="pl-cat" class="filter-select"><option value="">Mọi dạng bài</option>${[...new Set(data.map((p) => p.category).filter(Boolean))].sort().map((c) => `<option>${esc(c)}</option>`).join('')}</select>
    </div>
    <div class="card">${data.length ? `
      <table class="list"><thead><tr><th>Đề</th><th>Loại</th><th>Thời gian</th><th>Đang mở cho lớp</th><th></th></tr></thead>
      <tbody>${data.map((p) => `<tr data-q="${esc(`${p.title} ${p.category}`.toLowerCase())}" data-type="${p.task_type}" data-cat="${esc(p.category || '')}">
        <td><strong>${esc(p.title)}</strong>${p.is_active ? '' : ' <span class="badge">Đã ẩn</span>'}</td>
        <td><span class="badge ${p.task_type}">${p.task_type === 'task1' ? 'Task 1' : 'Task 2'}</span> ${esc(p.category)}</td>
        <td class="small">${p.time_limit_min} phút · ${p.min_words} từ</td>
        <td>${openFor(p.id).map((c) => `<span class="badge graded">${esc(c)}</span>`).join(' ') || '<span class="small muted">chưa mở</span>'}</td>
        <td style="white-space:nowrap"><button class="btn ghost small" data-preview="${p.id}">Xem trước</button> <a class="btn ghost small" href="#/t/prompt/${p.id}">Sửa</a>
          ${nSamples(p.id) ? `<a class="btn ghost small" href="#/t/samples?prompt=${p.id}">📘 Mẫu (${nSamples(p.id)})</a>` : ''} <a class="btn ghost small" href="#/t/sample/new?prompt=${p.id}" title="Viết bài mẫu cho đề này">✍️ Viết mẫu</a></td></tr>`).join('')}</tbody></table>`
    : '<div class="empty">Chưa có đề nào.</div>'}</div>`;
  $app.querySelectorAll('[data-preview]').forEach((b) => b.addEventListener('click', () => previewPrompt(Number(b.dataset.preview))));
  const filter = () => {
    const q = document.getElementById('pl-search').value.trim().toLowerCase();
    const ty = document.getElementById('pl-type').value;
    const cat = document.getElementById('pl-cat').value;
    $app.querySelectorAll('tr[data-q]').forEach((r) => {
      r.hidden = (q && !r.dataset.q.includes(q)) || (ty && r.dataset.type !== ty) || (cat && r.dataset.cat !== cat);
    });
  };
  document.getElementById('pl-search').addEventListener('input', filter);
  ['pl-type', 'pl-cat'].forEach((id) => document.getElementById(id).addEventListener('change', filter));
}

async function viewPromptEdit(ctx) {
  const isNew = ctx.params[0] === 'new';
  let p = {
    task_type: 'task2', category: '', title: '', prompt: '', image_url: '', time_limit_min: 40, min_words: 250,
    hint_questions: '', hint_outline: '', hint_vocab: '', is_active: true, reading_links: [],
  };
  let model = '';
  const [classes, openRows] = await Promise.all([
    fetchAll(() => sb.from('classes').select('id, code, level').order('code')).catch(() => []),
    isNew ? Promise.resolve([]) : fetchAll(() => sb.from('class_prompts').select('class_id, prompt_id').eq('prompt_id', Number(ctx.params[0]))).catch(() => []),
  ]);
  if (!ctx.alive()) return;
  const openSet = new Set(openRows.map((r) => r.class_id));
  if (!isNew) {
    const id = Number(ctx.params[0]);
    const [{ data, error }, { data: a }] = await Promise.all([
      sb.from('prompts').select('*').eq('id', id).maybeSingle(),
      sb.from('prompt_answers').select('model_answer').eq('prompt_id', id).maybeSingle(),
    ]);
    if (!ctx.alive()) return;
    if (error) throw error;
    if (!data) { renderError('Không tìm thấy đề.'); return; }
    p = data;
    model = a?.model_answer || '';
  }
  const cats = {
    task1: ['Line graph', 'Bar chart', 'Pie chart', 'Table', 'Mixed charts', 'Map', 'Process'],
    task2: ['Opinion', 'Discussion', 'Advantages & Disadvantages', 'Problem & Solution', 'Two-part question'],
  };
  $app.innerHTML = `
    <div class="page-head"><div><h1>${isNew ? 'Thêm đề mới' : 'Sửa đề'}</h1></div>
      <a class="btn ghost" href="#/t/prompts">← Danh sách đề</a></div>
    <form class="card stack" id="pform">
      <div class="grid cols-3">
        <div class="field"><label>Loại</label><select name="task_type">
          <option value="task1" ${p.task_type === 'task1' ? 'selected' : ''}>Task 1</option>
          <option value="task2" ${p.task_type === 'task2' ? 'selected' : ''}>Task 2</option></select></div>
        <div class="field"><label>Dạng bài</label><input type="text" name="category" list="cats" value="${esc(p.category)}">
          <datalist id="cats"></datalist></div>
        <div class="field"><label>Trạng thái</label><select name="is_active">
          <option value="1" ${p.is_active ? 'selected' : ''}>Đang dùng</option><option value="0" ${!p.is_active ? 'selected' : ''}>Ẩn khỏi mọi lớp</option></select></div>
      </div>
      <div class="field"><label>Tiêu đề ngắn</label><input type="text" name="title" required value="${esc(p.title)}" placeholder="vd: Working from home"></div>
      <div class="field"><label>Đề bài (đầy đủ)</label><textarea name="prompt" rows="6" required>${esc(p.prompt)}</textarea></div>
      <div class="grid cols-2">
        <div class="field"><label>Thời gian (phút)</label><input type="number" name="time_limit_min" min="1" value="${p.time_limit_min}"></div>
        <div class="field"><label>Số từ tối thiểu</label><input type="number" name="min_words" min="0" value="${p.min_words}"></div>
      </div>
      <div class="field"><label>Ảnh đề (Task 1)</label>
        <div class="row"><input type="text" name="image_url" value="${esc(p.image_url || '')}" placeholder="Link ảnh, hoặc tải ảnh lên →" style="flex:1">
        <input type="file" id="img-file" accept="image/*" hidden><button type="button" class="btn ghost" id="img-btn">Tải ảnh lên</button></div>
        <img id="img-prev" class="prompt-img" style="max-height:260px" ${p.image_url ? `src="${esc(p.image_url)}"` : 'hidden'}></div>

      <details class="field" ${hasChart(p) ? 'open' : ''}>
        <summary><strong>📈 Biểu đồ bấm được (Line graph / Pie chart)</strong> <span class="small muted">: học sinh bấm vào biểu đồ để xem mẫu câu</span></summary>
        <p class="small muted" style="margin:8px 0"><b>Biểu đồ đường:</b> mỗi dòng một đường <code>Tên | màu | năm: giá trị, năm: giá trị, …</code> (màu có thể bỏ trống).<br>
        <b>Bảng:</b> <code>Loại: table</code>, <code>Đơn vị: hours</code>, <code>Cột: Women, Men</code>; mỗi bảng bắt đầu bằng <code># Tên bảng</code>, rồi mỗi dòng <code>Greece | 39.9, 42.5</code>.<br>
        <b>Biểu đồ cột:</b> như bảng nhưng <code>Loại: bar</code>, thêm <code>Chiều: ngang</code> (hoặc <code>dọc</code>) và <code>Màu: Female #f5a000, Male #8fdab8</code>; mỗi dòng một nhóm <code>Marketing | 120, 80</code>.<br>
        <b>Biểu đồ tròn:</b> thêm dòng <code>Loại: pie</code> và <code>Nhóm: 10–17 #1f3b6e, 18–34 #fbd23c, …</code>, rồi mỗi dòng một biểu đồ <code>Facebook | 14, 29, 30, 19, 8</code> (theo đúng thứ tự nhóm).<br>
        Để trống cả ô nếu không dùng. Có biểu đồ thì học sinh thấy biểu đồ này thay cho ảnh.</p>
        <textarea name="chart_text" id="chart-text" rows="6" style="font-family:monospace;font-size:.85rem" placeholder="Tiêu đề: Proportion of Population aged 65 years and over
Đơn vị: %
USA | #222222 | 1940: 9, 1960: 10, 1980: 15, 2000: 14
Sweden | #2fae3a | 1940: 7, 1960: 9, 1980: 14, 1993: 13">${esc(formatChartText(p.chart))}</textarea>
        <div id="chart-err" class="small" style="color:var(--danger);margin-top:4px"></div>
        <div id="chart-prev" class="chart-box" style="margin-top:8px"></div>
      </details>

      <h3 style="margin-top:20px">Mở cho lớp</h3>
      ${classes.length ? `<div class="class-checks">${classes.map((c) => `<label class="class-check"><input type="checkbox" name="open_class" value="${c.id}" ${openSet.has(c.id) ? 'checked' : ''}> <strong>${esc(c.code)}</strong> <span class="muted">${esc(c.level)}</span></label>`).join('')}</div>`
        : '<p class="small muted">Chưa có lớp nào. Tạo lớp ở trang <a href="#/t/students">Lớp học</a>.</p>'}

      <h3 style="margin-top:20px">📖 Bài đọc liên quan</h3>
      <p class="small muted" style="margin-top:-4px">Link sang bài đọc (vd: ở reading lab của bạn) để học sinh đọc, lấy ý và từ vựng trước khi viết.</p>
      <div id="reading-rows" class="stack"></div>
      <button type="button" class="btn ghost small" id="add-reading" style="margin-top:8px">+ Thêm bài đọc</button>
      <h3 style="margin-top:20px">Gợi ý cho học sinh (để trống nếu không dùng)</h3>
      <div class="field"><label>Gợi ý 1 – Câu hỏi gợi mở</label><textarea name="hint_questions" rows="3">${esc(p.hint_questions)}</textarea></div>
      <div class="field"><label>Gợi ý 2 – Dàn ý</label><textarea name="hint_outline" rows="4">${esc(p.hint_outline)}</textarea></div>
      <div class="field"><label>Gợi ý 3 – Từ vựng</label><textarea name="hint_vocab" rows="2">${esc(p.hint_vocab)}</textarea></div>
      <div class="field"><label>Bài mẫu (học sinh chỉ xem được sau khi nộp bài)</label><textarea name="model_answer" rows="10">${esc(model)}</textarea></div>
      <div class="row" style="margin-top:12px">
        <button class="btn" type="submit">Lưu đề</button>
        ${!isNew ? '<span class="spacer"></span><button type="button" class="btn ghost small" id="pdel" style="color:var(--danger);border-color:var(--danger)">Xoá đề</button>' : ''}
      </div>
    </form>`;

  const form = document.getElementById('pform');
  const setCats = () => {
    document.getElementById('cats').innerHTML = cats[form.task_type.value].map((c) => `<option value="${c}">`).join('');
  };
  setCats();
  const chartText = document.getElementById('chart-text');
  const renderChartPrev = () => {
    const err = document.getElementById('chart-err');
    const prevBox = document.getElementById('chart-prev');
    if (!chartText.value.trim()) { err.textContent = ''; prevBox.innerHTML = ''; return; }
    try { prevBox.innerHTML = chartSVG(parseChartText(chartText.value)); err.textContent = ''; } catch (e2) { err.textContent = '⚠️ ' + e2.message; }
  };
  chartText.addEventListener('input', renderChartPrev);
  renderChartPrev();
  const readingRows = document.getElementById('reading-rows');
  const addReadingRow = (r = { title: '', url: '' }) => {
    const div = document.createElement('div');
    div.className = 'reading-row';
    div.innerHTML = `<input type="text" class="r-title" placeholder="Tên bài đọc, vd: Remote work – pros & cons" value="${esc(r.title || '')}">
      <input type="text" class="r-url" placeholder="https://…" value="${esc(r.url || '')}">
      <button type="button" class="btn ghost small" title="Xoá">✕</button>`;
    div.querySelector('button').addEventListener('click', () => div.remove());
    readingRows.appendChild(div);
  };
  (Array.isArray(p.reading_links) ? p.reading_links : []).forEach(addReadingRow);
  document.getElementById('add-reading').addEventListener('click', () => addReadingRow());
  form.task_type.addEventListener('change', () => {
    setCats();
    if (form.task_type.value === 'task1') { form.time_limit_min.value = 20; form.min_words.value = 150; } else { form.time_limit_min.value = 40; form.min_words.value = 250; }
  });
  const prev = document.getElementById('img-prev');
  form.image_url.addEventListener('change', () => {
    if (form.image_url.value) { prev.src = form.image_url.value; prev.hidden = false; } else prev.hidden = true;
  });
  document.getElementById('img-btn').addEventListener('click', () => document.getElementById('img-file').click());
  document.getElementById('img-file').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    if (file.size > 15 * 1024 * 1024) { toast('Ảnh tối đa 15 MB.', 'error'); return; }
    toast('Đang nén và tải ảnh…');
    const up = await compressImage(file);
    const base = file.name.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9._-]/g, '_');
    const path = `${Date.now()}-${base}.${up.type === 'image/webp' ? 'webp' : (file.name.split('.').pop() || 'png')}`;
    const { error } = await sb.storage.from('prompt-images').upload(path, up, { contentType: up.type });
    if (error) { toast('Tải ảnh lỗi: ' + error.message, 'error', 6000); return; }
    const { data } = sb.storage.from('prompt-images').getPublicUrl(path);
    form.image_url.value = data.publicUrl;
    prev.src = data.publicUrl; prev.hidden = false;
    toast('Đã tải ảnh', 'ok');
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(form);
    let chart = null;
    if (String(f.get('chart_text') || '').trim()) {
      try { chart = parseChartText(f.get('chart_text')); } catch (e3) { toast('Dữ liệu biểu đồ chưa đúng: ' + e3.message, 'error', 8000); return; }
    }
    const row = {
      chart,
      task_type: f.get('task_type'), category: String(f.get('category')).trim(), title: String(f.get('title')).trim(),
      prompt: String(f.get('prompt')).trim(), image_url: String(f.get('image_url')).trim() || null,
      time_limit_min: Number(f.get('time_limit_min')) || 40, min_words: Number(f.get('min_words')) || 0,
      hint_questions: f.get('hint_questions'), hint_outline: f.get('hint_outline'), hint_vocab: f.get('hint_vocab'),
      is_active: f.get('is_active') === '1',
      reading_links: [...readingRows.querySelectorAll('.reading-row')].map((r) => ({
        title: r.querySelector('.r-title').value.trim(),
        url: r.querySelector('.r-url').value.trim(),
      })).filter((r) => r.url).map((r) => ({ ...r, url: /^https?:\/\//i.test(r.url) ? r.url : 'https://' + r.url })),
    };
    let pid = p.id;
    if (isNew) {
      const { data, error } = await sb.from('prompts').insert(row).select('id').single();
      if (error) { toast(dbHint(error), 'error', 9000); return; }
      pid = data.id;
    } else {
      const { error } = await sb.from('prompts').update(row).eq('id', pid);
      if (error) { toast(dbHint(error), 'error', 9000); return; }
    }
    const { error: e2 } = await sb.from('prompt_answers').upsert({ prompt_id: pid, model_answer: f.get('model_answer') });
    if (e2) { toast('Lưu bài mẫu lỗi: ' + e2.message, 'error'); return; }
    // Đồng bộ "Mở cho lớp"
    const want = new Set(f.getAll('open_class').map(Number));
    const toAdd = [...want].filter((c) => !openSet.has(c));
    const toDel = [...openSet].filter((c) => !want.has(c));
    for (const c of toAdd) {
      const { error: e3 } = await sb.from('class_prompts').insert({ class_id: c, prompt_id: pid });
      if (e3 && !/duplicate/i.test(e3.message)) { toast('Lỗi mở đề cho lớp: ' + e3.message, 'error', 7000); return; }
    }
    for (const c of toDel) await sb.from('class_prompts').delete().eq('class_id', c).eq('prompt_id', pid);
    toast('Đã lưu đề', 'ok');
    location.hash = '#/t/prompts';
  });
  const del = document.getElementById('pdel');
  if (del) del.addEventListener('click', async () => {
    const yes = await confirmBox('Xoá đề này?', '<p>⚠️ <strong>Mọi bài làm của học sinh cho đề này cũng sẽ bị xoá vĩnh viễn.</strong> Nếu chỉ muốn ngừng dùng đề, hãy chọn "Hiện cho học sinh: Không".</p>', 'Xoá vĩnh viễn', 'danger');
    if (!yes) return;
    const { error } = await sb.from('prompts').delete().eq('id', p.id);
    if (error) { toast('Lỗi: ' + error.message, 'error'); return; }
    toast('Đã xoá đề', 'ok');
    location.hash = '#/t/prompts';
  });
}

// =====================================================================
//  GIÁO VIÊN: HỌC SINH & THỐNG KÊ
// =====================================================================
// Gọi Edge Function quản lý tài khoản học sinh
async function callManage(body) {
  const { data, error } = await sb.functions.invoke('manage-students', { body });
  if (error) {
    let m = error.message || String(error);
    const status = error.context?.status;
    try { const j = await error.context.json(); if (j?.error) m = j.error; else if (j?.msg || j?.message) m = j.msg || j.message; } catch { /* không phải JSON */ }
    if (status === 404 || /failed to send a request/i.test(m)) {
      m = 'Chưa gọi được hàm "manage-students". Hãy kiểm tra bạn đã cài Edge Function đúng tên chưa (README – Bước 5).';
    } else if (status === 401 && /jwt/i.test(m)) {
      m = 'Edge Function đang bật "Verify JWT". Vào Edge Functions → manage-students → Details, TẮT "Verify JWT with legacy secret" rồi thử lại.';
    }
    throw new Error(m);
  }
  return data;
}

const noAccent = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D');
const PW_WORDS = ['pen', 'sun', 'book', 'tree', 'cat', 'sky', 'milk', 'rain', 'star', 'leaf', 'moon', 'fish', 'bird', 'cake', 'door', 'lamp', 'rose', 'ship', 'bear', 'frog'];
// Mật khẩu dễ đọc cho học sinh, vd: pen6462
function randomPassword() {
  const a = new Uint32Array(2);
  crypto.getRandomValues(a);
  return PW_WORDS[a[0] % PW_WORDS.length] + String(1000 + (a[1] % 9000));
}

// Gợi ý tên đăng nhập: tên (không dấu) + . + mã lớp, vd: "Nguyễn Văn An" + Oe09 → an.oe09
function suggestUsername(fullName, classCode, taken) {
  const given = noAccent(String(fullName).trim().split(/\s+/).pop() || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const sfx = noAccent(classCode || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const base = given || 'hs';
  for (let i = 1; ; i++) {
    const u = (i === 1 ? base : base + i) + (sfx ? '.' + sfx : '');
    if (!taken.has(u)) return u;
  }
}

// Đọc danh sách: mỗi dòng "Họ tên, tên đăng nhập, mật khẩu" (2 phần sau có thể bỏ trống)
function parseStudentLines(text, classCode, existing) {
  const used = new Set(existing || []);
  return text.split('\n').map((l) => l.trim()).filter(Boolean).map((line) => {
    const parts = line.split(/[,;\t]/).map((x) => x.trim());
    const full_name = parts[0] || '';
    const username = (parts[1] || '').toLowerCase() || suggestUsername(full_name, classCode, used);
    const password = parts[2] || randomPassword();
    used.add(username);
    return { full_name, username, password };
  });
}

function credentialsText(rows) {
  return rows.map((r) => `${r.full_name}\tTên đăng nhập: ${r.username}\tMật khẩu: ${r.password}`).join('\n');
}

function downloadCSV(filename, rows) {
  const csv = rows.map((r) => r.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n');
  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// Tài khoản vừa tạo trong lần mở trang này (để giáo viên copy gửi học sinh)
const recentCreated = [];

function classPromptsCardHTML(cls, prompts, openRows, subs, students) {
  const open = new Set(openRows.filter((r) => r.class_id === cls.id).map((r) => r.prompt_id));
  const active = prompts.filter((p) => p.is_active);
  const ids = new Set(students.map((s) => s.id));
  const doneCount = (pid) => new Set(subs.filter((s) => s.prompt_id === pid && ids.has(s.student_id)).map((s) => s.student_id)).size;
  const section = (task, label) => {
    const items = active.filter((p) => p.task_type === task);
    if (!items.length) return '';
    return `<div class="topic-group">
      <div class="topic-group-head"><span class="badge ${task}">${label}</span>
        <span class="muted small" data-count="${task}">${items.filter((p) => open.has(p.id)).length} / ${items.length} đang mở</span></div>
      ${items.map((p) => `
        <div class="topic-row" data-q="${esc(`${p.title} ${p.category}`.toLowerCase())}" data-cat="${esc(p.category || '')}">
          <div class="topic-main">
            <strong>${esc(p.title)}</strong>
            ${p.category ? `<span class="badge">${esc(p.category)}</span>` : ''}
            <button class="btn ghost small" data-preview="${p.id}" type="button">Xem trước</button>
            ${doneCount(p.id) ? `<span class="small muted">${doneCount(p.id)}/${students.length} em đã làm</span>` : ''}
          </div>
          <label class="switch" title="Mở / đóng đề cho lớp ${esc(cls.code)}">
            <input type="checkbox" data-open="${p.id}" data-task="${task}" ${open.has(p.id) ? 'checked' : ''}><span class="slider"></span>
          </label>
        </div>`).join('')}
    </div>`;
  };
  const hidden = prompts.filter((p) => !p.is_active).length;
  return `
    <div class="card">
      <div class="row between" style="align-items:flex-end">
        <h2 class="serif-title" style="margin:0">${esc(cls.code)} · Đề bài</h2>
        <span class="muted"><strong id="open-total">${active.filter((p) => open.has(p.id)).length}</strong> / ${active.length} đề đang mở</span>
      </div>
      <p class="muted small" style="margin-top:6px">Bật công tắc để đề hiện cho học sinh lớp ${esc(cls.code)}. Tắt đi thì đề ẩn với lớp, nhưng bài các em đã làm vẫn giữ nguyên.</p>
      <div class="row filter-bar" style="margin-top:8px">
        <input type="search" id="cp-search" class="filter-search" placeholder="🔎 Tìm đề…">
        <select id="cp-cat" class="filter-select"><option value="">Mọi dạng bài</option>${[...new Set(active.map((p) => p.category).filter(Boolean))].sort().map((c) => `<option>${esc(c)}</option>`).join('')}</select>
        <select id="cp-open" class="filter-select"><option value="">Tất cả</option><option value="on">Đang mở</option><option value="off">Đang đóng</option></select>
      </div>
      ${active.length ? section('task2', 'Task 2') + section('task1', 'Task 1') : '<div class="empty">Chưa có đề nào. Vào menu <a href="#/t/prompts">Đề bài</a> để thêm đề.</div>'}
      ${hidden ? `<p class="small muted" style="margin-top:12px">${hidden} đề đang bị ẩn ở trang <a href="#/t/prompts">Đề bài</a> nên không hiện ở đây.</p>` : ''}
    </div>`;
}

function bindClassPrompts(cls, prompts, openRows) {
  const refreshCounts = () => {
    const boxes = [...$app.querySelectorAll('[data-open]')];
    document.getElementById('open-total').textContent = boxes.filter((b) => b.checked).length;
    const tc = document.getElementById('open-tab-count');
    if (tc) tc.textContent = boxes.filter((b) => b.checked).length;
    ['task1', 'task2'].forEach((t) => {
      const el = $app.querySelector(`[data-count="${t}"]`);
      const bs = boxes.filter((b) => b.dataset.task === t);
      if (el) el.textContent = `${bs.filter((b) => b.checked).length} / ${bs.length} đang mở`;
    });
  };
  $app.querySelectorAll('[data-open]').forEach((box) => box.addEventListener('change', async () => {
    const pid = Number(box.dataset.open);
    box.disabled = true;
    const { error } = box.checked
      ? await sb.from('class_prompts').insert({ class_id: cls.id, prompt_id: pid })
      : await sb.from('class_prompts').delete().eq('class_id', cls.id).eq('prompt_id', pid);
    box.disabled = false;
    if (error && !/duplicate/i.test(error.message)) {
      box.checked = !box.checked;
      toast('Không lưu được: ' + error.message, 'error', 7000);
      return;
    }
    const title = prompts.find((p) => p.id === pid)?.title || '';
    toast(box.checked ? `Đã mở "${title}" cho lớp ${cls.code}` : `Đã đóng "${title}" với lớp ${cls.code}`, 'ok', 2500);
    refreshCounts();
  }));
  $app.querySelectorAll('[data-preview]').forEach((b) => b.addEventListener('click', () => previewPrompt(Number(b.dataset.preview))));
  const filter = () => {
    const q = (document.getElementById('cp-search')?.value || '').trim().toLowerCase();
    const cat = document.getElementById('cp-cat')?.value || '';
    const op = document.getElementById('cp-open')?.value || '';
    $app.querySelectorAll('.topic-row').forEach((r) => {
      const on = r.querySelector('[data-open]').checked;
      r.hidden = (q && !r.dataset.q.includes(q)) || (cat && r.dataset.cat !== cat) || (op === 'on' && !on) || (op === 'off' && on);
    });
  };
  ['cp-search', 'cp-cat', 'cp-open'].forEach((id) => document.getElementById(id)?.addEventListener(id === 'cp-search' ? 'input' : 'change', filter));
}

async function previewPrompt(id) {
  const [{ data: p }, { data: a }] = await Promise.all([
    sb.from('prompts').select('*').eq('id', id).maybeSingle(),
    sb.from('prompt_answers').select('model_answer').eq('prompt_id', id).maybeSingle(),
  ]);
  if (!p) { toast('Không tìm thấy đề', 'error'); return; }
  const hint = (label, cls2, text, vocab) => ((text || '').trim()
    ? `<div class="hint-card hint-${cls2}"><div class="hint-title">${label}</div>${vocab ? vocabChipsHTML(text) : `<div class="hint-body">${esc(text)}</div>`}</div>` : '');
  modal({
    title: esc(p.title),
    wide: true,
    body: `
      <div class="row" style="gap:6px;margin-bottom:8px"><span class="badge ${p.task_type}">${p.task_type === 'task1' ? 'Task 1' : 'Task 2'}</span>
        ${p.category ? `<span class="badge">${esc(p.category)}</span>` : ''}<span class="small muted">${p.time_limit_min} phút · ${p.min_words} từ</span></div>
      <div class="prompt-text">${esc(p.prompt)}</div>
      ${promptVisualHTML(p)}
      ${readingLinksHTML(p.reading_links)}
      <div class="stack" style="margin-top:14px">
        ${hint('Gợi ý 1: Câu hỏi gợi mở', 'q', p.hint_questions)}
        ${hint('Gợi ý 2: Dàn ý', 'o', p.hint_outline)}
        ${hint('Gợi ý 3: Từ vựng', 'v', p.hint_vocab, true)}
      </div>
      ${a?.model_answer ? `<details style="margin-top:14px"><summary><strong>📘 Bài mẫu</strong></summary><div class="model-answer" style="margin-top:8px">${esc(a.model_answer)}</div></details>` : ''}
      <p style="margin-top:14px"><a href="#/t/prompt/${p.id}">✏️ Sửa đề này</a></p>`,
  });
}

// ---------- Giao mẫu câu theo lớp ----------
function tplGroupKey(t) {
  if (t.task_type === 'task1') return t.category === 'Dynamic' ? 'Task 1 · Dynamic (xu hướng)' : t.category === 'Static' ? 'Task 1 · Static (so sánh)' : `Task 1 · ${t.category || 'Mọi dạng'}`;
  return `Task 2 · ${t.category || 'Mọi dạng'}`;
}
function classTemplatesCardHTML(cls, tpls, openRows) {
  if (!openRows) {
    return `<div class="card"><div class="error-box">Cơ sở dữ liệu chưa có phần "giao mẫu câu theo lớp" (class_templates). Hãy nhắn Claude "ok" để tạo, hoặc chạy lại file schema.sql.</div></div>`;
  }
  const open = new Set(openRows.filter((r) => r.class_id === cls.id).map((r) => r.template_id));
  const groups = {};
  tpls.forEach((t) => { (groups[tplGroupKey(t)] ||= []).push(t); });
  const keys = Object.keys(groups).sort((a, b) => a.localeCompare(b));
  return `
    <div class="card">
      <div class="row between" style="align-items:flex-end">
        <h2 class="serif-title" style="margin:0">${esc(cls.code)} · Mẫu câu</h2>
        <span class="muted"><strong id="tpl-open-total">${tpls.filter((t) => open.has(t.id)).length}</strong> / ${tpls.length} mục đang mở</span>
      </div>
      <p class="muted small" style="margin-top:6px">Mẫu câu <b>chỉ hiện khi học sinh làm bài</b>, đúng trường hợp: bấm vào biểu đồ, các nút gợi ý, nút mẫu câu cho dạng bài. Bật mục nào thì học sinh lớp ${esc(cls.code)} mới thấy mục đó. Thêm/sửa nội dung ở trang <a href="#/templates">Mẫu câu</a>.</p>
      ${keys.length ? keys.map((k) => `
        <div class="topic-group" data-group="${esc(k)}">
          <div class="topic-group-head"><strong>${esc(k)}</strong>
            <span class="row" style="gap:6px"><span class="muted small" data-gcount>${groups[k].filter((t) => open.has(t.id)).length} / ${groups[k].length} đang mở</span>
              <button type="button" class="btn ghost small" data-all="1">Mở hết</button><button type="button" class="btn ghost small" data-all="0">Đóng hết</button></span></div>
          ${groups[k].map((t) => `
            <div class="topic-row">
              <div class="topic-main">
                <strong>${esc(t.section)}</strong>
                ${t.kind ? `<span class="badge kind-badge">📈 ${esc(KIND_LABELS[t.kind] || t.kind)}</span>` : ''}
                <button class="btn ghost small" data-tpreview="${t.id}" type="button">Xem</button>
              </div>
              <label class="switch"><input type="checkbox" data-topen="${t.id}" ${open.has(t.id) ? 'checked' : ''}><span class="slider"></span></label>
            </div>`).join('')}
        </div>`).join('') : '<div class="empty">Chưa có mẫu câu nào. Thêm ở trang <a href="#/templates">Mẫu câu</a>.</div>'}
    </div>`;
}
function bindClassTemplates(cls, tpls) {
  const refresh = () => {
    const boxes = [...$app.querySelectorAll('[data-topen]')];
    const n = boxes.filter((b) => b.checked).length;
    document.getElementById('tpl-open-total').textContent = n;
    const tc = document.getElementById('tpl-tab-count'); if (tc) tc.textContent = n;
    $app.querySelectorAll('[data-group]').forEach((g) => {
      const bs = [...g.querySelectorAll('[data-topen]')];
      g.querySelector('[data-gcount]').textContent = `${bs.filter((b) => b.checked).length} / ${bs.length} đang mở`;
    });
  };
  const setOpen = async (ids, on) => {
    const { error } = on
      ? await sb.from('class_templates').upsert(ids.map((id) => ({ class_id: cls.id, template_id: id })), { onConflict: 'class_id,template_id', ignoreDuplicates: true })
      : await sb.from('class_templates').delete().eq('class_id', cls.id).in('template_id', ids);
    if (error) { toast(dbHint(error), 'error', 8000); return false; }
    return true;
  };
  $app.querySelectorAll('[data-topen]').forEach((box) => box.addEventListener('change', async () => {
    box.disabled = true;
    const ok = await setOpen([Number(box.dataset.topen)], box.checked);
    box.disabled = false;
    if (!ok) { box.checked = !box.checked; return; }
    refresh();
  }));
  $app.querySelectorAll('[data-all]').forEach((b) => b.addEventListener('click', async () => {
    const g = b.closest('[data-group]');
    const on = b.dataset.all === '1';
    const boxes = [...g.querySelectorAll('[data-topen]')].filter((x) => x.checked !== on);
    if (!boxes.length) return;
    if (await setOpen(boxes.map((x) => Number(x.dataset.topen)), on)) {
      boxes.forEach((x) => { x.checked = on; });
      refresh();
      toast(on ? `Đã mở ${boxes.length} mục cho lớp ${cls.code}` : `Đã đóng ${boxes.length} mục`, 'ok', 2500);
    }
  }));
  $app.querySelectorAll('[data-tpreview]').forEach((b) => b.addEventListener('click', async () => {
    const { data: t } = await sb.from('sentence_templates').select('*').eq('id', Number(b.dataset.tpreview)).maybeSingle();
    if (!t) return;
    modal({ title: esc(t.section), wide: true, body: `<div class="tpl-lines">${templateLinesHTML(t.content)}</div>` });
  }));
}

async function viewStudents(ctx) {
  const [classes, profiles, subs, allPrompts, openRows, allTpls, openTpls] = await Promise.all([
    fetchAll(() => sb.from('classes').select('*').order('code')),
    fetchAll(() => sb.from('profiles').select('id, full_name, username, class_id, created_at').eq('role', 'student').order('full_name')),
    fetchAll(() => sb.from('submissions').select('student_id, prompt_id, status, band_overall, submitted_at').order('submitted_at')),
    fetchAll(() => sb.from('prompts').select('id, task_type, category, title, is_active, created_at').order('created_at', { ascending: false })),
    fetchAll(() => sb.from('class_prompts').select('class_id, prompt_id')).catch(() => []),
    fetchAll(() => sb.from('sentence_templates').select('id, task_type, category, kind, section, sort_order').order('sort_order')).catch(() => []),
    fetchAll(() => sb.from('class_templates').select('class_id, template_id')).catch(() => null),
  ]);
  if (!ctx.alive()) return;
  const tab = ['prompts', 'templates'].includes(ctx.query.get('tab')) ? ctx.query.get('tab') : 'students';
  const by = {};
  subs.forEach((s) => { (by[s.student_id] ||= []).push(s); });
  const unassigned = profiles.filter((p) => !p.class_id || !classes.some((c) => c.id === p.class_id));
  let sel = ctx.query.get('class');
  if (!sel || (sel !== 'none' && !classes.some((c) => String(c.id) === sel))) {
    sel = classes.length ? String(classes[0].id) : 'none';
  }
  const cls = classes.find((c) => String(c.id) === sel) || null;
  const list = cls ? profiles.filter((p) => p.class_id === cls.id) : unassigned;
  const takenUsernames = new Set(profiles.map((p) => p.username).filter(Boolean));
  const siteUrl = location.href.split('#')[0];

  $app.innerHTML = `
    <div class="page-head"><div><h1>Lớp học</h1><p class="muted">${profiles.length} học sinh · ${classes.length} lớp</p></div>
      <button class="btn ghost" id="export-csv">⬇ Xuất danh sách (CSV)</button></div>

    <div class="tabs class-tabs">
      ${classes.map((c) => `<a class="class-tab ${String(c.id) === sel ? 'active' : ''}" href="#/t/students?class=${c.id}${tab !== 'students' ? '&tab=' + tab : ''}">
        <strong>${esc(c.code)}</strong> <span>${esc(c.level)}</span></a>`).join('')}
      ${unassigned.length ? `<a class="class-tab ${sel === 'none' ? 'active' : ''}" href="#/t/students?class=none"><strong>Chưa xếp lớp</strong> <span>${unassigned.length}</span></a>` : ''}
      <button class="class-tab add" id="new-class">+ Lớp mới</button>
    </div>

    ${!classes.length ? '<div class="info-box" style="margin-bottom:16px">Bắt đầu bằng cách bấm <strong>+ Lớp mới</strong> để tạo lớp đầu tiên (vd: mã lớp <code>Oe09</code>, trình độ <code>B1</code>).</div>' : ''}

    ${cls ? `<div class="tabs sub-tabs">
      <a class="sub-tab ${tab === 'students' ? 'active' : ''}" href="#/t/students?class=${cls.id}">👥 Học sinh <span>${list.length}</span></a>
      <a class="sub-tab ${tab === 'prompts' ? 'active' : ''}" href="#/t/students?class=${cls.id}&tab=prompts">📝 Đề bài <span id="open-tab-count">${openRows.filter((r) => r.class_id === cls.id && allPrompts.some((p) => p.id === r.prompt_id && p.is_active)).length}</span></a>
      <a class="sub-tab ${tab === 'templates' ? 'active' : ''}" href="#/t/students?class=${cls.id}&tab=templates">📐 Mẫu câu <span id="tpl-tab-count">${(openTpls || []).filter((r) => r.class_id === cls.id).length}</span></a>
      <a class="sub-tab" href="#/t/stats?class=${cls.id}">📊 Thống kê lỗi</a>
      <span class="spacer"></span>
      <label class="guided-toggle" title="Học sinh lớp này viết bài theo từng khung: Introduction, Overview, Body 1, Body 2 (Task 2: Introduction, Body 1, Body 2, Conclusion), mỗi khung có nút xem mẫu câu.">
        <span>🧩 Viết theo khung</span>
        <span class="switch"><input type="checkbox" id="guided-mode" ${cls.guided_mode ? 'checked' : ''}><span class="slider"></span></span>
      </label>
    </div>` : ''}

    ${cls && tab === 'templates' ? classTemplatesCardHTML(cls, allTpls, openTpls) : cls && tab === 'prompts' ? classPromptsCardHTML(cls, allPrompts, openRows, subs, list) : cls || unassigned.length ? `
    <div class="card">
      <div class="row between" style="align-items:flex-end">
        <h2 class="serif-title" style="margin:0">${cls ? `${esc(cls.code)} · Học sinh` : 'Chưa xếp lớp'}</h2>
        ${cls ? `<div class="row" style="gap:6px">
          <a class="btn ghost small" href="#/t/stats?class=${cls.id}">📊 Thống kê lớp</a>
          <button class="btn ghost small" id="edit-class">Sửa lớp</button>
          <button class="btn ghost small" id="del-class" style="color:var(--danger);border-color:var(--danger)">Xoá lớp</button></div>` : ''}
      </div>
      <table class="list" style="margin-top:14px"><thead><tr><th>Họ tên</th><th>Tên đăng nhập</th><th>Bài làm</th><th></th></tr></thead>
      <tbody>${list.length ? list.map((pr) => {
        const L = by[pr.id] || [];
        const g = L.filter((s) => s.status === 'graded' && s.band_overall !== null);
        const pending = L.filter((s) => s.status === 'submitted').length;
        return `<tr>
          <td><a href="#/t/stats?student=${pr.id}" style="color:inherit;text-decoration:none"><strong>${esc(pr.full_name)}</strong></a></td>
          <td><code>${esc(pr.username || '—')}</code></td>
          <td class="small">${L.length} bài${pending ? ` · <span class="badge submitted">${pending} chờ chấm</span>` : ''}${g.length ? ` · band gần nhất <strong>${fmtBand(g[g.length - 1].band_overall)}</strong>` : ''}</td>
          <td style="white-space:nowrap;text-align:right">
            <button class="btn ghost small" data-reset="${pr.id}" data-name="${esc(pr.full_name)}" data-user="${esc(pr.username || '')}">Đổi mật khẩu</button>
            <select class="move-sel" data-move="${pr.id}" data-name="${esc(pr.full_name)}">
              <option value="">Chuyển lớp…</option>
              ${classes.filter((c) => c.id !== pr.class_id).map((c) => `<option value="${c.id}">${esc(c.code)} ${esc(c.level)}</option>`).join('')}
            </select>
            <button class="btn ghost small" data-delete="${pr.id}" data-name="${esc(pr.full_name)}" style="color:var(--danger);border-color:var(--danger)">Xoá</button>
          </td></tr>`;
      }).join('') : '<tr><td colspan="4" class="empty">Lớp này chưa có học sinh. Thêm học sinh ở bên dưới.</td></tr>'}</tbody></table>

      ${cls ? `
      <h3 class="serif-title" style="margin-top:28px">Thêm học sinh</h3>
      <form id="add-one" class="add-grid">
        <div><label>Họ tên</label><input type="text" id="a-name" placeholder="Nguyễn Văn An" autocomplete="off"></div>
        <div><label>Tên đăng nhập</label><input type="text" id="a-user" placeholder="${esc(suggestUsername('An', cls.code, new Set()))}" autocomplete="off" autocapitalize="off" spellcheck="false"></div>
        <div><label>Mật khẩu</label><input type="text" id="a-pass" value="${randomPassword()}" autocomplete="off"></div>
        <div><button class="btn" type="submit" id="a-btn">Thêm</button></div>
      </form>
      <div class="hint">Tên đăng nhập tự điền theo tên + mã lớp, bạn có thể sửa lại. Mật khẩu tự tạo sẵn, cũng sửa được.</div>

      <details style="margin-top:16px">
        <summary class="small"><strong>Thêm nhiều học sinh cùng lúc</strong></summary>
        <p class="small muted" style="margin-top:8px">Mỗi dòng một học sinh: <code>Họ tên</code> hoặc <code>Họ tên, tên đăng nhập, mật khẩu</code>. Phần để trống sẽ được tự tạo.</p>
        <textarea id="stu-lines" rows="6" placeholder="Nguyễn Thị Anh&#10;Trần Văn Bình, binh.${esc(cls.code.toLowerCase())}, matkhau123"></textarea>
        <div class="row" style="margin-top:8px"><button class="btn ghost small" id="preview-btn" type="button">Xem trước</button></div>
        <div id="preview" style="margin-top:10px"></div>
      </details>` : '<p class="small muted" style="margin-top:12px">Dùng ô "Chuyển lớp…" để xếp các em vào lớp.</p>'}

      ${recentCreated.length ? `
      <div class="created-box">
        <div class="row between"><strong>✅ Tài khoản vừa tạo, hãy lưu lại để gửi cho học sinh</strong>
          <button class="btn ghost small" id="copy-recent" type="button">📋 Copy</button></div>
        <div class="small muted">Link web: <code>${esc(siteUrl)}</code></div>
        <table class="list small" style="margin-top:6px"><tbody>${recentCreated.map((r) =>
          `<tr><td>${esc(r.full_name)}</td><td><code>${esc(r.username)}</code></td><td><code>${esc(r.password)}</code></td><td class="muted">${esc(r.classCode || '')}</td></tr>`).join('')}</tbody></table>
        <div class="small muted">Danh sách này sẽ mất khi bạn tải lại trang. Mật khẩu không xem lại được, chỉ đổi mật khẩu mới được.</div>
      </div>` : ''}
    </div>` : ''}`;

  // ----- Mở/đóng đề cho lớp
  if (cls && tab === 'prompts') bindClassPrompts(cls, allPrompts, openRows);
  document.getElementById('guided-mode')?.addEventListener('change', async (e) => {
    const on = e.target.checked;
    e.target.disabled = true;
    const { error: err } = await sb.from('classes').update({ guided_mode: on }).eq('id', cls.id);
    e.target.disabled = false;
    if (err) { e.target.checked = !on; toast(dbHint(err), 'error', 8000); return; }
    cls.guided_mode = on;
    toast(on ? `🧩 Lớp ${cls.code}: học sinh sẽ viết theo khung Intro / Overview / Body (áp dụng cho bài mới mở)` : `Lớp ${cls.code}: trở về ô viết bài bình thường`, 'ok', 4500);
  });
  if (cls && tab === 'templates' && openTpls) bindClassTemplates(cls, allTpls);

  // ----- Lớp học
  document.getElementById('new-class').addEventListener('click', async () => {
    const v = await classForm('Tạo lớp mới', { code: '', level: '' });
    if (!v) return;
    const { data, error } = await sb.from('classes').insert(v).select('id').single();
    if (error) { toast(/duplicate|unique/i.test(error.message) ? 'Mã lớp này đã có rồi.' : 'Lỗi: ' + error.message, 'error'); return; }
    toast('Đã tạo lớp ' + v.code, 'ok');
    location.hash = '#/t/students?class=' + data.id;
  });
  const editBtn = document.getElementById('edit-class');
  if (editBtn) editBtn.addEventListener('click', async () => {
    const v = await classForm('Sửa lớp', cls);
    if (!v) return;
    const { error } = await sb.from('classes').update(v).eq('id', cls.id);
    if (error) { toast('Lỗi: ' + error.message, 'error'); return; }
    toast('Đã lưu', 'ok');
    route();
  });
  const delBtn = document.getElementById('del-class');
  if (delBtn) delBtn.addEventListener('click', async () => {
    const yes = await confirmBox('Xoá lớp ' + esc(cls.code) + '?',
      `<p>Chỉ xoá <strong>lớp</strong>. ${list.length ? `${list.length} học sinh trong lớp sẽ chuyển sang "Chưa xếp lớp", tài khoản và bài làm của các em vẫn giữ nguyên.` : 'Lớp này đang trống.'}</p>`, 'Xoá lớp', 'danger');
    if (!yes) return;
    const { error } = await sb.from('classes').delete().eq('id', cls.id);
    if (error) { toast('Lỗi: ' + error.message, 'error'); return; }
    toast('Đã xoá lớp', 'ok');
    location.hash = '#/t/students';
  });

  // ----- Xuất CSV
  document.getElementById('export-csv').addEventListener('click', () => {
    const codeOf = Object.fromEntries(classes.map((c) => [c.id, c.code]));
    const rows = [['Lớp', 'Họ tên', 'Tên đăng nhập', 'Số bài', 'Đã chấm', 'Band gần nhất']];
    [...profiles].sort((a, b) => String(codeOf[a.class_id] || '~').localeCompare(String(codeOf[b.class_id] || '~')) || a.full_name.localeCompare(b.full_name))
      .forEach((p) => {
        const L = by[p.id] || [];
        const g = L.filter((s) => s.status === 'graded' && s.band_overall !== null);
        rows.push([codeOf[p.class_id] || '', p.full_name, p.username || '', L.length, g.length, g.length ? fmtBand(g[g.length - 1].band_overall) : '']);
      });
    downloadCSV(`hoc-sinh-${new Date().toISOString().slice(0, 10)}.csv`, rows);
  });

  // ----- Copy tài khoản vừa tạo
  const copyRecent = document.getElementById('copy-recent');
  if (copyRecent) copyRecent.addEventListener('click', () => {
    navigator.clipboard?.writeText(`Link: ${siteUrl}\n` + credentialsText(recentCreated)).then(() => toast('Đã copy', 'ok', 1500), () => toast('Không copy được, hãy bôi đen để copy.', 'warn'));
  });

  // ----- Thêm 1 học sinh
  const addForm = document.getElementById('add-one');
  if (addForm) {
    const nameI = document.getElementById('a-name');
    const userI = document.getElementById('a-user');
    const passI = document.getElementById('a-pass');
    let userEdited = false;
    userI.addEventListener('input', () => { userEdited = userI.value.trim() !== ''; });
    nameI.addEventListener('input', () => {
      if (!userEdited) userI.value = nameI.value.trim() ? suggestUsername(nameI.value, cls.code, takenUsernames) : '';
    });
    addForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const row = {
        full_name: nameI.value.trim(),
        username: userI.value.trim().toLowerCase(),
        password: passI.value.trim(),
        class_id: cls.id,
      };
      if (!row.full_name) { toast('Hãy nhập họ tên.', 'warn'); nameI.focus(); return; }
      if (!row.username) row.username = suggestUsername(row.full_name, cls.code, takenUsernames);
      if (row.password.length < 6) { toast('Mật khẩu ít nhất 6 ký tự.', 'warn'); passI.focus(); return; }
      const btn = document.getElementById('a-btn');
      btn.disabled = true;
      try {
        const { results } = await callManage({ action: 'create', domain: STUDENT_EMAIL_DOMAIN, students: [row] });
        if (!results[0]?.ok) throw new Error(results[0]?.error || 'Không tạo được tài khoản');
        recentCreated.unshift({ ...row, classCode: cls.code });
        toast(`Đã thêm ${row.full_name}`, 'ok');
        if (ctx.alive()) { await route(); document.getElementById('a-name')?.focus(); }
      } catch (err) {
        toast(err.message, 'error', 9000);
        btn.disabled = false;
      }
    });
  }

  // ----- Thêm nhiều học sinh
  const previewBtn = document.getElementById('preview-btn');
  if (previewBtn) previewBtn.addEventListener('click', () => {
    const rows = parseStudentLines(document.getElementById('stu-lines').value, cls.code, takenUsernames)
      .map((r) => ({ ...r, class_id: cls.id }));
    const preview = document.getElementById('preview');
    if (!rows.length) { preview.innerHTML = '<div class="warn-box">Chưa nhập học sinh nào.</div>'; return; }
    preview.innerHTML = `
      <table class="list small"><thead><tr><th>Họ tên</th><th>Tên đăng nhập</th><th>Mật khẩu</th></tr></thead>
      <tbody>${rows.map((r) => `<tr><td>${esc(r.full_name)}</td><td><code>${esc(r.username)}</code></td><td><code>${esc(r.password)}</code></td></tr>`).join('')}</tbody></table>
      <div class="row" style="margin-top:10px"><button class="btn orange small" id="create-btn" type="button">Tạo ${rows.length} tài khoản trong lớp ${esc(cls.code)}</button></div>`;
    document.getElementById('create-btn').addEventListener('click', async (e) => {
      e.target.disabled = true;
      e.target.textContent = 'Đang tạo…';
      try {
        const { results } = await callManage({ action: 'create', domain: STUDENT_EMAIL_DOMAIN, students: rows });
        rows.forEach((r, i) => { if (results[i]?.ok) recentCreated.unshift({ ...r, classCode: cls.code }); });
        const failed = results.map((r, i) => ({ ...r, full_name: rows[i].full_name })).filter((r) => !r.ok);
        if (failed.length) {
          await modal({
            title: `Đã tạo ${rows.length - failed.length}/${rows.length} tài khoản`,
            body: `<div class="error-box"><strong>Không tạo được:</strong><ul>${failed.map((f) =>
              `<li>${esc(f.full_name)} (<code>${esc(f.username)}</code>): ${esc(f.error)}</li>`).join('')}</ul></div>`,
          });
        } else toast(`Đã tạo ${rows.length} tài khoản`, 'ok');
        if (ctx.alive()) route();
      } catch (err) {
        toast(err.message, 'error', 9000);
        e.target.disabled = false;
        e.target.textContent = `Tạo ${rows.length} tài khoản`;
      }
    });
  });

  // ----- Chuyển lớp
  $app.querySelectorAll('[data-move]').forEach((s) => s.addEventListener('change', async () => {
    if (!s.value) return;
    const target = classes.find((c) => String(c.id) === s.value);
    const { error } = await sb.from('profiles').update({ class_id: Number(s.value) }).eq('id', s.dataset.move);
    if (error) { toast('Lỗi: ' + error.message, 'error'); s.value = ''; return; }
    toast(`Đã chuyển ${s.dataset.name} sang lớp ${target?.code}`, 'ok');
    route();
  }));

  // ----- Đổi mật khẩu
  $app.querySelectorAll('[data-reset]').forEach((b) => b.addEventListener('click', async () => {
    let pw = randomPassword();
    const ok = await modal({
      title: 'Đổi mật khẩu',
      body: `<p>Học sinh: <strong>${esc(b.dataset.name)}</strong> (<code>${esc(b.dataset.user)}</code>)</p>
        <div class="field"><label>Mật khẩu mới</label><input type="text" id="newpw" value="${pw}"></div>`,
      actions: [{ label: 'Huỷ', value: false, cls: 'ghost' }, { label: 'Đổi mật khẩu', value: true }],
      onMount: (root) => {
        const inp = root.querySelector('#newpw');
        inp.addEventListener('input', () => { pw = inp.value.trim(); });
        inp.select();
      },
    });
    if (!ok) return;
    try {
      await callManage({ action: 'reset_password', user_id: b.dataset.reset, password: pw });
      await modal({
        title: '✅ Đã đổi mật khẩu',
        body: `<p>${esc(b.dataset.name)}</p><p>Tên đăng nhập: <code>${esc(b.dataset.user)}</code><br>Mật khẩu mới: <code>${esc(pw)}</code></p>`,
      });
    } catch (err) { toast(err.message, 'error', 9000); }
  }));

  // ----- Xoá tài khoản
  $app.querySelectorAll('[data-delete]').forEach((b) => b.addEventListener('click', async () => {
    const yes = await confirmBox('Xoá tài khoản?',
      `<p>Xoá tài khoản của <strong>${esc(b.dataset.name)}</strong>?</p>
       <div class="error-box">⚠️ Toàn bộ bài làm và lỗi đã chấm của học sinh này cũng sẽ bị <strong>xoá vĩnh viễn</strong>, không khôi phục được. Nếu em chỉ chuyển lớp, hãy dùng "Chuyển lớp…".</div>`,
      'Xoá vĩnh viễn', 'danger');
    if (!yes) return;
    try {
      await callManage({ action: 'delete', user_id: b.dataset.delete });
      toast('Đã xoá tài khoản', 'ok');
      if (ctx.alive()) route();
    } catch (err) { toast(err.message, 'error', 9000); }
  }));
}

function classForm(title, init) {
  let v = { code: init.code || '', level: init.level || '' };
  return modal({
    title,
    body: `
      <div class="field"><label>Mã lớp</label><input type="text" id="c-code" value="${esc(v.code)}" placeholder="vd: Oe09">
        <div class="hint">Dùng làm đuôi tên đăng nhập của học sinh (vd: an.oe09). Nên ngắn, không dấu.</div></div>
      <div class="field"><label>Trình độ / ghi chú</label><input type="text" id="c-level" value="${esc(v.level)}" placeholder="vd: B1, A2, IELTS 6.0"></div>`,
    actions: [{ label: 'Huỷ', value: false, cls: 'ghost' }, { label: 'Lưu', value: true }],
    onMount: (root) => {
      const c = root.querySelector('#c-code');
      const l = root.querySelector('#c-level');
      c.addEventListener('input', () => { v.code = c.value; });
      l.addEventListener('input', () => { v.level = l.value; });
      c.focus();
    },
  }).then((ok) => {
    if (!ok) return null;
    const code = noAccent(v.code).trim().replace(/[^A-Za-z0-9_-]/g, '');
    if (!code) { toast('Hãy nhập mã lớp (chữ không dấu, số).', 'warn'); return null; }
    return { code, level: v.level.trim() };
  });
}

async function viewClassStats(ctx) {
  const studentId = ctx.query.get('student') || '';
  const classId = ctx.query.get('class') || '';
  const [classes, profiles] = await Promise.all([
    fetchAll(() => sb.from('classes').select('id, code, level').order('code')),
    fetchAll(() => sb.from('profiles').select('id, full_name, class_id').eq('role', 'student').order('full_name')),
  ]);
  if (!ctx.alive()) return;
  const student = profiles.find((x) => x.id === studentId);
  const cls = classes.find((c) => String(c.id) === classId);
  const title = student ? esc(student.full_name) : cls ? 'lớp ' + esc(cls.code) : 'tất cả học sinh';
  const groups = [...classes.map((c) => ({ label: `Lớp ${c.code}`, items: profiles.filter((p) => p.class_id === c.id) })),
    { label: 'Chưa xếp lớp', items: profiles.filter((p) => !classes.some((c) => c.id === p.class_id)) }].filter((g) => g.items.length);
  $app.innerHTML = `
    <div class="page-head"><div><h1>Thống kê lỗi: ${title}</h1>
      <p class="muted">${student ? 'Các lỗi học sinh này hay mắc.' : 'Đang yếu ở đâu? Nên dạy lại phần nào?'}</p></div>
      <div style="min-width:260px"><select id="stu-pick">
        <option value="">— Tất cả học sinh —</option>
        ${classes.length ? `<optgroup label="Theo lớp">${classes.map((c) => `<option value="c:${c.id}" ${String(c.id) === classId && !studentId ? 'selected' : ''}>Cả lớp ${esc(c.code)} ${esc(c.level)}</option>`).join('')}</optgroup>` : ''}
        ${groups.map((g) => `<optgroup label="${esc(g.label)}">${g.items.map((x) =>
          `<option value="s:${x.id}" ${x.id === studentId ? 'selected' : ''}>${esc(x.full_name)}</option>`).join('')}</optgroup>`).join('')}
      </select></div></div>
    <div id="stats"><div class="loading">Đang tải…</div></div>`;
  document.getElementById('stu-pick').addEventListener('change', (e) => {
    const v = e.target.value;
    location.hash = v.startsWith('s:') ? `#/t/stats?student=${v.slice(2)}` : v.startsWith('c:') ? `#/t/stats?class=${v.slice(2)}` : '#/t/stats';
  });
  const ids = student ? null : cls ? profiles.filter((p) => p.class_id === cls.id).map((p) => p.id) : null;
  if (ids && !ids.length) { document.getElementById('stats').innerHTML = '<div class="card empty">Lớp này chưa có học sinh.</div>'; return; }
  await renderStats(document.getElementById('stats'), { studentId: studentId || null, studentIds: ids, ctx });
}

// =====================================================================
//  MẪU CÂU (học sinh xem; giáo viên soạn)
// =====================================================================
const PROMPT_CATS = {
  task1: ['Dynamic', 'Static', 'Line graph', 'Bar chart', 'Pie chart', 'Table', 'Mixed charts', 'Map', 'Process'],
  task2: ['Opinion', 'Discussion', 'Advantages & Disadvantages', 'Problem & Solution', 'Two-part question'],
};

async function viewTemplates(ctx) {
  const isT = state.profile.role === 'teacher';
  const task = ctx.query.get('task') === 'task1' ? 'task1' : 'task2';
  const cat = ctx.query.get('cat') || '';
  const [{ data, error }, tplClasses, tplOpen] = await Promise.all([
    sb.from('sentence_templates').select('*').order('sort_order').order('id'),
    isT ? fetchAll(() => sb.from('classes').select('id, code').order('code')).catch(() => []) : Promise.resolve([]),
    isT ? fetchAll(() => sb.from('class_templates').select('class_id, template_id')).catch(() => []) : Promise.resolve([]),
  ]);
  if (!ctx.alive()) return;
  if (error) { renderError(dbHint(error)); return; }
  const codeOfCls = Object.fromEntries(tplClasses.map((c) => [c.id, c.code]));
  const openFor = (tid) => tplOpen.filter((r) => r.template_id === tid).map((r) => codeOfCls[r.class_id]).filter(Boolean).sort();
  const all = (data || []).filter((t) => t.task_type === task);
  const cats = [...new Set([...PROMPT_CATS[task], ...all.map((t) => t.category).filter(Boolean)])]
    .filter((c) => all.some((t) => t.category === c) || isT);
  const shown = all.filter((t) => !cat || !t.category || t.category === cat);
  const general = shown.filter((t) => !t.category);
  const specific = shown.filter((t) => t.category);
  const link = (q) => '#/templates?' + new URLSearchParams(q).toString();

  const sectionHTML = (t) => `
    <div class="tpl-section">
      <div class="row between">
        <div class="tpl-head">${esc(t.section)} ${t.category ? `<span class="badge">${esc(t.category)}</span>` : ''}${t.kind ? ` <span class="badge kind-badge" title="Hiện khi học sinh bấm vào biểu đồ / nút gợi ý">📈 ${esc(KIND_LABELS[t.kind] || t.kind)}</span>` : ''}
          ${isT ? (openFor(t.id).length ? openFor(t.id).map((c) => ` <span class="badge graded">${esc(c)}</span>`).join('') : ' <span class="small muted">· chưa mở cho lớp nào</span>') : ''}</div>
        ${isT ? `<div class="row" style="gap:4px"><button class="btn ghost small" data-edit="${t.id}">Sửa</button>
          <button class="btn ghost small" data-del="${t.id}" style="color:var(--danger);border-color:var(--danger)">Xoá</button></div>` : ''}
      </div>
      <div class="tpl-lines">${templateLinesHTML(t.content)}</div>
    </div>`;

  $app.innerHTML = `
    <div class="page-head"><div><h1>📐 Mẫu câu</h1>
      <p class="muted">Kho mẫu câu của bạn. Học sinh <b>không thấy trang này</b>: mẫu câu chỉ hiện khi các em làm bài, và chỉ những mục bạn đã mở ở <a href="#/t/students?tab=templates">Lớp học → Mẫu câu</a>.</p></div>
      ${isT ? '<button class="btn" id="tpl-new">+ Thêm mục mẫu câu</button>' : ''}</div>
    <div class="tabs">
      <a class="btn small ${task === 'task2' ? '' : 'ghost'}" href="${link({ task: 'task2' })}">Task 2</a>
      <a class="btn small ${task === 'task1' ? '' : 'ghost'}" href="${link({ task: 'task1' })}">Task 1</a>
    </div>
    <div class="tabs">
      <button class="${!cat ? 'active' : ''}" data-cat="">Tất cả</button>
      ${cats.map((c) => `<button class="${cat === c ? 'active' : ''}" data-cat="${esc(c)}">${esc(c)}</button>`).join('')}
    </div>
    ${general.length ? `<div class="card"><h2>Dùng cho mọi dạng ${task === 'task1' ? 'Task 1' : 'Task 2'}</h2>${general.map(sectionHTML).join('')}</div>` : ''}
    ${specific.length ? `<div class="card"><h2>${cat ? `Riêng cho dạng ${esc(cat)}` : 'Theo từng dạng bài'}</h2>${specific.map(sectionHTML).join('')}</div>` : ''}
    ${!shown.length ? `<div class="card empty">Chưa có mẫu câu nào${isT ? '. Bấm "+ Thêm mục mẫu câu" để thêm.' : '.'}</div>` : ''}`;

  $app.querySelectorAll('[data-cat]').forEach((b) => b.addEventListener('click', () => {
    location.hash = link(b.dataset.cat ? { task, cat: b.dataset.cat } : { task });
  }));
  if (!isT) return;

  const form = async (init) => {
    const v = { task_type: task, category: cat, section: '', content: '', sort_order: 100, kind: '', ...init };
    const ok = await modal({
      title: init.id ? 'Sửa mục mẫu câu' : 'Thêm mục mẫu câu',
      wide: true,
      body: `
        <div class="grid cols-3">
          <div class="field"><label>Task</label><select id="t-task">
            <option value="task2" ${v.task_type === 'task2' ? 'selected' : ''}>Task 2</option>
            <option value="task1" ${v.task_type === 'task1' ? 'selected' : ''}>Task 1</option></select></div>
          <div class="field"><label>Dạng bài</label><select id="t-cat"></select></div>
          <div class="field"><label>Thứ tự (số nhỏ hiện trước)</label><input type="number" id="t-order" value="${Number(v.sort_order) || 0}"></div>
        </div>
        <div class="grid cols-2">
          <div class="field"><label>Tên mục</label><input type="text" id="t-section" value="${esc(v.section)}" placeholder="vd: Mở bài, Câu chủ đề, Đưa ví dụ, Kết bài…"></div>
          <div class="field"><label>Loại (cho biểu đồ bấm được)</label><select id="t-kind">
            <option value="">Không (mẫu câu thường)</option>
            ${Object.entries(KIND_LABELS).map(([k, l]) => `<option value="${k}" ${v.kind === k ? 'selected' : ''}>${l}</option>`).join('')}
          </select><div class="hint">Vd chọn "Tăng" thì mẫu này hiện khi học sinh bấm vào đoạn đang tăng.</div></div>
        </div>
        ${tplClasses.length ? `<div class="field"><label>Mở cho lớp</label><div class="class-checks">${tplClasses.map((c) => `<label class="class-check"><input type="checkbox" class="t-cls" value="${c.id}" ${init.id && tplOpen.some((r) => r.template_id === init.id && r.class_id === c.id) ? 'checked' : ''}> <strong>${esc(c.code)}</strong></label>`).join('')}</div></div>` : ''}
        <div class="field"><label>Mẫu câu (mỗi dòng một câu)</label>
          <textarea id="t-content" rows="9" placeholder="It is often argued that [viết lại ý của đề].&#10;In recent years, [chủ đề] has become…">${esc(v.content)}</textarea>
          <div class="hint">Phần cần tự điền đặt trong ngoặc vuông, vd <code>[lý do]</code>, sẽ được tô màu. Đầu dòng có thể dùng:
            <code>## Tiêu đề</code> · <code>### Cấu trúc 1: …</code> (nhãn) · <code>&gt; ghi chú</code> · <code>VD: câu ví dụ</code> · <code>TỪ: từ 1, từ 2</code> (thẻ từ) · <code>MẸO: lưu ý</code>. Dòng còn lại là cấu trúc (in đậm). Số (X, Y, Z, 50, 40%) tự tô đỏ, năm ([year], 2010) tự tô xanh lá.</div></div>`,
      actions: [{ label: 'Huỷ', value: false, cls: 'ghost' }, { label: 'Lưu', value: true }],
      onMount: (root) => {
        const taskSel = root.querySelector('#t-task');
        const catSel = root.querySelector('#t-cat');
        const fill = () => {
          const list = PROMPT_CATS[taskSel.value];
          catSel.innerHTML = `<option value="">Mọi dạng</option>` + list.map((c) => `<option ${c === v.category ? 'selected' : ''}>${esc(c)}</option>`).join('');
        };
        fill();
        taskSel.addEventListener('change', fill);
        const sync = () => {
          v.task_type = taskSel.value; v.category = catSel.value;
          v.sort_order = Number(root.querySelector('#t-order').value) || 0;
          v.section = root.querySelector('#t-section').value.trim();
          v.kind = root.querySelector('#t-kind').value;
          v.classes = [...root.querySelectorAll('.t-cls:checked')].map((x) => Number(x.value));
          v.content = root.querySelector('#t-content').value;
        };
        root.addEventListener('input', sync);
        root.addEventListener('change', sync);
        sync();
      },
    });
    if (!ok) return;
    if (!v.section) { toast('Hãy nhập tên mục.', 'warn'); return; }
    const row = { task_type: v.task_type, category: v.category, section: v.section, content: v.content, sort_order: v.sort_order, kind: v.kind };
    let tid = init.id;
    if (init.id) {
      const { error: err } = await sb.from('sentence_templates').update(row).eq('id', init.id);
      if (err) { toast(dbHint(err), 'error', 8000); return; }
    } else {
      const { data: ins, error: err } = await sb.from('sentence_templates').insert(row).select('id').single();
      if (err) { toast(dbHint(err), 'error', 8000); return; }
      tid = ins.id;
    }
    if (tplClasses.length && v.classes) {
      const before = new Set(tplOpen.filter((r) => r.template_id === tid).map((r) => r.class_id));
      const want = new Set(v.classes);
      const add = [...want].filter((c) => !before.has(c)).map((c) => ({ class_id: c, template_id: tid }));
      const del = [...before].filter((c) => !want.has(c));
      if (add.length) { const { error: e1 } = await sb.from('class_templates').insert(add); if (e1) toast(dbHint(e1), 'error', 8000); }
      if (del.length) await sb.from('class_templates').delete().eq('template_id', tid).in('class_id', del);
    }
    toast('Đã lưu', 'ok');
    location.hash = link(v.category ? { task: v.task_type, cat: v.category } : { task: v.task_type });
    route();
  };
  document.getElementById('tpl-new').addEventListener('click', () => form({}));
  $app.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => form(all.find((t) => t.id === Number(b.dataset.edit)))));
  $app.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
    const t = all.find((x) => x.id === Number(b.dataset.del));
    const yes = await confirmBox('Xoá mục này?', `<p>Xoá mục <strong>${esc(t.section)}</strong>?</p>`, 'Xoá', 'danger');
    if (!yes) return;
    const { error: err } = await sb.from('sentence_templates').delete().eq('id', t.id);
    if (err) { toast(dbHint(err), 'error'); return; }
    toast('Đã xoá', 'ok');
    route();
  }));
}

// =====================================================================
//  CHẠY
// =====================================================================
async function init() {
  if (!configured) {
    $app.innerHTML = `<div class="card" style="max-width:640px;margin:8vh auto">
      <h1>⚙️ Chưa cấu hình Supabase</h1>
      <p>Mở file <code>js/config.js</code> và dán <strong>Project URL</strong> cùng <strong>Publishable key</strong> của project Supabase vào. Xem hướng dẫn trong <code>README.md</code>.</p></div>`;
    return;
  }
  const { data: { session } } = await sb.auth.getSession();
  await setSession(session);
  sb.auth.onAuthStateChange((_event, sess) => {
    // Không gọi Supabase trực tiếp trong callback (tránh treo) → đẩy sang lượt sau
    setTimeout(async () => {
      const changed = await setSession(sess);
      if (changed) route();
    }, 0);
  });
  window.addEventListener('hashchange', route);
  route();
}

init();
