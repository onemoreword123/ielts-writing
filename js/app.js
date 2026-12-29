import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { SUPABASE_URL, SUPABASE_KEY, SITE_NAME, STUDENT_EMAIL_DOMAIN } from './config.js?v=202612291838';
import {
  CRITERIA, tagLabel, countWords, esc, fmtDuration, fmtDate, fmtBand,
  buildSegments, applyCorrections, aggregateErrors,
  chartBounds, analyzeChart, niceStep, DEGREE_WORDS, analyzeSlice, analyzeCell, isAverageRow,
} from './core.js?v=202612291838';
import { feedbackHTML, feedbackLegendHTML, wireFeedback, cleanPaste } from './feedback.js?v=202612291838';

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
    // Giáo viên: tải sẵn phần giáo viên ở nền để mở trang không phải chờ
    if (state.profile?.role === 'teacher') setTimeout(() => loadTeacher().catch(() => {}), 0);
    else await refreshHasReading();
  }
  return true;
}


// Gợi ý khi CSDL chưa được cập nhật bản mới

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
  if (!state.profile || state.profile.role !== 'teacher') {
    pill.hidden = true;
    return;
  }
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
  document.body.classList.toggle('no-copy', state.profile?.role === 'student');
  if (!state.user || !state.profile) { $topbar.hidden = true; return; }
  $topbar.hidden = false;
  document.getElementById('user-name').textContent =
    state.profile.full_name + (state.profile.role === 'teacher' ? ' (Giáo viên)' : '');
  const links = state.profile.role === 'teacher'
    ? [['#/t/queue', 'Chờ chấm'], ['#/t/live', '🔴 Đang viết'], ['#/t/prompts', 'Đề bài'], ['#/t/samples', 'Bài mẫu'], ['#/templates', 'Mẫu câu'], ['#/t/practice', 'Luyện thêm'], ['#/t/reading', 'Reading'], ['#/t/students', 'Lớp học'], ['#/t/stats', 'Thống kê']]
    : [['#/home', 'Đề bài'], ['#/submissions', 'Bài đã nộp'], ...(state.hasPractice ? [['#/practice', '✏️ Luyện thêm']] : []), ...(state.hasReading ? [['#/reading', '📖 Reading']] : []), ['#/stats', 'Lỗi của tôi']];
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

// =====================================================================
//  CHỐNG SAO CHÉP (chỉ với học sinh): học sinh chỉ copy được bài viết của chính mình
//  (ô viết bài, ô brainstorm, "Bài gốc"). Nội dung giáo viên đăng (đề, mẫu câu, bài mẫu,
//  nhận xét…) thì chặn bôi đen, Ctrl+C / X, chuột phải, kéo thả, in / lưu trang.
//  Không chặn được chụp màn hình: đây là rào cản, không phải bảo mật tuyệt đối.
// =====================================================================
const OWN = 'textarea, input, [contenteditable="true"], .own-writing';
const isStudent = () => state.profile?.role === 'student';
const inOwn = (node) => !!(node && (node.nodeType === 1 ? node : node.parentElement)?.closest(OWN));
// Vùng đang chọn có nằm trọn trong bài của học sinh không
function selectionIsOwn(target) {
  if (target?.closest?.('textarea, input')) return true;
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed) return inOwn(target);
  return inOwn(sel.anchorNode) && inOwn(sel.focusNode);
}
let copyToastAt = 0;
const copyWarn = () => {
  if (Date.now() - copyToastAt < 3000) return;
  copyToastAt = Date.now();
  toast('🔒 Chỉ được sao chép bài viết của chính bạn.', 'warn', 2500);
};
['copy', 'cut'].forEach((ev) => document.addEventListener(ev, (e) => {
  if (!isStudent() || selectionIsOwn(e.target)) return;
  e.preventDefault();
  e.clipboardData?.setData('text/plain', '');
  copyWarn();
}, true));
document.addEventListener('contextmenu', (e) => { if (isStudent() && !inOwn(e.target)) { e.preventDefault(); copyWarn(); } }, true);
document.addEventListener('dragstart', (e) => { if (isStudent() && !inOwn(e.target)) e.preventDefault(); }, true);
document.addEventListener('keydown', (e) => {
  if (!isStudent() || !(e.ctrlKey || e.metaKey)) return;
  const k = e.key.toLowerCase();
  if (['p', 's', 'u'].includes(k) || (k === 'a' && !inOwn(e.target))) { e.preventDefault(); copyWarn(); }
}, true);
window.addEventListener('beforeprint', () => { if (isStudent()) copyWarn(); });

function viewAuth() {
  $app.innerHTML = `
    <div class="auth-wrap">
      <h1>${esc(SITE_NAME)}</h1>
      <p class="sub">Hi, this is OneMoreWord Writing Lab</p>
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
// Phần dành cho giáo viên (chấm bài, đề, lớp, mẫu câu, bài mẫu) nằm ở teacher.js,
// chỉ tải khi giáo viên mở các trang đó → học sinh không phải tải phần này.
const loadTeacher = () => import('./teacher.js?v=202612291838');
const T = (name) => async (ctx) => (await loadTeacher())[name](ctx);
const routes = [
  [/^#\/?$/, 'any', homeRedirect],
  [/^#\/home$/, 'student', viewStudentHome],
  [/^#\/submissions$/, 'student', viewMySubmissions],
  [/^#\/write\/(\d+)$/, 'student', viewWrite],
  [/^#\/result\/(\d+)$/, 'any', viewResult],
  [/^#\/stats$/, 'student', viewMyStats],
  [/^#\/templates$/, 'teacher', T('viewTemplates')],
  [/^#\/t\/queue$/, 'teacher', T('viewQueue')],
  [/^#\/t\/grade\/(\d+)$/, 'teacher', T('viewGrade')],
  [/^#\/t\/prompts$/, 'teacher', T('viewPrompts')],
  [/^#\/t\/prompt\/(new|\d+)$/, 'teacher', T('viewPromptEdit')],
  [/^#\/t\/students$/, 'teacher', T('viewStudents')],
  [/^#\/t\/stats$/, 'teacher', T('viewClassStats')],
  [/^#\/t\/samples$/, 'teacher', T('viewSamples')],
  [/^#\/t\/live$/, 'teacher', T('viewLive')],
  [/^#\/t\/live\/([0-9a-z-]+)$/, 'teacher', T('viewLiveWatch')],
  [/^#\/t\/sample\/(new|\d+)$/, 'teacher', T('viewSampleEdit')],
  [/^#\/sample\/(\d+)$/, 'any', viewSample],
  [/^#\/reading$/, 'student', (ctx) => viewReadingList(ctx, 'reading')],
  [/^#\/practice$/, 'student', (ctx) => viewReadingList(ctx, 'practice')],
  [/^#\/t\/practice$/, 'teacher', T('viewPracticeAdmin')],
  [/^#\/reading\/(\d+)$/, 'any', viewReadingLesson],
  [/^#\/t\/reading$/, 'teacher', T('viewReadingAdmin')],
];

async function route() {
  runCleanups();
  document.body.classList.remove('theme-t2');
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
// =====================================================================
//  BIỂU TƯỢNG DẠNG ĐỀ (line, bar, pie, table, process, map, task 2…)
// =====================================================================
const PT_ICONS = {
  line: ['Biểu đồ đường', '#2563eb', '<path d="M4 20V4M4 20h16"/><path d="M6 16l4-5 3 3 6-7"/>'],
  bar: ['Biểu đồ cột', '#ea580c', '<path d="M4 20h16"/><rect x="5.5" y="11" width="3" height="9" rx=".5"/><rect x="10.5" y="6" width="3" height="14" rx=".5"/><rect x="15.5" y="13" width="3" height="7" rx=".5"/>'],
  dynbar: ['Biểu đồ cột theo năm', '#c2410c', '<path d="M4 20h16"/><rect x="5.5" y="14" width="3" height="6" rx=".5"/><rect x="10.5" y="10" width="3" height="10" rx=".5"/><rect x="15.5" y="6" width="3" height="14" rx=".5"/><path d="M5 9l5-4 4 2 5-4" stroke-dasharray="2 2"/>'],
  pie: ['Biểu đồ tròn', '#9333ea', '<circle cx="12" cy="12" r="8"/><path d="M12 4v8l6.2 5"/>'],
  table: ['Bảng số liệu', '#0d9488', '<rect x="4" y="5" width="16" height="14" rx="1.5"/><path d="M4 10h16M4 14.5h16M10 5v14"/>'],
  process: ['Quy trình', '#16a34a', '<circle cx="6" cy="7" r="2.2"/><circle cx="18" cy="7" r="2.2"/><circle cx="12" cy="17.5" r="2.2"/><path d="M8.4 7h7.2M16.9 9l-3.6 6.4M10.7 15.4L7.1 9"/>'],
  map: ['Bản đồ', '#65a30d', '<path d="M4 6l5-2 6 2 5-2v14l-5 2-6-2-5 2z"/><path d="M9 4v14M15 6v14"/>'],
  mixed: ['Kết hợp nhiều biểu đồ', '#db2777', '<path d="M4 20h7"/><rect x="5" y="13" width="2.2" height="7"/><rect x="8.4" y="10" width="2.2" height="10"/><circle cx="17" cy="8" r="4"/><path d="M17 4v4l3 2.5"/>'],
  essay: ['Task 2 · bài luận', '#1e3a5f', '<rect x="5" y="3.5" width="14" height="17" rx="1.5"/><path d="M8 8h8M8 11.5h8M8 15h5"/>'],
};
function promptKind(p) {
  if (!p) return 'essay';
  if (p.task_type === 'task2') return 'essay';
  const c = (p.category || '').toLowerCase();
  if (c.includes('(dynamic)') && c.includes('bar')) return 'dynbar';
  if (c.includes('line')) return 'line';
  if (c.includes('bar')) return 'bar';
  if (c.includes('pie')) return 'pie';
  if (c.includes('table')) return 'table';
  if (c.includes('process') || c.includes('quy trình')) return 'process';
  if (c.includes('map') || c.includes('bản đồ')) return 'map';
  if (c.includes('mixed')) return 'mixed';
  const ch = p.chart;
  if (ch?.type === 'pie') return 'pie';
  if (ch?.type === 'table') return ch.display === 'bar' ? 'bar' : 'table';
  if (ch?.type === 'line') return ch.display === 'bar' ? 'dynbar' : 'line';
  return 'line';
}
function promptIconHTML(p, size = 'md') {
  const [label, color, svg] = PT_ICONS[promptKind(p)];
  return `<span class="pt-icon ${size}" style="--c:${color}" title="${esc(label)}" aria-label="${esc(label)}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${svg}</svg></span>`;
}

