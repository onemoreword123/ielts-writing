import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { SUPABASE_URL, SUPABASE_KEY, SITE_NAME, STUDENT_EMAIL_DOMAIN } from './config.js';
import {
  CRITERIA, TAGS, tagLabel, countWords, overallBand, esc, fmtDuration, fmtDate, fmtBand,
  buildSegments, applyCorrections, aggregateErrors,
} from './core.js';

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
function modal({ title, body, actions = [{ label: 'Đóng', value: true }], dismissable = true, onMount }) {
  return new Promise((resolve) => {
    const wrap = document.createElement('div');
    wrap.className = 'modal-backdrop';
    wrap.innerHTML = `
      <div class="modal" role="dialog" aria-modal="true">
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
    if (onMount) onMount(wrap);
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
    ? [['#/t/queue', 'Bài chờ chấm'], ['#/t/prompts', 'Đề bài'], ['#/t/students', 'Học sinh'], ['#/t/stats', 'Thống kê lỗi']]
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
  [/^#\/t\/queue$/, 'teacher', viewQueue],
  [/^#\/t\/grade\/(\d+)$/, 'teacher', viewGrade],
  [/^#\/t\/prompts$/, 'teacher', viewPrompts],
  [/^#\/t\/prompt\/(new|\d+)$/, 'teacher', viewPromptEdit],
  [/^#\/t\/students$/, 'teacher', viewStudents],
  [/^#\/t\/stats$/, 'teacher', viewClassStats],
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
  const [{ data: prompts, error: e1 }, { data: subs, error: e2 }] = await Promise.all([
    sb.from('prompts').select('id, task_type, category, title, prompt, time_limit_min, min_words, created_at')
      .eq('is_active', true).order('created_at', { ascending: false }),
    sb.from('submissions').select('id, prompt_id, status, band_overall, submitted_at, revision_of, word_count')
      .eq('student_id', state.user.id).order('submitted_at', { ascending: false }),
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
    <div class="tabs" id="ftabs">
      <button class="active" data-f="all">Tất cả</button>
      <button data-f="task1">Task 1</button>
      <button data-f="task2">Task 2</button>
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

  const renderList = (f) => {
    const list = prompts.filter((p) => f === 'all' || p.task_type === f);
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
          <div class="row"><a class="btn" href="#/write/${p.id}">Viết bài</a></div>
        </div>`;
    }).join('') : '<div class="empty">Chưa có đề nào.</div>';
  };
  renderList('all');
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