// Khung chào trang chủ học sinh; tháng 12 có tuyết rơi
function studentHeroHTML(subs, pending) {
  const december = new Date().getMonth() === 11;
  const first = (state.profile.full_name || '').trim().split(/\s+/).pop() || 'bạn';
  const lastGraded = subs.find((x) => x.status === 'graded' && x.band_overall != null);
  const flakes = december ? Array.from({ length: 18 }, (_, i) => {
    const size = [10, 14, 8, 18, 12][i % 5];
    return `<span class="flake" style="left:${(i * 53) % 97}%;width:${size}px;height:${size}px;opacity:${[0.95, 0.8, 0.7, 1][i % 4]};${i % 3 === 0 ? 'color:#B6E3C8;' : ''}animation-duration:${7 + (i * 7) % 6}s;animation-delay:-${((i * 1.3) % 9).toFixed(1)}s"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 2v20M3.3 7l17.4 10M3.3 17L20.7 7"/><path d="M9.5 3.5L12 6l2.5-2.5M9.5 20.5L12 18l2.5 2.5"/></svg></span>`;
  }).join('') : '';
  return `
    <section class="hero ${december ? 'snow' : ''}">
      ${december ? `<div class="snowfield" aria-hidden="true">${flakes}</div>` : ''}
      <div class="hero-in">
        <div>
          ${december ? '<span class="hero-tag">Tháng 12 · mùa ôn thi cuối năm</span>' : ''}
          <h1>Chào ${esc(first)}, hôm nay viết gì nhỉ?</h1>
          <p>Đã nộp <a href="#/submissions">${subs.length} bài</a>${pending ? ` · ${pending} bài đang chờ cô chấm` : ''}</p>
        </div>
        <div class="hero-stats">
          ${lastGraded ? `<a class="hero-stat mint" href="#/result/${lastGraded.id}"><small>Band gần nhất</small><b>${fmtBand(lastGraded.band_overall)}</b></a>` : ''}
          <a class="hero-stat" href="#/submissions"><small>Bài đã nộp</small><b>${subs.length}</b></a>
          <a class="hero-stat" href="#/stats"><small>Lỗi của tôi</small><b style="font-size:1rem;margin-top:6px">Xem thống kê →</b></a>
        </div>
      </div>
    </section>`;
}

async function viewStudentHome(ctx) {
  // giáo viên vừa mở / đóng bài Reading → cập nhật thanh menu
  const had = `${state.hasReading}${state.hasPractice}`;
  refreshHasReading().then(() => { if (`${state.hasReading}${state.hasPractice}` !== had && ctx.alive()) renderNav(); });
  const [{ data: prompts, error: e1 }, { data: subs, error: e2 }, samples] = await Promise.all([
    sb.from('prompts').select('id, task_type, category, title, prompt, time_limit_min, min_words, created_at')
      .eq('is_active', true).order('created_at', { ascending: false }),
    sb.from('submissions').select('id, prompt_id, status, band_overall, submitted_at, revision_of, word_count')
      .eq('student_id', state.user.id).order('submitted_at', { ascending: false }),
    fetchAll(() => sb.from('teacher_samples').select('id, prompt_id').order('created_at')).catch(() => []),
  ]);
  if (!ctx.alive()) return;
  if (e1 || e2) throw (e1 || e2);
  const pending = subs.filter((s) => s.status === 'submitted').length;

  $app.innerHTML = `
    ${studentHeroHTML(subs, pending)}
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
`;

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
        <div class="card prompt-card ${p.task_type === 'task2' ? 't2' : ''}">
          <div class="row" style="gap:8px;align-items:center">
            ${promptIconHTML(p)}
            <span class="badge ${p.task_type}">${p.task_type === 'task1' ? 'Task 1' : 'Task 2'}</span>
            ${p.category ? `<span class="badge">${esc(p.category)}</span>` : ''}
            ${mine.length ? `<span class="badge graded" title="Bạn đã nộp đề này">✓ Đã viết</span>` : ''}
          </div>
          <h3>${esc(p.title)}</h3>
          <div class="excerpt">${esc(p.prompt)}</div>
          <div class="small muted">⏱ ${p.time_limit_min} phút · tối thiểu ${p.min_words} từ
            ${mine.length ? ` · đã viết ${mine.length} lần${best ? `, cao nhất ${fmtBand(best)}` : ''}` : ''}</div>
          <div class="row"><a class="btn" href="#/write/${p.id}">${mine.length ? 'Viết lại' : 'Viết bài'}</a>${mine.length ? `<a class="btn ghost" href="#/result/${mine[0].id}">📄 Bài đã nộp${mine.length > 1 ? ' (' + mine.length + ')' : ''}</a>` : ''}${(() => { const sm = samples.filter((x) => x.prompt_id === p.id); return sm.length ? `<a class="btn ghost" href="#/sample/${sm[0].id}">📘 Bài mẫu${sm.length > 1 ? ' (' + sm.length + ')' : ''}</a>` : ''; })()}</div>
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
}

// =====================================================================
//  READING: bài học tương tác (file HTML giáo viên tải lên, lưu trong CSDL).
//  Học sinh chỉ thấy bài giáo viên đã mở cho lớp / cho riêng mình. Bài chỉ tải khi mở.
// =====================================================================
// Hai loại bài học tương tác dùng chung cách hoạt động
const LESSON_KINDS = {
  reading: { icon: '📖', name: 'Reading', list: '#/reading', admin: '#/t/reading', unit: 'bài đọc' },
  practice: { icon: '✏️', name: 'Luyện thêm', list: '#/practice', admin: '#/t/practice', unit: 'bài luyện thêm' },
};
async function refreshHasReading() {
  if (!state.user || state.profile?.role !== 'student') { state.hasReading = false; state.hasPractice = false; return; }
  try {
    // RLS chỉ trả về bài đã mở cho học sinh này
    const { data, error } = await sb.from('reading_lessons').select('id, kind');
    const kinds = new Set(error ? [] : (data || []).map((x) => x.kind || 'reading'));
    state.hasReading = kinds.has('reading');
    state.hasPractice = kinds.has('practice');
  } catch { state.hasReading = false; state.hasPractice = false; }
}

// Giao diện chung cho mọi bài Reading: nền trắng, màu xanh lá của trang, font Mulish, cỡ chữ đồng đều
const READING_THEME = `@import url('https://fonts.googleapis.com/css2?family=Mulish:ital,wght@0,400;0,500;0,600;0,700;0,800;1,400&display=swap');
:root,:root[data-theme]{color-scheme:light!important;
--bg:#ffffff;--ink:#1E4A38;--mut:#557064;--line:#D9EEE0;--card:#F3FAF5;--blue:#DDF3E5;--acc:#2E8B5A;--ok:#2E8B5A;--hl:#BFEBD0;--mint:#5DBE8A}
html,body{background:#fff!important;color:var(--ink)}
body,button,input,select,textarea{font-family:'Mulish',system-ui,-apple-system,'Segoe UI',sans-serif!important}
body{font-size:16px!important;line-height:1.65!important}
header{background:var(--blue)!important;color:var(--ink)!important}
header .kick,header .sub{opacity:1!important;color:var(--mut)!important}
h1{font-size:30px!important;line-height:1.2!important}
h2{font-size:22px!important;line-height:1.3!important}
h3{font-size:17px!important}
h4{font-size:17px!important}
.sub,.big,.sent,.qs,.rule .exs,.passage,.lead,p,li{font-size:16px!important}
.big,.sent,.rule .exs{line-height:2.5!important}
small,.note,.n,.ph .sc,.words,.msg,.fb,.tools button,.toc a,.prog,.stage,.ask,.kick,h3 small{font-size:14px!important}
.sent,.qs{font-weight:700!important;font-style:normal!important}
.qq{font-weight:600}
.grow .ctl .btn,.btn{background:var(--acc)!important;border-color:var(--acc)!important;color:#fff!important}
.rule{border-left-color:var(--mint)!important}
.ph .no,.stage,.passage h4,.vw.open::after,.words button.open::after,.vgrid button.open::after{color:var(--acc)!important}
.vw{border-bottom-color:var(--mint)!important}
.dots i.on,.prog i{background:var(--mint)!important}
.ev.on{background:var(--hl)!important;box-shadow:0 0 0 3px var(--hl)!important;color:var(--ink)!important}
button:focus-visible,[tabindex]:focus-visible{outline-color:var(--mint)!important}`;

// Luyện thêm (Task 2): cùng giao diện nhưng tông tím lavender
const READING_PURPLE = `:root,:root[data-theme]{--ink:#26215C;--mut:#5B5790;--line:#E3E0FB;--card:#F5F4FE;--blue:#EEEDFE;--acc:#534AB7;--ok:#1F8A4C;--hl:#E1DEFB;--mint:#7F77DD}
html,body{color:var(--ink)}
h3 .n,.toc a.done,.toc a:hover{background:#EEEDFE!important;color:#3C3489}
body{font-size:18px!important}
p,li,.sub,.lead,.q .vn,.res,.f div,.w .vi,textarea,input,button{font-size:18px!important}
h1{font-size:34px!important}h2{font-size:24px!important}h3{font-size:19px!important}
small,.note,.time,.toc a,.prog,.kick,.ask,.tool,.w .ex,.w .key,.res .lb,.fc small{font-size:16px!important}
.w .en{font-size:20px!important}.score{font-size:18px!important}
.f div{color:#B42318!important;background:#FFF4F3!important;border-left-color:#E24B4A!important}`;

// Script chèn vào đầu bài học: lưu bài làm theo từng tài khoản, báo điểm, sửa link mục lục, chặn sao chép
function readingShim(prefix, noCopy, purple) {
  return `<script>(function(){
var P=${JSON.stringify(prefix)},S=Storage.prototype,g=S.getItem,s=S.setItem,r=S.removeItem;
var post=function(m){try{m.rl=1;parent.postMessage(m,'*')}catch(e){}};
S.getItem=function(k){return g.call(this,P+k)};
S.setItem=function(k,v){s.call(this,P+k,v);post({t:'state',k:String(k),v:String(v)})};
S.removeItem=function(k){r.call(this,P+k);post({t:'state',k:String(k),v:null})};
document.addEventListener('DOMContentLoaded',function(){var th=document.createElement('style');th.textContent=${JSON.stringify(purple ? READING_THEME + READING_PURPLE : READING_THEME)};document.body.appendChild(th)});
addEventListener('lesson-progress',function(e){post({t:'progress',d:e.detail})});
document.addEventListener('click',function(e){var a=e.target.closest&&e.target.closest('a[href^="#"]');if(!a)return;e.preventDefault();var el=document.getElementById(decodeURIComponent(a.getAttribute('href').slice(1)));if(el)scrollTo({top:el.getBoundingClientRect().top+scrollY-70,behavior:'smooth'})},true);
${noCopy ? `['copy','cut','contextmenu','dragstart'].forEach(function(t){document.addEventListener(t,function(e){e.preventDefault()},true)});
document.addEventListener('DOMContentLoaded',function(){var st=document.createElement('style');st.textContent='*{-webkit-user-select:none;user-select:none}';document.head.appendChild(st)});` : ''}
})();<\/script>`;
}

// Gắn bài học vào khung (iframe cùng nguồn). opts: lessonId, saved (state đã lưu), onState, onProgress
function mountReading(frame, html, { lessonId, saved = {}, noCopy = false, purple = false, onState, onProgress }) {
  const prefix = `rl:${state.user.id}:${lessonId}:`;
  // nạp bài làm đã lưu trên máy chủ (nếu có) để học tiếp trên máy khác
  Object.entries(saved || {}).forEach(([k, v]) => { try { if (v != null) localStorage.setItem(prefix + k, v); } catch { /* bỏ qua */ } });
  const shim = readingShim(prefix, noCopy, purple);
  const doc = /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (m) => m + shim) : shim + html;
  const onMsg = (e) => {
    if (e.source !== frame.contentWindow || !e.data || e.data.rl !== 1) return;
    if (e.data.t === 'state') onState?.(e.data.k, e.data.v);
    else if (e.data.t === 'progress') onProgress?.(e.data.d || {});
  };
  window.addEventListener('message', onMsg);
  onCleanup(() => window.removeEventListener('message', onMsg));
  frame.srcdoc = doc;
}

async function viewReadingList(ctx, kind = 'reading') {
  const K = LESSON_KINDS[kind];
  document.body.classList.toggle('theme-t2', kind === 'practice');
  const [{ data: lessons, error }, { data: prog }] = await Promise.all([
    sb.from('reading_lessons').select('id, title, description, sort_order, created_at').eq('kind', kind).order('sort_order').order('id'),
    sb.from('reading_progress').select('lesson_id, correct, total, updated_at').eq('student_id', state.user.id),
  ]);
  if (!ctx.alive()) return;
  if (error) throw error;
  const pOf = Object.fromEntries((prog || []).map((x) => [x.lesson_id, x]));
  $app.innerHTML = `
    <div class="page-head"><div><h1>${K.icon} ${K.name}</h1><p class="muted">Các ${K.unit} giáo viên đã mở cho bạn. Bài làm được lưu tự động, học tiếp được trên máy khác.</p></div></div>
    ${lessons?.length ? `<div class="reading-list">${lessons.map((l) => {
      const p = pOf[l.id]; const pct = p?.total ? Math.round((p.correct / p.total) * 100) : 0;
      return `<a class="card reading-card" href="#/reading/${l.id}">
        <div class="reading-ico">${K.icon}</div>
        <div class="reading-body"><h3>${esc(l.title || 'Bài học')}</h3>${l.description ? `<p class="muted small">${esc(l.description)}</p>` : ''}
          <div class="reading-prog"><span><i style="width:${pct}%"></i></span><small>${p?.total ? `${p.correct}/${p.total} câu đúng` : 'Chưa làm'}</small></div></div>
        <span class="btn">${p ? 'Học tiếp' : 'Bắt đầu'} →</span></a>`;
    }).join('')}</div>` : `<div class="card empty">Giáo viên chưa mở ${K.unit} nào cho bạn.</div>`}`;
}

async function viewReadingLesson(ctx) {
  const id = Number(ctx.params[0]);
  const isTeacher = state.profile.role === 'teacher';
  const [{ data: l, error }, prog] = await Promise.all([
    sb.from('reading_lessons').select('id, title, html, kind').eq('id', id).maybeSingle(),
    isTeacher ? Promise.resolve({ data: null }) : sb.from('reading_progress').select('state, correct, total').eq('student_id', state.user.id).eq('lesson_id', id).maybeSingle(),
  ]);
  if (!ctx.alive()) return;
  if (error) throw error;
  if (!l) { renderError('Không mở được bài này (có thể giáo viên đã đóng bài).'); return; }
  document.body.classList.toggle('theme-t2', l.kind === 'practice');
  $app.innerHTML = `
    <div class="reading-top"><a class="btn ghost small" href="${(LESSON_KINDS[l.kind] || LESSON_KINDS.reading)[isTeacher ? 'admin' : 'list']}">← Danh sách bài</a>
      <strong>${esc(l.title)}</strong>${isTeacher ? '<span class="badge">Xem thử: bài làm của giáo viên không được lưu</span>' : '<span class="small muted" id="rl-save"></span>'}</div>
    <iframe class="reading-frame" id="rl-frame" title="${esc(l.title)}"></iframe>`;
  const frame = document.getElementById('rl-frame');
  if (isTeacher) { mountReading(frame, l.html, { lessonId: id, purple: l.kind === 'practice' }); return; }
  const st = { ...(prog.data?.state || {}) };
  let correct = prog.data?.correct || 0, total = prog.data?.total || 0, timer = null, dirty = false;
  const label = document.getElementById('rl-save');
  const save = async () => {
    timer = null; if (!dirty) return; dirty = false;
    const { error: e } = await sb.from('reading_progress').upsert({ student_id: state.user.id, lesson_id: id, state: st, correct, total, updated_at: new Date().toISOString() });
    if (label?.isConnected) label.textContent = e ? '⚠️ Chưa lưu được, sẽ thử lại' : '✓ Đã lưu';
    if (e) { dirty = true; timer = setTimeout(save, 8000); }
  };
  const queue = () => { dirty = true; if (label) label.textContent = 'Đang lưu…'; if (!timer) timer = setTimeout(save, 1500); };
  onCleanup(() => { if (timer) { clearTimeout(timer); save(); } });
  mountReading(frame, l.html, {
    lessonId: id, saved: st, noCopy: true, purple: l.kind === 'practice',
    onState: (k, v) => { if (v == null) delete st[k]; else st[k] = v; queue(); },
    onProgress: (d) => { const c = Number(d.correct) || 0, t = Number(d.total) || 0; if (c !== correct || t !== total) { correct = c; total = t; queue(); } },
  });
}

// ---------- Học sinh: trang "Bài đã nộp" ----------
async function viewMySubmissions(ctx) {
  const [{ data: subs, error }, prompts] = await Promise.all([
    sb.from('submissions').select('id, prompt_id, status, band_overall, submitted_at, revision_of, word_count')
      .eq('student_id', state.user.id).order('submitted_at', { ascending: false }),
    fetchAll(() => sb.from('prompts').select('id, task_type, category, title, chart')),
  ]);
  if (!ctx.alive()) return;
  if (error) throw error;
  const pOf = Object.fromEntries(prompts.map((p) => [p.id, p]));
  const pending = subs.filter((s) => s.status === 'submitted').length;
  const graded = subs.filter((s) => s.status === 'graded');
  const avg = graded.length ? graded.reduce((a, s) => a + (Number(s.band_overall) || 0), 0) / graded.length : 0;
  $app.innerHTML = `
    <div class="page-head"><div><h1>📄 Bài đã nộp</h1>
      <p class="muted">${subs.length} bài · ${graded.length} đã chấm${pending ? ` · ${pending} đang chờ chấm` : ''}${graded.length ? ` · band trung bình ${fmtBand(Math.round(avg * 2) / 2)}` : ''}</p></div>
      <a class="btn ghost" href="#/home">← Đề bài</a></div>
    <div class="row filter-bar">
      <div class="tabs" id="stabs" style="margin:0">
        <button class="active" data-f="all">Tất cả</button><button data-f="task1">Task 1</button><button data-f="task2">Task 2</button>
      </div>
      <select id="sstatus" class="filter-select"><option value="">Mọi trạng thái</option><option value="graded">Đã chấm</option><option value="submitted">Chờ chấm</option></select>
      <input type="search" id="ssearch" class="filter-search" placeholder="🔎 Tìm theo tên đề…">
    </div>
    <div class="card" id="slist"></div>`;
  let f = 'all';
  const render = () => {
    const q = document.getElementById('ssearch').value.trim().toLowerCase();
    const st = document.getElementById('sstatus').value;
    const list = subs.filter((s) => { const p = pOf[s.prompt_id] || {}; return (f === 'all' || p.task_type === f) && (!st || s.status === st) && (!q || (p.title || '').toLowerCase().includes(q)); });
    document.getElementById('slist').innerHTML = list.length ? `
      <table class="list"><thead><tr><th>Ngày nộp</th><th>Đề</th><th>Số từ</th><th>Trạng thái</th><th>Band</th><th></th></tr></thead>
      <tbody>${list.map((s) => { const p = pOf[s.prompt_id]; return `
        <tr class="clickable" data-href="#/result/${s.id}">
          <td style="white-space:nowrap">${fmtDate(s.submitted_at)}</td>
          <td><div class="row" style="gap:8px;align-items:center;flex-wrap:nowrap">${promptIconHTML(p, 'sm')}<span>${esc(p?.title || 'Đề đã ẩn')}${s.revision_of ? ' <span class="badge">Bài viết lại</span>' : ''}</span></div></td>
          <td>${s.word_count}</td>
          <td>${s.status === 'graded' ? '<span class="badge graded">Đã chấm</span>' : '<span class="badge submitted">Chờ chấm</span>'}</td>
          <td><strong>${fmtBand(s.band_overall)}</strong></td>
          <td style="white-space:nowrap">${p ? `<a class="btn ghost small" href="#/write/${p.id}" data-stop>Viết lại</a>` : ''}</td>
        </tr>`; }).join('')}</tbody></table>`
      : `<div class="empty">${subs.length ? 'Không có bài nào khớp bộ lọc.' : 'Bạn chưa nộp bài nào. <a href="#/home">Chọn một đề để viết →</a>'}</div>`;
    $app.querySelectorAll('tr[data-href]').forEach((tr) => tr.addEventListener('click', (e) => { if (!e.target.closest('[data-stop]')) location.hash = tr.dataset.href; }));
  };
  render();
  document.getElementById('sstatus').addEventListener('change', render);
  document.getElementById('ssearch').addEventListener('input', render);
  document.querySelectorAll('#stabs button').forEach((b) => b.addEventListener('click', () => {
    document.querySelectorAll('#stabs button').forEach((x) => x.classList.toggle('active', x === b));
    f = b.dataset.f; render();
  }));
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
  multiply: 'Gấp nhiều lần', overtake: 'Vượt qua', body1: 'Body 1', body2: 'Body 2',
};
const STATIC_CATS = ['Pie chart', 'Bar chart', 'Table', 'Mixed charts', 'Static'];
const isPie = (c) => !!(c && c.type === 'pie');
const isTable = (c) => !!(c && c.type === 'table');
const isStaticChart = (c) => isPie(c) || isTable(c);
const DYNAMIC_CATS = ['Line graph', 'Bar chart', 'Bar chart (Dynamic)', 'Table', 'Table (Dynamic)', 'Mixed charts', 'Dynamic'];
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
  if (chart.display !== 'bar') [...ticks].sort((a, c) => a - c).forEach((v, i, arr) => {
    if (i > 0 && x(v) - x(arr[i - 1]) < 28) return;
    g += `<text x="${x(v)}" y="${H - B + 18}" font-size="11.5" text-anchor="middle" fill="#555">${v}</text>`;
  });
  g += `<line x1="${L}" x2="${L}" y1="${T}" y2="${H - B}" stroke="#888"/><line x1="${L}" x2="${W - R}" y1="${H - B}" y2="${H - B}" stroke="#888"/>`;
  if (chart.display !== 'bar' && NOW_YEAR > b.xMin && NOW_YEAR < b.xMax) {
    g += `<rect x="${x(NOW_YEAR)}" y="${T}" width="${x(b.xMax) - x(NOW_YEAR)}" height="${H - B - T}" fill="#fff7ed" opacity=".55"/>`;
    g += `<line x1="${x(NOW_YEAR)}" x2="${x(NOW_YEAR)}" y1="${T}" y2="${H - B}" stroke="#f59e0b" stroke-dasharray="4 4"/>`;
    g += `<text x="${x(NOW_YEAR) + 5}" y="${T + 13}" font-size="10.5" fill="#b45309">dự đoán →</text>`;
  }
  if (chart.display === 'bar') return dynBarSVG(chart, { interactive, b, segments, points, g, W, H, L, R, T, B, xs, y });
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