async function viewWrite(ctx) {
  const promptId = Number(ctx.params[0]);
  let rev = ctx.query.get('rev') ? Number(ctx.query.get('rev')) : null;
  const { data: p, error } = await sb.from('prompts').select('*').eq('id', promptId).maybeSingle();
  if (!ctx.alive()) return;
  if (error) throw error;
  if (!p) { renderError('Không tìm thấy đề bài.'); return; }

  let initialText = '';
  if (rev) {
    const { data: orig } = await sb.from('submissions').select('id, content, prompt_id').eq('id', rev).maybeSingle();
    if (!ctx.alive()) return;
    if (orig && orig.prompt_id === promptId) initialText = orig.content; else rev = null;
  }

  let pasteUntil = (await fetchPasteSetting()).until;
  if (!ctx.alive()) return;
  const pasteAllowed = () => pasteUntil > Date.now();
  const key = `iwl-draft:${state.user.id}:${promptId}:${rev || 0}`;
  const existing = loadDraft(key);
  const d = existing || {
    content: initialText, elapsed: 0, paste: 0, tabs: 0, away: 0,
    hints: [], progress: [], startedAt: null, leftAt: null,
  };

  const ok = await modal({
    title: '✍️ Trước khi bắt đầu',
    dismissable: false,
    body: `
      <p><strong>${esc(p.title)}</strong> · ${p.task_type === 'task1' ? 'Task 1' : 'Task 2'} · ${p.time_limit_min} phút · tối thiểu ${p.min_words} từ</p>
      <div class="warn-box">
        <strong>Quy định làm bài</strong>
        <ul>
          <li>Tự viết 100%. <strong>Không dùng AI</strong> (ChatGPT, Gemini…), Google Dịch, Grammarly hay bất kỳ công cụ sửa lỗi nào.</li>
          <li>${pasteAllowed() ? 'Giáo viên đang <strong>tạm cho phép dán</strong>, nhưng mỗi lần dán vẫn được ghi lại.' : 'Không dán (paste) văn bản vào bài. Việc dán sẽ bị chặn và ghi lại.'}</li>
          <li>Số lần rời khỏi trang, thời gian làm bài và gợi ý đã dùng đều được ghi lại cho giáo viên.</li>
          <li>Bài viết bằng AI sẽ không giúp bạn tiến bộ, và giáo viên sẽ không chấm.</li>
        </ul>
      </div>
      ${existing ? '<div class="info-box" style="margin-top:12px">Bạn có một bản nháp đang dở cho đề này. Bài và đồng hồ sẽ được khôi phục.</div>' : ''}
      ${rev ? '<div class="info-box" style="margin-top:12px">Bạn đang <strong>viết lại</strong> bài đã được chấm. Hãy sửa các lỗi giáo viên đã chỉ ra.</div>' : ''}
      <label style="display:flex;gap:8px;align-items:flex-start;margin-top:14px;font-weight:500">
        <input type="checkbox" id="pledge" style="margin-top:4px">
        <span>Tôi cam kết tự viết bài này, không dùng AI hay công cụ hỗ trợ viết.</span>
      </label>`,
    actions: [{ label: 'Quay lại', value: false, cls: 'ghost' }, { label: 'Bắt đầu viết', value: true }],
    onMount: (root) => {
      const btn = root.querySelectorAll('.actions button')[1];
      btn.disabled = true;
      root.querySelector('#pledge').addEventListener('change', (e) => { btn.disabled = !e.target.checked; });
    },
  });
  if (!ctx.alive()) return;
  if (!ok) { location.hash = '#/home'; return; }

  if (!d.startedAt) d.startedAt = new Date().toISOString();
  if (d.leftAt) {
    const sec = Math.round((Date.now() - d.leftAt) / 1000);
    d.tabs++; d.away += sec; d.leftAt = null;
  }
  saveDraft(key, d);

  const limit = p.time_limit_min * 60;
  const hintDefs = [
    [1, 'Câu hỏi gợi mở', p.hint_questions],
    [2, 'Gợi ý dàn ý', p.hint_outline],
    [3, 'Từ vựng gợi ý', p.hint_vocab],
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
        </div>
        <h2>${esc(p.title)}</h2>
        <div class="prompt-text">${esc(p.prompt)}</div>
        ${p.image_url ? `<img class="prompt-img" src="${esc(p.image_url)}" alt="Biểu đồ đề bài">` : ''}
        <hr style="border:none;border-top:1px solid var(--line);margin:18px 0">
        <h3>Bí ý tưởng?</h3>
        ${hintDefs.length ? `
          <p class="small muted">Gợi ý sẽ được ghi lại cho giáo viên. Hãy thử tự nghĩ trước nhé!</p>
          <div class="hint-buttons">${hintDefs.map(([lv, name]) => `<button class="btn ghost small" data-hint="${lv}">Gợi ý ${lv}: ${name}</button>`).join('')}</div>
          <div id="hint-area" class="stack" style="margin-top:12px"></div>` : '<p class="small muted">Đề này chưa có gợi ý.</p>'}
      </div>
      <div>
        <div class="writer-bar">
          <span>⏱ <span class="timer" id="timer">--:--</span></span>
          <span class="wordcount" id="wc">0 từ</span>
          <span class="small muted" id="monitor"></span>
          <span class="spacer"></span>
          <button class="btn orange" id="submit">Nộp bài</button>
        </div>
        <textarea class="essay" id="essay" spellcheck="false" autocomplete="off" autocorrect="off" autocapitalize="off"
          placeholder="Bắt đầu viết bài của bạn ở đây…"></textarea>
        <div class="small muted" style="margin-top:6px">Bài được tự động lưu nháp trên máy này.</div>
      </div>
    </div>`;

  const ta = document.getElementById('essay');
  const $timer = document.getElementById('timer');
  const $wc = document.getElementById('wc');
  const $mon = document.getElementById('monitor');
  ta.value = d.content || '';
  let submitted = false;
  let warned5 = d.elapsed >= limit - 300;
  let warned0 = d.elapsed >= limit;

  const showHint = (lv) => {
    const h = hintDefs.find((x) => x[0] === lv);
    const area = document.getElementById('hint-area');
    if (!h || !area || area.querySelector(`[data-shown="${lv}"]`)) return;
    const el = document.createElement('div');
    el.dataset.shown = lv;
    el.innerHTML = `<strong class="small">Gợi ý ${lv}: ${h[1]}</strong><div class="hint-box">${esc(h[2])}</div>`;
    area.appendChild(el);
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

  const updateUI = () => {
    const words = countWords(ta.value);
    $wc.textContent = `${words} / ${p.min_words} từ`;
    $wc.className = 'wordcount ' + (words >= p.min_words ? 'ok' : 'low');
    const remain = limit - d.elapsed;
    if (remain >= 0) {
      $timer.textContent = fmtDuration(remain);
      $timer.className = 'timer' + (remain <= 300 ? ' warn' : '');
    } else {
      $timer.textContent = '+' + fmtDuration(-remain);
      $timer.className = 'timer over';
    }
    $mon.textContent = `🔒 Ghi nhận: dán ${d.paste} · rời trang ${d.tabs}`;
  };

  let last = Date.now();
  let lastProg = d.progress.length ? d.progress[d.progress.length - 1][0] : -999;
  let tick = 0;
  const iv = setInterval(() => {
    const now = Date.now();
    d.elapsed += (now - last) / 1000;
    last = now;
    if (!warned5 && d.elapsed >= limit - 300) { warned5 = true; toast('⏰ Còn 5 phút!', 'warn', 5000); }
    if (!warned0 && d.elapsed >= limit) { warned0 = true; toast('⏰ Đã hết giờ! Bạn có thể viết tiếp nhưng thời gian quá giờ sẽ được ghi lại.', 'error', 7000); }
    if (d.elapsed - lastProg >= 30) {
      lastProg = Math.round(d.elapsed);
      d.progress.push([lastProg, countWords(ta.value)]);
      if (d.progress.length > 400) d.progress.shift();
    }
    updateUI();
    if (++tick % 3 === 0) { d.content = ta.value; saveDraft(key, d); }
  }, 1000);
  onCleanup(() => clearInterval(iv));

  // Chặn dán / kéo thả (trừ khi giáo viên đang cho phép)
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
  ta.addEventListener('drop', onPaste);
  ta.addEventListener('beforeinput', (e) => {
    if (/^insertFrom(Paste|Drop|PasteAsQuotation)/.test(e.inputType || '') && !pasteAllowed()) e.preventDefault();
  });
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

  // Theo dõi rời trang
  let hiddenAt = null;
  const onVis = () => {
    if (document.hidden) { hiddenAt = Date.now(); d.content = ta.value; saveDraft(key, d); return; }
    if (!hiddenAt) return;
    const sec = Math.round((Date.now() - hiddenAt) / 1000);
    hiddenAt = null;
    d.tabs++; d.away += sec;
    saveDraft(key, d);
    updateUI();
    if (sec >= 2 && !submitted) {
      modal({
        title: '👀 Bạn vừa rời khỏi trang bài viết',
        body: `<p>Bạn đã rời trang khoảng <strong>${fmtDuration(sec)}</strong>. Việc này đã được ghi lại cho giáo viên.</p>
          <div class="warn-box">Nhắc lại: không dùng AI, Google Dịch hay công cụ sửa lỗi trong khi viết.</div>`,
        actions: [{ label: 'Tôi hiểu, tiếp tục viết', value: true }],
      }).then(() => ta.focus());
    }
  };
  document.addEventListener('visibilitychange', onVis);
  const onUnload = (e) => {
    if (submitted) return;
    d.content = ta.value; d.leftAt = Date.now(); saveDraft(key, d);
    if (ta.value.trim()) { e.preventDefault(); e.returnValue = ''; }
  };
  window.addEventListener('beforeunload', onUnload);
  onCleanup(() => {
    document.removeEventListener('visibilitychange', onVis);
    window.removeEventListener('beforeunload', onUnload);
    if (!submitted) { d.content = ta.value; d.leftAt = Date.now(); saveDraft(key, d); }
  });

  // Nộp bài
  document.getElementById('submit').addEventListener('click', async () => {
    const content = ta.value.replace(/\r\n?/g, '\n').trim();
    const words = countWords(content);
    if (words < 20) { toast('Bài viết quá ngắn để nộp.', 'error'); return; }
    const yes = await confirmBox('Nộp bài?', `
      <p>Số từ: <strong>${words}</strong>${words < p.min_words ? ` <span class="badge warn">dưới ${p.min_words} từ</span>` : ''}</p>
      <p>Thời gian: <strong>${fmtDuration(d.elapsed)}</strong>${d.elapsed > limit ? ' <span class="badge warn">quá giờ</span>' : ''}</p>
      <p class="muted small">Sau khi nộp bạn sẽ không sửa được bài này nữa.</p>`, 'Nộp bài', 'orange');
    if (!yes || !ctx.alive()) return;
    const btn = document.getElementById('submit');
    btn.disabled = true;
    const { data, error: err } = await sb.from('submissions').insert({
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
    }).select('id').single();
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
  ta.focus();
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
  const [{ data: anns }, { data: ans }] = await Promise.all([
    sb.from('annotations').select('*').eq('submission_id', id).order('start_offset'),
    sb.from('prompt_answers').select('model_answer').eq('prompt_id', s.prompt_id).maybeSingle(),
  ]);
  if (!ctx.alive()) return;
  const list = anns || [];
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
      ${s.teacher_comment ? `<div class="card" style="margin-top:16px"><h3>💬 Nhận xét của giáo viên</h3><div style="white-space:pre-wrap">${esc(s.teacher_comment)}</div></div>` : ''}
    ` : '<div class="info-box">⏳ Bài của bạn đang chờ giáo viên chấm. Trong lúc chờ, bạn có thể đọc bài mẫu bên dưới.</div>'}

    <details class="card" style="margin-top:16px">
      <summary><strong>Đề bài</strong></summary>
      <div class="prompt-text" style="margin-top:10px">${esc(p.prompt || '')}</div>
      ${p.image_url ? `<img class="prompt-img" src="${esc(p.image_url)}" alt="">` : ''}
    </details>

    <div class="grade-layout" style="margin-top:16px">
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
    </div>

    ${ans?.model_answer ? `
      <details class="card" style="margin-top:20px" ${graded ? '' : 'open'}>
        <summary><strong>📘 Bài mẫu tham khảo</strong></summary>
        <div class="model-answer" style="margin-top:12px">${esc(ans.model_answer)}</div>
      </details>` : ''}`;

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
  const [{ data: s, error }, { data: anns }, { data: historyData }] = await Promise.all([
    sb.from('submissions').select('*, prompts(*), profiles(full_name)').eq('id', id).maybeSingle(),
    sb.from('annotations').select('*').eq('submission_id', id).order('start_offset'),
    sb.from('annotations').select('criterion, tag, correction, explanation').order('created_at', { ascending: false }).limit(500),
  ]);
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
          ${p.image_url ? `<img class="prompt-img" src="${esc(p.image_url)}" alt="">` : ''}
        </details>
        <div class="info-box" style="margin:14px 0 10px">🖱️ <strong>Bôi đen</strong> một từ/câu trong bài để đánh dấu lỗi. Bấm vào chỗ đã tô màu để xem lỗi.</div>
        <div class="essay-view selectable" id="essay"></div>
        <div class="card" style="margin-top:16px">
          <h3>Giám sát quá trình viết</h3>
          <div class="grid cols-2">
            <div class="integrity">
              <div><span>Số từ</span><strong>${s.word_count} / ${p.min_words}</strong></div>
              <div><span>Thời gian</span><strong>${fmtDuration(s.time_spent_sec)} / ${p.time_limit_min}:00</strong></div>
              <div><span>Lần dán bị chặn / chèn hàng loạt</span><strong>${s.paste_attempts}</strong></div>
              <div><span>Số lần rời trang</span><strong>${s.tab_switches} (${fmtDuration(s.tab_away_sec)})</strong></div>
              <div><span>Gợi ý đã dùng</span><strong>${s.hints_used ? 'đến cấp ' + s.hints_used : 'không'}</strong></div>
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

        <div class="card">
          <h3>Chấm điểm</h3>
          <div class="band-inputs">
            ${['TA', 'CC', 'LR', 'GRA'].map((c) => `<div><label style="color:${CRITERIA[c].color}">${c}</label>
              <select id="band-${c}">${bandOpts(s['band_' + c.toLowerCase()])}</select></div>`).join('')}
          </div>
          <div class="field" style="margin-top:10px"><label>Overall (tự tính, có thể chỉnh)</label>
            <select id="band-overall">${bandOpts(s.band_overall)}</select></div>
          <div class="field"><label>Nhận xét chung</label>
            <textarea id="comment" rows="5" placeholder="Điểm mạnh, điểm cần cải thiện, lời khuyên cho bài sau…">${esc(s.teacher_comment)}</textarea></div>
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
      teacher_comment: document.getElementById('comment').value,
    };
    if (finish) { upd.status = 'graded'; upd.graded_at = new Date().toISOString(); }
    const { error: err } = await sb.from('submissions').update(upd).eq('id', id);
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
async function viewPrompts(ctx) {
  const { data, error } = await sb.from('prompts').select('id, task_type, category, title, is_active, time_limit_min, min_words, created_at')
    .order('created_at', { ascending: false });
  if (!ctx.alive()) return;
  if (error) throw error;
  $app.innerHTML = `
    <div class="page-head"><div><h1>Đề bài</h1><p class="muted">${data.length} đề. Đề bị ẩn sẽ không hiện cho học sinh.</p></div>
      <a class="btn" href="#/t/prompt/new">+ Thêm đề mới</a></div>
    <div class="card">${data.length ? `
      <table class="list"><thead><tr><th>Đề</th><th>Loại</th><th>Thời gian</th><th>Trạng thái</th><th></th></tr></thead>
      <tbody>${data.map((p) => `<tr>
        <td><strong>${esc(p.title)}</strong></td>
        <td><span class="badge ${p.task_type}">${p.task_type === 'task1' ? 'Task 1' : 'Task 2'}</span> ${esc(p.category)}</td>
        <td>${p.time_limit_min} phút · ${p.min_words} từ</td>
        <td>${p.is_active ? '<span class="badge graded">Đang hiện</span>' : '<span class="badge">Đã ẩn</span>'}</td>
        <td><a class="btn ghost small" href="#/t/prompt/${p.id}">Sửa</a></td></tr>`).join('')}</tbody></table>`
    : '<div class="empty">Chưa có đề nào.</div>'}</div>`;
}

async function viewPromptEdit(ctx) {
  const isNew = ctx.params[0] === 'new';
  let p = {
    task_type: 'task2', category: '', title: '', prompt: '', image_url: '', time_limit_min: 40, min_words: 250,
    hint_questions: '', hint_outline: '', hint_vocab: '', is_active: true,
  };
  let model = '';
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
        <div class="field"><label>Hiện cho học sinh</label><select name="is_active">
          <option value="1" ${p.is_active ? 'selected' : ''}>Có</option><option value="0" ${!p.is_active ? 'selected' : ''}>Không (ẩn)</option></select></div>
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
    if (file.size > 5 * 1024 * 1024) { toast('Ảnh tối đa 5 MB.', 'error'); return; }
    toast('Đang tải ảnh…');
    const path = `${Date.now()}-${file.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
    const { error } = await sb.storage.from('prompt-images').upload(path, file, { contentType: file.type });
    if (error) { toast('Tải ảnh lỗi: ' + error.message, 'error', 6000); return; }
    const { data } = sb.storage.from('prompt-images').getPublicUrl(path);
    form.image_url.value = data.publicUrl;
    prev.src = data.publicUrl; prev.hidden = false;
    toast('Đã tải ảnh', 'ok');
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(form);
    const row = {
      task_type: f.get('task_type'), category: String(f.get('category')).trim(), title: String(f.get('title')).trim(),
      prompt: String(f.get('prompt')).trim(), image_url: String(f.get('image_url')).trim() || null,
      time_limit_min: Number(f.get('time_limit_min')) || 40, min_words: Number(f.get('min_words')) || 0,
      hint_questions: f.get('hint_questions'), hint_outline: f.get('hint_outline'), hint_vocab: f.get('hint_vocab'),
      is_active: f.get('is_active') === '1',
    };
    let pid = p.id;
    if (isNew) {
      const { data, error } = await sb.from('prompts').insert(row).select('id').single();
      if (error) { toast('Lỗi: ' + error.message, 'error'); return; }
      pid = data.id;
    } else {
      const { error } = await sb.from('prompts').update(row).eq('id', pid);
      if (error) { toast('Lỗi: ' + error.message, 'error'); return; }
    }
    const { error: e2 } = await sb.from('prompt_answers').upsert({ prompt_id: pid, model_answer: f.get('model_answer') });
    if (e2) { toast('Lưu bài mẫu lỗi: ' + e2.message, 'error'); return; }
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

async function viewStudents(ctx) {
  const [classes, profiles, subs] = await Promise.all([
    fetchAll(() => sb.from('classes').select('id, code, level').order('code')),
    fetchAll(() => sb.from('profiles').select('id, full_name, username, class_id, created_at').eq('role', 'student').order('full_name')),
    fetchAll(() => sb.from('submissions').select('student_id, status, band_overall, submitted_at').order('submitted_at')),
  ]);
  if (!ctx.alive()) return;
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
    <div class="page-head"><div><h1>Học sinh</h1><p class="muted">${profiles.length} học sinh · ${classes.length} lớp</p></div>
      <button class="btn ghost" id="export-csv">⬇ Xuất danh sách (CSV)</button></div>

    <div class="tabs class-tabs">
      ${classes.map((c) => `<a class="class-tab ${String(c.id) === sel ? 'active' : ''}" href="#/t/students?class=${c.id}">
        <strong>${esc(c.code)}</strong> <span>${esc(c.level)}</span></a>`).join('')}
      ${unassigned.length ? `<a class="class-tab ${sel === 'none' ? 'active' : ''}" href="#/t/students?class=none"><strong>Chưa xếp lớp</strong> <span>${unassigned.length}</span></a>` : ''}
      <button class="class-tab add" id="new-class">+ Lớp mới</button>
    </div>

    ${!classes.length ? '<div class="info-box" style="margin-bottom:16px">Bắt đầu bằng cách bấm <strong>+ Lớp mới</strong> để tạo lớp đầu tiên (vd: mã lớp <code>Oe09</code>, trình độ <code>B1</code>).</div>' : ''}

    ${cls || unassigned.length ? `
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