// ---------- Biểu đồ cột theo thời gian (dynamic bar): cột nhóm theo năm ----------
// Bấm vào CỘT = như bấm điểm (đầu, cuối, đỉnh, đáy); bấm vào ĐƯỜNG XU HƯỚNG mờ nối các cột cùng màu = tăng / giảm / ổn định
function dynBarSVG(chart, { interactive, b, segments, points, g, W, H, L, R, T, B, xs, y }) {
  const n = chart.series.length;
  const slot = (W - L - R) / xs.length;
  const barW = Math.min(30, (slot * 0.78) / n);
  const cx = (si, xv) => L + slot * (xs.indexOf(xv) + 0.5) + (si - (n - 1) / 2) * barW;
  const base = y(b.yMin);
  xs.forEach((xv) => { g += `<text x="${L + slot * (xs.indexOf(xv) + 0.5)}" y="${H - B + 18}" font-size="11.5" text-anchor="middle" fill="#555">${xv}</text>`; });
  // thứ tự vẽ: vùng bấm xu hướng (dưới) → cột (bấm được, nằm trên) → nét đứt xu hướng (chỉ để nhìn)
  let hits = '', lines = '';
  if (interactive) {
    segments.forEach((sg, i) => {
      const c = chart.series[sg.series].color;
      const [x1, x2] = [cx(sg.series, sg.x1), cx(sg.series, sg.x2)];
      hits += `<line class="seg-hit" data-seg="${i}" x1="${x1}" y1="${y(sg.y1)}" x2="${x2}" y2="${y(sg.y2)}" stroke="transparent" stroke-width="14"><title>Bấm để xem xu hướng (tăng / giảm)</title></line>`;
      lines += `<line class="seg trend-line" data-seg="${i}" x1="${x1}" y1="${y(sg.y1)}" x2="${x2}" y2="${y(sg.y2)}" stroke="${c}" stroke-width="2" stroke-dasharray="5 4"/>`;
    });
  }
  g += hits;
  points.forEach((pt, i) => {
    const c = chart.series[pt.series].color;
    const top = y(pt.y);
    g += `<rect class="pt bar-pt" data-pt="${i}" x="${cx(pt.series, pt.x) - barW / 2 + 0.5}" y="${top}" width="${barW - 1}" height="${Math.max(1, base - top)}" fill="${c}"><title>${esc(chart.series[pt.series].name)} · ${pt.x}: ${fmtVal(pt.y, chart.unit)}</title></rect>`;
  });
  g += lines;
  const legend = `<div class="chart-legend">${chart.series.map((s) => `<span><i style="background:${s.color};height:12px"></i>${esc(s.name)}</span>`).join('')}</div>`;
  return `<svg class="chart line-chart dyn-bar ${interactive ? 'interactive' : ''}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(chart.title || 'Biểu đồ cột')}">${g}</svg>${legend}${interactive ? '<div class="small muted" style="margin-top:2px">Đường nét đứt nối các cột cùng màu là <b>đường xu hướng</b>: bấm vào để xem tăng / giảm.</div>' : ''}`;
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
const fmtCell = (v, chart) => {
  const n = Number(v);
  // số lớn (vd 11,800,000): thêm dấu phẩy ngăn cách hàng nghìn
  if (Math.abs(n) >= 10000 && Number.isInteger(n)) return n.toLocaleString('en-US');
  return chart.decimals === null || chart.decimals === undefined ? String(+n.toFixed(2)) : n.toFixed(chart.decimals);
};
const pctSuffix = (chart) => (chart.unit === '%' ? '%' : '');
function tableChartHTML(chart, opts = {}) {
  if (chart.display === 'bar') return barChartSVG(chart, opts);
  const { interactive = false } = opts;
  return `<div class="data-tables ${interactive ? 'interactive' : ''}">${chart.series.map((t, ti) => `
    ${t.name ? `<div class="dt-title">${esc(t.name)}</div>` : ''}
    <table class="dt">
      <thead><tr><th>${esc(chart.rowLabel || 'Country')}</th>${t.columns.map((c) => `<th>${esc(c)}</th>`).join('')}${(t.extraCols || []).map((c) => `<th>${esc(c.name)}</th>`).join('')}</tr></thead>
      <tbody>${t.rows.map((r, ri) => `<tr class="${isAverageRow(r.name) ? 'avg' : ''}"><td class="rh">${esc(r.name)}</td>${r.values.map((v, ci) =>
        `<td class="cell" data-cell="${ti}:${ri}:${ci}" title="${esc(`${r.name} · ${t.columns[ci]}: ${fmtCell(v, chart)}${pctSuffix(chart) || ' ' + (chart.unit || '')}`)}">${fmtCell(v, chart)}${pctSuffix(chart)}</td>`).join('')}${(t.extraCols || []).map((c) => `<td class="extra">${esc(c.values?.[ri] ?? '')}</td>`).join('')}</tr>`).join('')}</tbody>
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
    const amt = `${fmtCell(+Math.abs(d).toFixed(dd), chart)}${chart.unit === '%' ? ' điểm %' : chart.unit ? ' ' + esc(chart.unit) : ''}`;
    return `${who}${d > 0 ? 'cao hơn' : 'thấp hơn'} ${amt}`;
  };
  // Tên ngắn cho bảng khác: lấy phần chữ khác biệt (vd "part-time")
  const shortName = (other) => {
    const mine = new Set(t.name.toLowerCase().split(/\s+/));
    const w = other.split(/\s+/).filter((x) => !mine.has(x.toLowerCase()));
    const label = w.join(' ') || (other.length > 30 ? other.slice(0, 28) + '…' : other);
    return label.charAt(0).toUpperCase() + label.slice(1);
  };
  // Bảng theo thời gian (vd 2010 → 2014): xu hướng của hàng từ cột đầu đến cột cuối
  let trend = null;
  if (chart.dynamic && row.values.length > 1) {
    const v0 = Number(row.values[0]), v1 = Number(row.values[row.values.length - 1]);
    const pct = v0 ? ((v1 - v0) / Math.abs(v0)) * 100 : 0;
    trend = { tk: Math.abs(pct) < 1 ? 'stable' : v1 > v0 ? 'rise' : 'fall', d: v1 - v0, pct, from: t.columns[0], to: t.columns[t.columns.length - 1] };
  }
  const kinds = [...(trend ? [trend.tk] : []), 'single', 'rank', 'compare', 'similar', ...(trend ? ['body1', 'body2'] : [])].filter((k) => tplByKind[k]);
  const hasNear = a.nearCols.length || a.nearRows.length;
  const def = kind || (trend && tplByKind[trend.tk] ? trend.tk : hasNear ? 'similar' : (a.isTop || a.isBottom) ? 'rank' : 'compare');
  const cur = kinds.includes(def) ? def : kinds[0];
  const cw = chart.display === 'bar' ? 'nhóm' : 'cột';
  const badge = a.isAvg ? '<span class="trend-badge none">Mức trung bình</span>'
    : a.isTop ? `<span class="trend-badge peak">🥇 Cao nhất ${cw} ${esc(col)}</span>`
      : a.isBottom ? `<span class="trend-badge trough">Thấp nhất ${cw} ${esc(col)}</span>`
        : `<span class="trend-badge none">Xếp ${a.rank}/${a.total} ${cw} ${esc(col)}</span>`;
  return `
    <div class="panel-head">${badge} <strong>${esc(row.name)}</strong> <span class="muted">${esc(col)}: <b>${f(a.value)}${chart.unit === '%' ? '' : u}</b></span></div>
    ${t.name && chart.series.length > 1 ? `<div class="small muted" style="margin:-4px 0 6px">${esc(t.name)}</div>` : ''}
    ${trend ? `<div class="degree-hint">${trend.tk === 'rise' ? '📈 Tăng' : trend.tk === 'fall' ? '📉 Giảm' : '➖ Gần như không đổi'} từ ${esc(trend.from)} đến ${esc(trend.to)}: <b>${f(row.values[0])} → ${f(row.values[row.values.length - 1])}</b> (${trend.d >= 0 ? '+' : '−'}${fmtCell(+Math.abs(trend.d).toFixed(2), chart)}${chart.unit === '%' ? ' điểm %' : u}${t.extraCols?.length ? '' : `, ${trend.pct >= 0 ? '+' : '−'}${Math.abs(trend.pct).toFixed(1)}%`})</div>` : ''}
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
  // Biểu đồ tròn theo thời gian (vd 2000 → 2016): thay đổi của cùng nhóm giữa các năm
  let trend = null;
  if (chart.dynamic && chart.series.length > 1) {
    const vals = chart.series.map((se) => Number(se.values[ci]) || 0);
    const d = +(vals[vals.length - 1] - vals[0]).toFixed(2);
    const ad = Math.abs(d);
    const tk = ad < 1 ? 'stable' : d > 0 ? 'rise' : 'fall';
    const deg = tk === 'stable' ? '' : ad >= 10 ? 'sharp' : ad >= 6 ? 'significant' : ad >= 3 ? 'moderate' : 'slight';
    const r = vals[0] ? vals[vals.length - 1] / vals[0] : 0;
    // 3 năm trở lên: có đổi chiều không (tăng rồi giảm / giảm rồi tăng)
    const steps = vals.slice(1).map((v, i) => Math.sign(+(v - vals[i]).toFixed(2))).filter((x) => x !== 0);
    const turn = steps.length > 1 && steps.some((x) => x !== steps[0])
      ? (steps[0] > 0 ? `Tăng rồi giảm: cao nhất năm ${chart.series[vals.indexOf(Math.max(...vals))].name} (${fmtVal(Math.max(...vals), chart.unit || '')})`
        : `Giảm rồi tăng: thấp nhất năm ${chart.series[vals.indexOf(Math.min(...vals))].name} (${fmtVal(Math.min(...vals), chart.unit || '')})`) : '';
    trend = { tk, deg, d, vals, r, turn };
  }
  const kinds = [...(trend ? [trend.tk] : []), ...(trend && (trend.r >= 1.8 || (trend.r && trend.r <= 0.56)) ? ['multiply'] : []), ...(trend?.turn ? ['phases', trend.turn.startsWith('Tăng') ? 'peak' : 'trough'] : []), 'single', 'rank', 'compare', ...(trend ? ['overtake'] : []), 'similar'].filter((k) => tplByKind[k]);
  const def = kind || (trend ? trend.tk : a.isTop || a.isBottom ? 'rank' : (a.near.length || a.nearAcross.length) ? 'similar' : 'single');
  const cur = kinds.includes(def) ? def : kinds[0];
  const trendBox = trend ? (() => {
    const arrow = { rise: '↑', fall: '↓', stable: '→' }[trend.tk];
    const dw = DEGREE_WORDS[trend.tk]?.[trend.deg];
    const pts = `${trend.d > 0 ? '+' : ''}${trend.d}${unit === '%' ? ' điểm %' : unit ? ' ' + esc(unit) : ''}`;
    const times = trend.r >= 1.8 ? ` · gấp ${+trend.r.toFixed(1)} lần` : trend.r && trend.r <= 0.56 ? ` · còn khoảng 1/${+(1 / trend.r).toFixed(1)}` : '';
    return `<div class="data-chips trend-chips"><span class="trend-badge ${trend.tk}">${arrow} ${dw ? dw.vi : KIND_LABELS[trend.tk]}</span>
      ${chart.series.map((se, i) => `<span>${esc(se.name)}: <b>${fmtVal(trend.vals[i], unit)}</b></span>`).join('<span class="arrow">→</span>')}
      <span>Thay đổi: <b>${pts}</b>${times}</span></div>
      ${trend.turn ? `<div class="degree-hint">↕ ${esc(trend.turn)} → dùng thêm mẫu câu <b>Hai giai đoạn & bước ngoặt</b> / <b>Đạt đỉnh</b>.</div>` : ''}
      ${dw ? `<div class="degree-hint">Từ gợi ý cho mức độ này (cả giai đoạn): <b>${esc(dw.words)}</b></div>` : ''}`;
  })() : '';
  const ratioTxt = (r) => (r >= 1.8 ? ` (≈ ${(+r.toFixed(1))} lần)` : r && r <= 0.56 ? ` (≈ 1/${(+(1 / r).toFixed(1))})` : '');
  return `
    <div class="panel-head"><span class="trend-badge ${a.isTop ? 'peak' : a.isBottom ? 'trough' : 'none'}">${a.isTop ? '🥇 Cao nhất' : a.isBottom ? 'Thấp nhất' : `Xếp ${ordinalVi(a.rank)}`}</span>
      <strong>${esc(pieName)}</strong> <span class="muted">${esc(cat)}: <b>${fmtVal(a.value, unit)}</b></span></div>
    ${trendBox}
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
  document.dispatchEvent(new CustomEvent('pv-change'));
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
  // Xếp hạng các đối tượng tại cùng mốc thời gian + thay đổi thứ hạng so với mốc trước
  const rankAt = (xv) => chart.series.map((se, si) => ({ si, name: se.name, v: se.points.find((q) => q[0] === xv)?.[1] }))
    .filter((r) => r.v !== undefined).sort((a, b2) => b2.v - a.v);
  const now = rankAt(pt.x);
  const xsAll = [...new Set(chart.series.flatMap((se) => se.points.map((q) => q[0])))].sort((a, b2) => a - b2);
  const prevX = xsAll[xsAll.indexOf(pt.x) - 1];
  const myRank = now.findIndex((r) => r.si === pt.series) + 1;
  const prevRank = prevX !== undefined ? rankAt(prevX).findIndex((r) => r.si === pt.series) + 1 : 0;
  const rankChange = prevRank && myRank && prevRank !== myRank
    ? `<div class="degree-hint">${myRank < prevRank ? '⬆️' : '⬇️'} ${esc(name)}: từ hạng ${prevRank} (${prevX}) ${myRank < prevRank ? 'lên' : 'xuống'} hạng ${myRank} (${pt.x})${myRank === 1 ? ': <b>vươn lên dẫn đầu</b> (overtook)' : ''}</div>` : '';
  const rankBox = now.length > 1 ? `
    <div class="data-chips"><span>Xếp hạng năm ${pt.x}:</span>${now.map((r, i) => `<span${r.si === pt.series ? ' class="me"' : ''}>${i + 1}. ${esc(r.name)} <b>${fmtVal(r.v, unit)}</b></span>`).join('')}</div>
    ${rankChange}
    <details class="rank-tpl" ${k ? '' : 'open'}><summary>📊 Mẫu câu xếp hạng</summary>${tpl('rank')}</details>` : '';
  return `
    <div class="panel-head"><span class="trend-badge ${k || 'none'}">${k ? KIND_LABELS[k] : 'Điểm số liệu'}</span>
      <strong>${esc(name)}</strong> <span class="muted">${pt.x}: <b>${fmtVal(pt.y, unit)}</b></span></div>
    ${k ? '' : '<p class="small muted">Điểm này nằm giữa xu hướng. Bấm vào đoạn hai bên để xem mẫu câu tăng / giảm / ổn định.</p>'}
    ${pt.x > NOW_YEAR ? futureBox() : ''}
    ${k ? tpl(k) : ''}
    ${rankBox}`;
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
    // Thay nội dung (dùng cho xem trực tiếp). width: cố định bề rộng để nét vẽ khớp với máy bên kia
    set(bs, { width } = {}) {
      if (width) inner.style.width = width + 'px';
      const html = bs?.html ? cleanPaste(String(bs.html)) : '';
      if (ed.innerHTML !== html) ed.innerHTML = html;
      ink.length = 0;
      (Array.isArray(bs?.ink) ? bs.ink : []).forEach((st) => { if (st && Array.isArray(st.p)) ink.push({ c: String(st.c || '#1f2937').slice(0, 9), p: st.p.map(Number), ...(st.e ? { e: 1 } : {}) }); });
      size();
    },
  };
}
// Xem lại (chỉ đọc) — cho học sinh xem lại & giáo viên khi chấm
function brainstormViewHTML(bs) {
  if (!bsHasContent(bs)) return '';
  return `
    <details class="card bs-view-card" style="margin-top:16px">
      <summary><strong>🧠 Brainstorming space</strong></summary>
      <div class="bs-wrap ro"><div class="bs-inner" style="width:${Math.max(200, Number(bs.w) || 600)}px;min-height:${Math.max(60, Number(bs.h) || 150)}px">
        <div class="bs-ed own-writing">${cleanPaste(String(bs.html || ''))}</div><canvas class="bs-ink"></canvas></div></div>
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
// =====================================================================
//  Ô VIẾT BÀI CÓ ĐỊNH DẠNG (in đậm, nghiêng, gạch chân, màu chữ, gạch đầu dòng)
//  Bản chữ thường (đếm từ, chấm bài, thống kê) vẫn lấy từ phần chữ của ô.
// =====================================================================
const RT_TAGS = { B: 'b', STRONG: 'b', I: 'i', EM: 'i', U: 'u', S: 's', STRIKE: 's', DEL: 's', DIV: 'div', P: 'div', BR: 'br', UL: 'ul', OL: 'ol', LI: 'li', SPAN: 'span', FONT: 'span' };
const RT_COLOR = /^(#[0-9a-f]{3,8}|rgb\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*\))$/i;
// Lọc HTML: chỉ giữ thẻ định dạng an toàn, giữ nguyên chữ (để vị trí chữ hai bên khớp nhau)
function richClean(html) {
  const src = new DOMParser().parseFromString(`<body>${html || ''}</body>`, 'text/html').body;
  const out = document.createElement('div');
  const walk = (from, to) => from.childNodes.forEach((n) => {
    if (n.nodeType === 3) { to.appendChild(document.createTextNode(n.nodeValue)); return; }
    if (n.nodeType !== 1) return;
    const t = RT_TAGS[n.nodeName];
    if (!t) { if (!/^(SCRIPT|STYLE|IFRAME|OBJECT|EMBED|IMG|SVG|MATH|TEMPLATE|NOSCRIPT)$/i.test(n.nodeName)) walk(n, to); return; }
    if (t === 'span') {
      const c = String(n.style?.color || n.getAttribute('color') || '').trim();
      if (!RT_COLOR.test(c)) { walk(n, to); return; }
      const el = document.createElement('span'); el.style.color = c; walk(n, el); to.appendChild(el); return;
    }
    const el = document.createElement(t);
    if (t !== 'br') walk(n, el);
    to.appendChild(el);
  });
  walk(src, out);
  return out.innerHTML;
}
const richNoColor = (html) => richClean(html).replace(/<span style="color:[^"]*">/g, '<span>');
const richPlain = (el) => (el.innerText || '').replace(/ /g, ' ').replace(/\n{3,}/g, '\n\n').trim();
function flatText(el) {
  let out = '';
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  while (w.nextNode()) out += w.currentNode.nodeValue;
  return out.replace(/ /g, ' ');
}
const skeleton = (el) => el.innerHTML.replace(/>[^<]*</g, '><').replace(/^[^<]*/, '').replace(/[^>]*$/, '');
const plainToRich = (t) => (t ? String(t).split('\n').map((l) => `<div>${l ? esc(l) : '<br>'}</div>`).join('') : '');
// Vị trí con trỏ tính theo số ký tự chữ (bỏ qua thẻ)
function caretFlat(el) {
  const sel = window.getSelection();
  if (!sel.rangeCount || !el.contains(sel.anchorNode)) return null;
  const r = sel.getRangeAt(0);
  const pre = document.createRange(); pre.selectNodeContents(el); pre.setEnd(r.startContainer, r.startOffset);
  const a = pre.toString().length;
  pre.setEnd(r.endContainer, r.endOffset);
  return [a, pre.toString().length];
}
function flatToPoint(el, off) {
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let acc = 0, last = null;
  while (w.nextNode()) {
    const n = w.currentNode, L = n.nodeValue.length;
    if (off <= acc + L) return [n, off - acc];
    acc += L; last = n;
  }
  return last ? [last, last.nodeValue.length] : [el, el.childNodes.length];
}
function setCaretFlat(el, c) {
  if (!c) return;
  const r = document.createRange();
  r.setStart(...flatToPoint(el, c[0])); r.setEnd(...flatToPoint(el, c[1]));
  const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(r);
}
// Áp một chỗ sửa chữ (tính theo vị trí ký tự) vào ô có định dạng, giữ định dạng xung quanh
function richSpliceAt(el, { from = 0, old = '', text = '', ctx: before = '' }) {
  const v = flatText(el);
  old = String(old); text = String(text); before = String(before);
  let pos = -1;
  if (v.substr(from, old.length) === old && v.slice(Math.max(0, from - before.length), from) === before) pos = from;
  else {
    const needle = before + old;
    if (!needle) pos = Math.min(from, v.length);
    else {
      let bestD = Infinity;
      for (let i = v.indexOf(needle); i >= 0; i = v.indexOf(needle, i + 1)) {
        const at = i + before.length;
        if (Math.abs(at - from) < bestD) { bestD = Math.abs(at - from); pos = at; }
      }
    }
  }
  if (pos < 0) return false;
  const focused = document.activeElement === el;
  const c = focused ? caretFlat(el) : null;
  const r = document.createRange();
  r.setStart(...flatToPoint(el, pos)); r.setEnd(...flatToPoint(el, pos + old.length));
  r.deleteContents();
  if (text) {
    if (r.startContainer === el && !el.childNodes.length) el.appendChild(document.createTextNode(text));
    else r.insertNode(document.createTextNode(text));
  }
  el.normalize();
  if (c) {
    const delta = text.length - old.length;
    const adj = (x) => (x <= pos ? x : x >= pos + old.length ? x + delta : pos + text.length);
    setCaretFlat(el, [adj(c[0]), adj(c[1])]);
  }
  return true;
}
const RT_COLORS = [['#111827', 'Đen'], ['#dc2626', 'Đỏ'], ['#2563eb', 'Xanh dương'], ['#16a34a', 'Xanh lá']];
function richToolbarHTML() {
  return `
    <button type="button" data-rt="bold" title="In đậm (Ctrl+B)"><b>B</b></button>
    <button type="button" data-rt="italic" title="In nghiêng (Ctrl+I)"><i>I</i></button>
    <button type="button" data-rt="underline" title="Gạch chân (Ctrl+U)"><u>U</u></button>
    <span class="bs-sep"></span>
    ${RT_COLORS.map(([c, n]) => `<button type="button" class="bs-color" data-rtc="${c}" title="Chữ ${n}" style="--c:${c}"></button>`).join('')}
    <span class="bs-sep"></span>
    <button type="button" data-rt="insertUnorderedList" title="Gạch đầu dòng">• Gạch đầu dòng</button>
    <button type="button" data-rt="removeFormat" title="Xoá định dạng">⌫</button>`;
}
// getEditor(): ô đang được chọn (ô cuối cùng người dùng bấm vào)
function bindRichToolbar(bar, getEditor) {
  bar.querySelectorAll('[data-rt],[data-rtc]').forEach((b) => {
    b.addEventListener('mousedown', (e) => e.preventDefault());
    b.addEventListener('click', () => {
      const ed = getEditor();
      if (!ed || ed.contentEditable !== 'true') return;
      if (document.activeElement !== ed) ed.focus();
      document.execCommand('styleWithCSS', false, false);
      if (b.dataset.rtc) document.execCommand('foreColor', false, b.dataset.rtc);
      else document.execCommand(b.dataset.rt, false, null);
    });
  });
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
    let tl = byKey[d.key] || [];
    // Body 1 / Body 2: đưa mẫu riêng của phần đó lên đầu, ẩn mẫu của phần kia
    const bk = d.key === 'body' ? (/2/.test(d.label) ? 'body2' : 'body1') : '';
    if (bk) tl = [...tl.filter((t) => t.kind === bk), ...tl.filter((t) => t.kind !== 'body1' && t.kind !== 'body2')];
    return `
      <div class="g-part" data-part="${d.key}">
        <div class="g-head"><strong>${d.label}</strong><span class="g-wc small muted"></span><span class="spacer"></span>
          ${tl.length ? `<button type="button" class="btn ghost small g-tip" data-gi="${i}">💡 Mẫu câu</button>` : ''}</div>
        ${tl.length ? `<div class="g-tpl" data-gp="${i}" hidden>
          ${tl.length > 1 ? `<div class="g-chips">${tl.map((t, j) => `<button type="button" class="chip-btn ${j ? '' : 'active'}" data-gt="${j}">${esc(t.section)}</button>`).join('')}</div>` : ''}
          ${tl.map((t, j) => `<div class="tpl-lines" data-gtc="${j}" ${j ? 'hidden' : ''}>${templateLinesHTML(t.content)}</div>`).join('')}
        </div>` : ''}
        <div class="g-ed essay-rich" data-field="${i}" contenteditable="false" spellcheck="false" data-ph="${esc(d.ph)}" style="min-height:${(d.rows * 1.8).toFixed(1)}em"></div>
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
  document.body.classList.toggle('theme-t2', p.task_type === 'task2');

  let initialText = '';
  if (rev) {
    const { data: orig } = await sb.from('submissions').select('id, content, prompt_id').eq('id', rev).maybeSingle();
    if (!ctx.alive()) return;
    if (orig && orig.prompt_id === promptId) initialText = orig.content; else rev = null;
  }

  const [pasteRes, tplRes, clsRes, prevRes] = await Promise.all([
    fetchPasteSetting(),
    sb.from('sentence_templates').select('*').eq('task_type', p.task_type).order('sort_order'),
    state.profile?.class_id ? sb.from('classes').select('*').eq('id', state.profile.class_id).maybeSingle() : Promise.resolve({ data: null }),
    state.profile?.role === 'student'
      ? sb.from('submissions').select('id, status, band_overall, submitted_at, word_count').eq('student_id', state.user.id).eq('prompt_id', promptId).order('submitted_at', { ascending: false })
      : Promise.resolve({ data: [] }),
  ]);
  if (!ctx.alive()) return;
  const prevSubs = prevRes?.data || [];
  const qg = ctx.query.get('guided');
  const guided = qg === '1' ? true : qg === '0' ? false : !!clsRes?.data?.guided_mode;
  let pasteUntil = pasteRes.until;
  const pasteAllowed = () => pasteUntil > Date.now();
  const chartIsPie = hasChart(p) && isStaticChart(p.chart);
  const pieDyn = hasChart(p) && isPie(p.chart) && (p.chart.dynamic || /dynamic/i.test(p.category || ''));
  // Bảng theo thời gian (vd 2010, 2012, 2014): dùng cả mẫu Dynamic (tăng / giảm) lẫn mẫu Static (so sánh, xếp hạng)
  const tableDyn = hasChart(p) && isTable(p.chart) && (p.chart.dynamic || /dynamic/i.test(p.category || ''));
  if (pieDyn) p.chart.dynamic = true;
  const isDynamic = (hasChart(p) && !chartIsPie) || (!chartIsPie && DYNAMIC_CATS.includes(p.category)) || pieDyn || tableDyn;
  const isStatic = chartIsPie || STATIC_CATS.includes(p.category);
  // Mẫu riêng của dạng đề (vd "Bar chart (Dynamic)") thay cho mẫu chung cùng loại (Dynamic / Static)
  const ownKinds = new Set((tplRes.data || []).filter((t) => t.category && t.category === p.category && t.kind).map((t) => t.kind));
  const templates = (tplRes.data || []).filter((t) => !t.category || t.category === p.category
    || (!(t.kind && ownKinds.has(t.kind)) && ((isDynamic && t.category === 'Dynamic') || (isStatic && t.category === 'Static'))));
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
    <div id="live-box"></div>
    <div class="write-layout">
      <div class="card prompt-pane">
        <div class="row" style="gap:6px;margin-bottom:8px">
          <span class="badge ${p.task_type}">${p.task_type === 'task1' ? 'Task 1' : 'Task 2'}</span>
          ${p.category ? `<span class="badge">${esc(p.category)}</span>` : ''}
          ${rev || prevSubs.length ? '<span class="badge">Viết lại</span>' : ''}
          <span class="small muted">⏱ ${p.time_limit_min} phút · tối thiểu ${p.min_words} từ</span>
        </div>
        <h2 class="row" style="gap:10px;align-items:center;flex-wrap:nowrap">${promptIconHTML(p)}<span>${esc(p.title)}</span></h2>
        ${prevSubs.length ? `<div class="prev-subs">
          <div class="small"><strong>📄 Bạn đã viết đề này ${prevSubs.length} lần.</strong> Bấm để xem lại bài và nhận xét (không rời trang viết):</div>
          <div class="row" style="gap:6px;margin-top:6px;flex-wrap:wrap">${prevSubs.map((x, i) => `<button type="button" class="btn ghost small" data-prev="${x.id}" title="${esc(fmtDate(x.submitted_at))}">Lần ${prevSubs.length - i} · ${new Date(x.submitted_at).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' })} · ${x.status === 'graded' ? `<b>${fmtBand(x.band_overall)}</b>` : 'chờ chấm'}</button>`).join('')}</div>
        </div>` : ''}
        <div class="prompt-text">${esc(p.prompt)}</div>
        ${hasChart(p) ? `
          ${p.image_url ? `<div class="pv-wrap">${viewSwitchHTML()}
            <img class="prompt-img pv-img" src="${esc(p.image_url)}" alt="Biểu đồ đề bài">
            <div class="pv-hint small muted">💡 Muốn xem gợi ý cho từng ${chartIsPie ? (isTable(p.chart) ? (p.chart.display === 'bar' ? 'cột' : 'ô số liệu') : 'miếng') : p.chart.display === 'bar' ? 'cột, từng xu hướng' : 'đoạn, từng đường'}? Bấm <strong>👆 Biểu đồ gợi ý</strong> ở trên.</div>` : ''}
          <div class="chart-box ${p.image_url ? 'pv-chart' : ''}" id="chart-box" ${p.image_url ? 'hidden' : ''}>
            ${chartSVG(p.chart, { interactive: true })}
            <div class="chart-help-chips">
              <span class="small muted">Mẫu câu:</span>
              ${(pieDyn ? ['intro', 'overview', 'rise', 'fall', 'multiply', 'stable', ...(p.chart.series.length > 2 ? ['phases', 'peak', 'trough'] : []), 'rank', 'compare', 'overtake', 'similar'] : tableDyn ? ['intro', 'overview', 'body1', 'body2', 'rise', 'fall', 'stable', 'single', 'rank', 'compare', 'similar', 'degree', 'connector'] : chartIsPie ? ['single', 'compare', 'rank', 'similar'] : ['intro', 'overview', 'rank', 'phases', 'fluctuate', 'degree', 'time', 'connector', ...(hasFuture ? ['future'] : [])]).filter((k) => tplByKind[k])
                .map((k) => `<button type="button" class="chip-btn" data-kind="${k}">${KIND_LABELS[k]}</button>`).join('')}
            </div>
            <div class="chart-panel">${chartIsPie
              ? (isTable(p.chart)
                ? p.chart.display === 'bar' ? '👆 <strong>Bấm vào một cột</strong> của biểu đồ để xem cột đó cao/thấp thứ mấy, chênh lệch với nhóm bên cạnh và mẫu câu phù hợp (mô tả, xếp hạng, so sánh, tương đồng).' : '👆 <strong>Bấm vào một ô số liệu</strong> trong bảng để xem ô đó cao/thấp thứ mấy, chênh lệch với cột bên cạnh, với mức trung bình, với bảng còn lại và mẫu câu phù hợp.'
                : '👆 <strong>Bấm vào một miếng</strong> của biểu đồ tròn để xem số liệu, miếng đó đứng thứ mấy, so sánh với các biểu đồ khác và mẫu câu phù hợp (mô tả, xếp hạng, so sánh, tương đồng).')
              : p.chart.display === 'bar' ? '👆 <strong>Bấm vào đường nét đứt</strong> nối các cột cùng màu để xem mẫu câu tăng, giảm, ổn định kèm số liệu. <strong>Bấm vào một cột</strong> để xem mẫu câu đạt đỉnh, chạm đáy, điểm đầu và điểm cuối.'
              : '👆 <strong>Bấm vào một đoạn đường</strong> trên biểu đồ để xem mẫu câu phù hợp (tăng, giảm, ổn định) kèm số liệu. <strong>Bấm vào một điểm</strong> để xem mẫu câu đạt đỉnh, chạm đáy, điểm đầu và điểm cuối.'}</div>
          </div>
          ${p.image_url ? '</div>' : ''}`
          : p.image_url ? `<img class="prompt-img" src="${esc(p.image_url)}" alt="Biểu đồ đề bài">` : ''}
        ${readingLinksHTML(p.reading_links)}
        <hr style="border:none;border-top:1px solid var(--line);margin:18px 0">
        <div id="teacher-tpls"></div>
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
        <textarea id="essay" hidden disabled></textarea>
        <div class="rich-toolbar rt-bar" id="rt-bar">${richToolbarHTML()}</div>
        ${guided ? guidedPartsHTML(guidedParts(p), templates)
          : '<div class="essay essay-rich" data-field="0" contenteditable="false" spellcheck="false" data-ph="Bắt đầu viết bài của bạn ở đây…"></div>'}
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
  let submitted = false;
  let bsCtl = null;
  // Các ô viết (1 ô, hoặc 4 ô khi viết theo khung). #essay ẩn = bản chữ thường để đếm từ, phát hiện dán, nộp bài
  const fields = [...document.querySelectorAll('.essay-rich')];
  const parts = guided ? fields : [];
  let lastField = fields[0];
  {
    const savedHtml = Array.isArray(d.html) && d.html.length === fields.length ? d.html : null;
    const plain = guided ? (Array.isArray(d.parts) && d.parts.length === fields.length ? d.parts : splitIntoParts(d.content || '', fields.length)) : [d.content || ''];
    fields.forEach((f, i) => { f.innerHTML = savedHtml ? richClean(savedHtml[i]) : plainToRich(plain[i] || ''); });
  }
  const joinPlain = () => fields.map(richPlain).filter(Boolean).join('\n\n');
  const contentHtml = () => fields.map((f) => (richPlain(f) ? richClean(f.innerHTML) : '')).filter(Boolean).join('<div><br></div>');
  ta.value = joinPlain();
  fields.forEach((f) => {
    const pwc = f.closest('.g-part')?.querySelector('.g-wc');
    const upd = () => { if (pwc) { const n = countWords(richPlain(f)); pwc.textContent = n ? n + ' từ' : ''; } };
    upd();
    f.addEventListener('focus', () => { lastField = f; });
    f.addEventListener('input', (e) => {
      d.html = fields.map((x) => x.innerHTML);
      if (guided) d.parts = fields.map(richPlain);
      ta.value = joinPlain();
      upd();
      ta.dispatchEvent(new InputEvent('input', { inputType: e.inputType || 'insertText' }));
    });
  });
  if (guided) bindGuidedParts(document.querySelector('.g-parts'));
  bindRichToolbar(document.getElementById('rt-bar'), () => lastField);
  const focusEd = () => {
    (fields.find((x) => x === document.activeElement) || (guided ? fields.find((x) => !richPlain(x)) : null) || lastField || fields[0]).focus();
  };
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
  // Xem lại bài đã nộp của chính đề này, trong cửa sổ nổi (không rời trang, không tính "rời trang")
  $app.querySelectorAll('[data-prev]').forEach((b) => b.addEventListener('click', async () => {
    const id = Number(b.dataset.prev);
    const [{ data: sub }, { data: fbr }] = await Promise.all([
      sb.from('submissions').select('*').eq('id', id).maybeSingle(),
      sb.from('submission_feedback').select('rows').eq('submission_id', id).maybeSingle(),
    ]);
    if (!sub) { toast('Không mở được bài này.', 'error'); return; }
    const graded = sub.status === 'graded';
    const bands = graded ? ['ta', 'cc', 'lr', 'gra'].map((k) => `<span class="badge">${k.toUpperCase()} ${fmtBand(sub['band_' + k])}</span>`).join(' ') + ` <span class="badge graded">Overall ${fmtBand(sub.band_overall)}</span>` : '<span class="badge submitted">Chờ chấm</span>';
    const fb = graded && fbr?.rows?.length;
    await modal({
      title: `Bài đã nộp · ${fmtDate(sub.submitted_at)}`, wide: true,
      body: `<div class="row" style="gap:6px;flex-wrap:wrap;margin-bottom:10px">${bands} <span class="small muted">${sub.word_count} từ</span></div>
        ${graded && sub.teacher_comment ? `<div class="card" style="margin:0 0 10px"><h3 style="margin-top:0">💬 Nhận xét của giáo viên</h3>${richTextHTML(sub.teacher_comment)}</div>` : ''}
        ${fb ? `<h3>✍️ Bài chữa</h3><div class="prev-fb">${feedbackLegendHTML()}${feedbackHTML(fbr.rows)}</div>` : `<h3>Bài của bạn</h3><div class="essay-view own-writing ${sub.content_html ? 'rich' : ''}">${sub.content_html ? richClean(sub.content_html) : esc(sub.content)}</div>`}
        ${graded && sub.corrected_html ? `<h3>✅ Bài đã sửa hoàn chỉnh</h3><div class="corrected-full">${richTextHTML(sub.corrected_html)}</div>` : ''}`,
      actions: [{ label: 'Đóng', value: null }],
      onMount: (root) => { if (fb) wireFeedback(root.querySelector('.prev-fb')); },
    });
  }));
  const showHint = (lv, byTeacher = false) => {
    const h = hintDefs.find((x) => x[0] === lv);
    const area = document.getElementById('hint-area');
    if (!h || !area || area.querySelector(`[data-shown="${lv}"]`)) return;
    const el = document.createElement('div');
    el.dataset.shown = lv;
    el.className = `hint-card hint-${h[3]}`;
    el.innerHTML = `<div class="hint-title">Gợi ý ${lv}: ${h[1]}${byTeacher ? ' <span class="badge">👩‍🏫 Giáo viên mở</span>' : ''}</div>` +
      (h[3] === 'v' ? vocabChipsHTML(h[2]) : `<div class="hint-body">${esc(h[2])}</div>`);
    const after = [...area.children].find((c) => Number(c.dataset.shown) > lv);
    area.insertBefore(el, after || null);
    const btn = document.querySelector(`[data-hint="${lv}"]`);
    if (btn) btn.disabled = true;
  };
  d.hints.forEach((lv) => showHint(lv));
  (d.teacherHints ||= []).forEach((lv) => showHint(lv, true));
  document.querySelectorAll('[data-hint]').forEach((b) => b.addEventListener('click', async () => {
    const lv = Number(b.dataset.hint);
    const yes = await confirmBox('Mở gợi ý?', '<p>Bạn đã thử tự suy nghĩ chưa? Việc dùng gợi ý sẽ được ghi lại để giáo viên biết.</p>', 'Mở gợi ý');
    if (!yes || !ctx.alive()) return;
    if (!d.hints.includes(lv)) d.hints.push(lv);
    showHint(lv);
    saveDraft(key, d);
    sendSnap();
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
    fields.forEach((x) => { x.contentEditable = 'true'; });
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
      if (tick % 20 === 0) liveBeat();
    }, 1000);
    updateUI();
    focusEd();
    liveBeat();
    liveJoin();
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
  ta.addEventListener('paste', onPaste);
  fields.forEach((f) => {
    // được phép dán: chỉ dán chữ thường (bỏ định dạng nguồn)
    f.addEventListener('paste', (e) => {
      onPaste(e);
      if (e.defaultPrevented) return;
      e.preventDefault();
      document.execCommand('insertText', false, e.clipboardData.getData('text/plain'));
    });
    f.addEventListener('drop', (e) => { onPaste(e); e.preventDefault(); });
  });
  if (document.getElementById('bs-box')) {
    bsCtl = mountBrainstorm(d.bs, {
      onChange: (bs) => { d.bs = bs; queueBs(); },
      onPaste: (e) => { onPaste(e); return pasteAllowed() && e.type === 'paste'; },
    });
  }
  [ta, ...fields].forEach((el) => el.addEventListener('beforeinput', (e) => {
    if (/^insertFrom(Paste|Drop|PasteAsQuotation)/.test(e.inputType || '') && !pasteAllowed()) e.preventDefault();
  }));
  let prevLen = ta.value.length;
  let teacherEdit = false; // đang áp bản sửa của giáo viên → không tính là dán
  ta.addEventListener('input', (e) => {
    const diff = ta.value.length - prevLen;
    queueSnap();
    if (teacherEdit) {
      // bản sửa của giáo viên, không tính là dán
    } else if (justPasted) {
      justPasted = false;
    } else if (diff > 40 && !/^(history|delete)/.test(e.inputType || '')) {
      d.paste++;
      if (!pasteAllowed()) toast('⚠️ Phát hiện một đoạn văn bản dài được chèn vào cùng lúc. Việc này đã được ghi lại.', 'warn', 4500);
    }
    prevLen = ta.value.length;
    updateUI();
  });

  // ----- XEM TRỰC TIẾP: giáo viên xem / sửa / nhắn trong lúc học sinh viết
  //  Kênh realtime riêng 'live:<id học sinh>' (chỉ học sinh đó + giáo viên vào được).
  //  Chỉ gửi nội dung khi giáo viên đang mở xem → không tốn băng thông lúc bình thường.
  let liveCh = null, watchUntil = 0, snapTimer = null, editToastAt = 0;
  const liveBox = document.getElementById('live-box');
  const liveFields = () => fields.map((x) => ({
    label: guided ? x.closest('.g-part').querySelector('.g-head strong').textContent : 'Bài viết',
    text: richPlain(x), html: richClean(x.innerHTML),
  }));
  const renderLive = () => {
    const watching = watchUntil > Date.now();
    const notes = d.liveNotes || [];
    liveBox.innerHTML = (watching ? '<div class="live-banner"><span class="live-dot"></span> Giáo viên đang xem bài của bạn trực tiếp</div>' : '')
      + (notes.length ? `<div class="live-notes"><strong>💬 Giáo viên nhắn</strong>${notes.map((n) => `<div class="live-note"><span class="small muted">${hhmm(n.at)}</span> ${esc(n.text)}</div>`).join('')}</div>` : '');
  };
  renderLive();
  function sendSnap() {
    if (!liveCh || watchUntil < Date.now()) return;
    liveCh.send({ type: 'broadcast', event: 'snap', payload: {
      fields: liveFields(), words: countWords(ta.value), elapsed: Math.round(d.elapsed), limit, paste: d.paste, tabs: d.tabs, started, guided: parts.length > 0,
      hints: d.hints, teacherHints: d.teacherHints || [], view: document.getElementById('chart-box')?.hidden === false ? 'chart' : 'img',
      tpls: (d.teacherTpls || []).map((t) => t.section),
    } });
  }
  let bsTimer = null;
  function sendBs() {
    if (!liveCh || watchUntil < Date.now() || !bsCtl) return;
    liveCh.send({ type: 'broadcast', event: 'bs', payload: { bs: bsCtl.get() } });
  }
  function queueBs() {
    if (!liveCh || watchUntil < Date.now() || bsTimer) return;
    bsTimer = setTimeout(() => { bsTimer = null; sendBs(); }, 700);
  }
  function queueSnap() {
    if (!liveCh || watchUntil < Date.now() || snapTimer) return;
    snapTimer = setTimeout(() => { snapTimer = null; sendSnap(); }, 600);
  }
  // Áp chỗ sửa của giáo viên vào đúng vị trí, kể cả khi học sinh vừa gõ thêm
  const afterTeacherEdit = (el) => {
    teacherEdit = true;
    try { el.dispatchEvent(new InputEvent('input', { inputType: 'insertReplacementText' })); } finally { teacherEdit = false; }
    d.content = ta.value; saveDraft(key, d);
  };
  const applyTeacherEdit = (pl) => {
    const el = fields[pl.field || 0];
    if (!el || !richSpliceAt(el, pl)) return false;
    afterTeacherEdit(el);
    return true;
  };
  const applyTeacherHtml = (pl) => {
    const el = fields[pl.field || 0];
    if (!el) return false;
    // học sinh vừa gõ thêm sau khi giáo viên lấy bản → không ghi đè, báo giáo viên làm lại
    if (typeof pl.baseFlat === 'string' && flatText(el) !== pl.baseFlat) {
      liveCh?.send({ type: 'broadcast', event: 'edit-conflict', payload: { field: pl.field || 0 } });
      return false;
    }
    const focused = document.activeElement === el;
    const c = focused ? caretFlat(el) : null;
    el.innerHTML = richClean(String(pl.html || ''));
    if (c) setCaretFlat(el, c.map((x) => Math.min(x, flatText(el).length)));
    afterTeacherEdit(el);
    return true;
  };
  const renderTeacherTpls = () => {
    const box = document.getElementById('teacher-tpls');
    const list = d.teacherTpls || [];
    box.innerHTML = list.length ? `<div class="teacher-tpls"><div class="row between"><strong>📐 Giáo viên gửi mẫu câu</strong><span class="small muted">${list.length}</span></div>
      ${list.map((t) => `<details ${t === list[list.length - 1] ? 'open' : ''}><summary>${esc(t.section)}</summary><div class="tpl-lines">${templateLinesHTML(t.content)}</div></details>`).join('')}</div>` : '';
  };
  renderTeacherTpls();
  const liveBeat = () => {
    if (!started || submitted) return;
    sb.from('live_sessions').upsert({
      student_id: state.user.id, prompt_id: p.id, last_seen: new Date().toISOString(),
      words: countWords(ta.value), elapsed_sec: Math.round(d.elapsed),
    }).then(() => {}, () => {});
  };
  const liveJoin = async () => {
    if (liveCh || !sb.channel) return;
    try { await sb.realtime?.setAuth?.(); } catch { /* bỏ qua */ }
    liveCh = sb.channel('live:' + state.user.id, { config: { private: true, broadcast: { self: false } } });
    liveCh
      .on('broadcast', { event: 'watch' }, ({ payload } = {}) => {
        const first = watchUntil < Date.now();
        watchUntil = Date.now() + 30000;
        if (first) renderLive();
        // giáo viên vừa mở (hoặc tải lại) trang theo dõi → gửi lại brainstorm
        if (first || payload?.hello) sendBs();
        sendSnap();
      })
      .on('broadcast', { event: 'unwatch' }, () => { watchUntil = 0; renderLive(); })
      .on('broadcast', { event: 'note' }, ({ payload }) => {
        const text = String(payload?.text || '').slice(0, 2000);
        if (!text) return;
        (d.liveNotes ||= []).push({ text, at: Date.now() });
        saveDraft(key, d); renderLive();
        toast('💬 Giáo viên: ' + text.slice(0, 90), 'ok', 7000);
      })
      .on('broadcast', { event: 'open-hint' }, ({ payload }) => {
        const lv = Number(payload?.lv);
        if (!hintDefs.some((h) => h[0] === lv)) return;
        if (!d.hints.includes(lv) && !d.teacherHints.includes(lv)) d.teacherHints.push(lv);
        showHint(lv, true);
        saveDraft(key, d);
        document.querySelector(`[data-shown="${lv}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        toast(`💡 Giáo viên mở Gợi ý ${lv} cho bạn`, 'ok', 4000);
        sendSnap();
      })
      .on('broadcast', { event: 'send-tpl' }, ({ payload }) => {
        const section = String(payload?.section || 'Mẫu câu').slice(0, 200);
        const content = String(payload?.content || '').slice(0, 20000);
        if (!content) return;
        (d.teacherTpls ||= []).push({ section, content, at: Date.now() });
        saveDraft(key, d);
        renderTeacherTpls();
        document.getElementById('teacher-tpls').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        toast(`📐 Giáo viên gửi mẫu câu: ${section}`, 'ok', 4500);
        sendSnap();
      })
      .on('broadcast', { event: 'bs-edit' }, ({ payload }) => {
        if (!bsCtl || !payload?.bs) return;
        bsCtl.set(payload.bs);
        d.bs = bsCtl.get(); saveDraft(key, d);
        if (Date.now() - editToastAt > 8000) { editToastAt = Date.now(); toast('✏️ Giáo viên vừa sửa ô Brainstorming của bạn', 'ok', 3500); }
      })
      .on('broadcast', { event: 'show-view' }, ({ payload }) => {
        document.querySelector(`.pv-wrap [data-pv="${payload?.view === 'chart' ? 'chart' : 'img'}"]`)?.click();
        if (payload?.view === 'chart') toast('👆 Giáo viên mở biểu đồ gợi ý cho bạn', 'ok', 3500);
        sendSnap();
      })
      .on('broadcast', { event: 'html-edit' }, ({ payload }) => {
        if (applyTeacherHtml(payload || {}) && Date.now() - editToastAt > 8000) {
          editToastAt = Date.now();
          toast('✏️ Giáo viên vừa sửa bài của bạn', 'ok', 3500);
        }
        sendSnap();
      })
      .on('broadcast', { event: 'edit' }, ({ payload }) => {
        if (applyTeacherEdit(payload || {}) && Date.now() - editToastAt > 8000) {
          editToastAt = Date.now();
          toast('✏️ Giáo viên vừa sửa bài của bạn', 'ok', 3500);
        }
        sendSnap();
      })
      .subscribe();
  };
  const onPv = () => sendSnap();
  document.addEventListener('pv-change', onPv);
  onCleanup(() => document.removeEventListener('pv-change', onPv));
  const ivLive = setInterval(() => { if (watchUntil && watchUntil < Date.now()) { watchUntil = 0; renderLive(); } }, 5000);
  onCleanup(() => {
    clearInterval(ivLive);
    if (snapTimer) clearTimeout(snapTimer);
    if (bsTimer) clearTimeout(bsTimer);
    if (liveCh) { liveCh.send({ type: 'broadcast', event: 'left', payload: {} }); sb.removeChannel(liveCh); }
    if (started && !submitted) sb.from('live_sessions').delete().eq('student_id', state.user.id).then(() => {}, () => {});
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
    const html = contentHtml();
    if (/<(b|i|u|s|span|ul|ol)\b/.test(html)) row.content_html = html; // chỉ lưu khi có định dạng
    let { data, error: err } = await sb.from('submissions').insert(row).select('id').single();
    if (err && /content_html/.test(err.message)) {
      delete row.content_html;
      ({ data, error: err } = await sb.from('submissions').insert(row).select('id').single());
    }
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
    liveCh?.send({ type: 'broadcast', event: 'submitted', payload: { id: data.id } });
    sb.from('live_sessions').delete().eq('student_id', state.user.id).then(() => {}, () => {});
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
  document.body.classList.toggle('theme-t2', p.task_type === 'task2');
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
      <div id="fb-orig" class="essay-view own-writing ${s.content_html ? 'rich' : ''}" hidden>${s.content_html ? richClean(s.content_html) : esc(s.content)}</div>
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
// =====================================================================
//  BÀI MẪU CỦA GIÁO VIÊN: viết, lưu nháp, publish cho học sinh
// =====================================================================
function sampleStatusHTML(x) {
  return x.published
    ? `<span class="badge graded">Đã publish</span> <span class="small muted">${x.visibility === 'always' ? 'hiện ngay' : 'sau khi nộp bài'}</span>`
    : '<span class="badge">Nháp</span>';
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

// =====================================================================
//  THANH KÉO CHIA ĐỀ / KHUNG VIẾT: kéo sang phải → đề to hơn, sang trái → khung viết rộng hơn
//  Nhớ độ rộng trên máy này; bấm đúp vào thanh kéo để về mặc định.
// =====================================================================
const SPLIT_KEY = 'ielts.splitW';
const SPLIT_MIN = 22, SPLIT_MAX = 72, SPLIT_DEF = 42;
function attachSplitters(root = document) {
  root.querySelectorAll('.write-layout:not(.has-split)').forEach((lay) => {
    const left = lay.firstElementChild;
    if (!left || !left.nextElementSibling) return;
    lay.classList.add('has-split');
    let w = Number(localStorage.getItem(SPLIT_KEY)) || SPLIT_DEF;
    lay.style.setProperty('--lw', w + '%');
    const h = document.createElement('div');
    h.className = 'split-handle';
    h.title = 'Kéo để chỉnh độ rộng khung đề / khung viết · bấm đúp để về mặc định';
    h.innerHTML = '<span></span>';
    left.after(h);
    h.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      h.setPointerCapture(e.pointerId);
      lay.classList.add('splitting');
      const move = (ev) => {
        const r = lay.getBoundingClientRect();
        w = Math.min(SPLIT_MAX, Math.max(SPLIT_MIN, ((ev.clientX - r.left) / r.width) * 100));
        lay.style.setProperty('--lw', w.toFixed(1) + '%');
      };
      const up = () => {
        h.removeEventListener('pointermove', move);
        lay.classList.remove('splitting');
        try { localStorage.setItem(SPLIT_KEY, w.toFixed(1)); } catch { /* bỏ qua */ }
        window.dispatchEvent(new Event('resize')); // biểu đồ, ô brainstorm tự vẽ lại theo bề rộng mới
      };
      h.addEventListener('pointermove', move);
      h.addEventListener('pointerup', up, { once: true });
      h.addEventListener('pointercancel', up, { once: true });
    });
    h.addEventListener('dblclick', () => {
      w = SPLIT_DEF;
      lay.style.setProperty('--lw', w + '%');
      try { localStorage.removeItem(SPLIT_KEY); } catch { /* bỏ qua */ }
      window.dispatchEvent(new Event('resize'));
    });
  });
}
new MutationObserver(() => attachSplitters($app)).observe($app, { childList: true, subtree: true });

// Dùng chung với teacher.js
export {
  $app, KIND_LABELS, brainstormViewHTML, chartSVG, confirmBox, errorItemHTML, fetchAll, hasChart, highlightedHTML, lineChart, modal, onCleanup, paintBrainstormView, promptVisualHTML, readingLinksHTML, renderError, renderStats, route, sampleStatusHTML, sb, state, templateLinesHTML, toast, vocabChipsHTML, wireEssayAndList, RICH_COLORS, looksRich, brainstormBoxHTML, mountBrainstorm,
  refreshHasReading,
  richClean, richNoColor, richPlain, flatText, skeleton, plainToRich, caretFlat, setCaretFlat, richToolbarHTML, bindRichToolbar,
};
