// =====================================================================
//  PHẦN GIÁO VIÊN — chỉ tải khi giáo viên đăng nhập (xem loadTeacher trong app.js)
//  Lưu ý: số ?v= trong các dòng import phải trùng với index.html (bump-version.sh tự lo).
// =====================================================================
import { STUDENT_EMAIL_DOMAIN } from './config.js?v=202612161544';
import { CRITERIA, TAGS, countWords, overallBand, esc, fmtDuration, fmtDate, fmtBand, parseChartText, formatChartText } from './core.js?v=202612161544';
import {
  parsePastedFeedback, feedbackHTML, feedbackLegendHTML, wireFeedback, deriveAnnotations, FB_TAGS,
  cleanHTML, cleanPaste, buildDocRows, docToEditor, splitTag,
} from './feedback.js?v=202612161544';
import {
  $app, KIND_LABELS, brainstormViewHTML, chartSVG, confirmBox, errorItemHTML, fetchAll, hasChart, highlightedHTML, lineChart, modal, onCleanup, paintBrainstormView, promptVisualHTML, readingLinksHTML, renderError, renderStats, route, sampleStatusHTML, sb, state, templateLinesHTML, toast, vocabChipsHTML, wireEssayAndList, RICH_COLORS, looksRich, brainstormBoxHTML, mountBrainstorm,
  richClean, richNoColor, flatText, skeleton, plainToRich, caretFlat, setCaretFlat, richToolbarHTML, bindRichToolbar,
} from './app.js?v=202612161544';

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

function dbHint(error) {
  const m = error?.message || String(error);
  if (/column|relation|does not exist|schema cache/i.test(m)) return 'Cơ sở dữ liệu chưa được cập nhật. Hãy chạy lại file schema.sql mới trong Supabase → SQL Editor. (' + m + ')';
  return 'Lỗi: ' + m;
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


const SAMPLE_VIS = { after_submit: 'Sau khi học sinh nộp bài đề này', always: 'Ngay cả trước khi làm bài' };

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

export async function viewQueue(ctx) {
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
export async function viewGrade(ctx) {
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
          <details style="margin-top:10px"><summary class="small">Bài gốc của học sinh</summary><div class="essay-view ${s.content_html ? 'rich' : ''}" style="margin-top:6px">${s.content_html ? richClean(s.content_html) : esc(s.content)}</div></details>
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
          <div class="field"><label>Sửa thành (câu/từ đúng)</label><input type="text" id="ann-corr" placeholder="vd: increased significantly"></div>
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
  const originalHTML = () => (s.content_html
    ? richNoColor(s.content_html)
    : (s.content || '').split(/\n+/).map((x) => x.trim()).filter(Boolean).map((x) => `<p>${esc(x)}</p>`).join(''));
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
export async function viewSamples(ctx) {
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

export async function viewSampleEdit(ctx) {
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

export async function viewPrompts(ctx) {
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

export async function viewPromptEdit(ctx) {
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
        <b>Biểu đồ cột theo năm (dynamic):</b> viết như biểu đồ đường và thêm dòng <code>Hiển thị: cột</code>.<br>
        <b>Biểu đồ cột so sánh (static):</b> như bảng nhưng <code>Loại: bar</code>, thêm <code>Chiều: ngang</code> (hoặc <code>dọc</code>) và <code>Màu: Female #f5a000, Male #8fdab8</code>; mỗi dòng một nhóm <code>Marketing | 120, 80</code>.<br>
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

export async function viewStudents(ctx) {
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

export async function viewClassStats(ctx) {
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
  task1: ['Dynamic', 'Static', 'Line graph', 'Bar chart', 'Bar chart (Dynamic)', 'Pie chart', 'Pie chart (Dynamic)', 'Table', 'Table (Dynamic)', 'Mixed charts', 'Map', 'Process'],
  task2: ['Opinion', 'Discussion', 'Advantages & Disadvantages', 'Problem & Solution', 'Two-part question'],
};

export async function viewTemplates(ctx) {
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
          <textarea id="t-content" rows="9" placeholder="It is often argued that [viết lại ý của đề].&#10;Nowadays, [chủ đề] is…">${esc(v.content)}</textarea>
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
//  ĐANG VIẾT: danh sách học sinh đang làm bài + xem / sửa / nhắn trực tiếp
// =====================================================================
const mmss = (sec) => `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
const LIVE_FRESH_MS = 90 * 1000; // không thấy tín hiệu quá 90 giây → coi như đã rời trang

export async function viewLive(ctx) {
  $app.innerHTML = `
    <div class="page-head"><div><h1>🔴 Đang viết</h1>
      <p class="muted">Học sinh đang làm bài ngay lúc này. Bấm <strong>👀 Xem trực tiếp</strong> để theo dõi từng chữ, sửa bài hoặc nhắn cho học sinh. Học sinh sẽ thấy dòng "Giáo viên đang xem".</p></div>
      <span class="small muted" id="live-upd"></span></div>
    <div class="card" id="live-list"><div class="empty">Đang tải…</div></div>`;
  const [profiles, classes, prompts] = await Promise.all([
    fetchAll(() => sb.from('profiles').select('id, full_name, username, class_id').eq('role', 'student')),
    fetchAll(() => sb.from('classes').select('id, code')).catch(() => []),
    fetchAll(() => sb.from('prompts').select('id, title, task_type')),
  ]);
  if (!ctx.alive()) return;
  const prof = Object.fromEntries(profiles.map((x) => [x.id, x]));
  const code = Object.fromEntries(classes.map((c) => [c.id, c.code]));
  const pr = Object.fromEntries(prompts.map((x) => [x.id, x]));
  const load = async () => {
    const { data, error } = await sb.from('live_sessions').select('*').order('started_at', { ascending: false });
    if (!ctx.alive()) return;
    const box = document.getElementById('live-list');
    if (error) {
      box.innerHTML = `<div class="error-box">Chưa dùng được tính năng này: cơ sở dữ liệu chưa có bảng <code>live_sessions</code>. Hãy chạy đoạn SQL "Xem trực tiếp" trong file schema.sql.<br><span class="small">${esc(error.message)}</span></div>`;
      return;
    }
    const now = Date.now();
    const rows = (data || []).filter((r) => now - new Date(r.last_seen).getTime() < LIVE_FRESH_MS);
    box.innerHTML = rows.length ? `
      <table class="list"><thead><tr><th>Học sinh</th><th>Lớp</th><th>Đề</th><th>Thời gian viết</th><th>Số từ</th><th>Tín hiệu</th><th></th></tr></thead>
      <tbody>${rows.map((r) => { const st = prof[r.student_id] || {}; const p = pr[r.prompt_id] || {}; const ago = Math.round((now - new Date(r.last_seen).getTime()) / 1000); return `<tr>
        <td><strong>${esc(st.full_name || '?')}</strong><div class="small muted">${esc(st.username || '')}</div></td>
        <td>${esc(code[st.class_id] || '')}</td>
        <td><span class="badge ${p.task_type}">${p.task_type === 'task1' ? 'Task 1' : 'Task 2'}</span> ${esc(p.title || '')}</td>
        <td>${mmss(r.elapsed_sec)}</td><td>${r.words}</td>
        <td><span class="live-dot ${ago < 40 ? '' : 'idle'}"></span> <span class="small muted">${ago}s trước</span></td>
        <td><a class="btn small" href="#/t/live/${r.student_id}">👀 Xem trực tiếp</a></td></tr>`; }).join('')}</tbody></table>`
      : '<div class="empty">Hiện không có học sinh nào đang viết bài.<br><span class="small muted">Danh sách tự cập nhật mỗi 10 giây.</span></div>';
    document.getElementById('live-upd').textContent = 'Cập nhật lúc ' + new Date().toLocaleTimeString('vi-VN');
  };
  await load();
  const iv = setInterval(load, 10000);
  onCleanup(() => clearInterval(iv));
}

export async function viewLiveWatch(ctx) {
  const sid = ctx.params[0];
  const [{ data: st }, { data: ls }] = await Promise.all([
    sb.from('profiles').select('id, full_name, username, class_id').eq('id', sid).maybeSingle(),
    sb.from('live_sessions').select('*').eq('student_id', sid).maybeSingle(),
  ]);
  if (!ctx.alive()) return;
  if (!st) { renderError('Không tìm thấy học sinh.'); return; }
  const { data: p } = ls?.prompt_id ? await sb.from('prompts').select('*').eq('id', ls.prompt_id).maybeSingle() : { data: null };
  const tpls = p ? await fetchAll(() => sb.from('sentence_templates').select('id, category, kind, section, content, sort_order').eq('task_type', p.task_type).order('sort_order')).catch(() => []) : [];
  if (!ctx.alive()) return;
  const hintDefs = p ? [[1, 'Câu hỏi gợi mở', p.hint_questions], [2, 'Gợi ý dàn ý', p.hint_outline], [3, 'Từ vựng gợi ý', p.hint_vocab]].filter((h) => (h[2] || '').trim()) : [];
  const canSwitch = p && hasChart(p) && p.image_url;
  $app.innerHTML = `
    <div class="page-head"><div>
      <div class="row" style="gap:8px;margin-bottom:6px"><span class="live-status" id="lv-status"><span class="live-dot idle"></span> Đang kết nối…</span></div>
      <h1>👀 ${esc(st.full_name)} <span class="muted" style="font-size:.6em">${esc(st.username || '')}</span></h1></div>
      <a class="btn ghost" href="#/t/live">← Danh sách đang viết</a></div>
    <div class="live-stats" id="lv-stats"></div>
    <div class="write-layout">
      <aside class="prompt-pane">
        ${p ? `<div class="card"><h3 style="margin-top:0">📄 ${esc(p.title)}</h3><div class="prompt-text">${esc(p.prompt || '')}</div>${promptVisualHTML(p)}</div>` : ''}
        ${p ? `<div class="card remote-card" style="margin-top:12px">
          <h3 style="margin-top:0">🎛 Điều khiển màn hình học sinh</h3>
          ${hintDefs.length ? `<div class="remote-sec"><strong>💡 Gợi ý</strong>
            ${hintDefs.map(([lv, name]) => `<div class="remote-row"><span>Gợi ý ${lv}: ${name}</span><span class="remote-state" data-hstate="${lv}"></span>
              <button type="button" class="btn ghost small" data-rhint="${lv}">Mở cho học sinh</button></div>`).join('')}</div>` : '<p class="small muted">Đề này chưa có gợi ý.</p>'}
          ${canSwitch ? `<div class="remote-sec"><strong>📊 Biểu đồ</strong> <span class="small muted" id="lv-view"></span>
            <div class="row" style="gap:6px;margin-top:6px"><button type="button" class="btn ghost small" data-rview="img">🖼 Cho xem ảnh gốc</button><button type="button" class="btn ghost small" data-rview="chart">👆 Mở biểu đồ gợi ý</button></div></div>` : ''}
          ${tpls.length ? `<div class="remote-sec"><strong>📐 Gửi mẫu câu</strong>
            <div class="row" style="gap:6px;margin-top:6px"><select id="lv-tpl" class="filter-select" style="flex:1;min-width:0">
              ${tpls.map((t) => `<option value="${t.id}">${esc((t.category ? t.category + ' · ' : '') + t.section)}</option>`).join('')}</select>
              <button type="button" class="btn ghost small" id="lv-tpl-prev">Xem</button><button type="button" class="btn small" id="lv-tpl-send">Gửi</button></div>
            <div class="small muted" id="lv-tpl-sent" style="margin-top:4px"></div></div>` : ''}
          <p class="small muted" style="margin:8px 0 0">Gợi ý do bạn mở được ghi là "Giáo viên mở", không tính vào số gợi ý học sinh tự dùng.</p>
        </div>` : ''}
        <div class="card" style="margin-top:12px">
          <h3 style="margin-top:0">💬 Nhắn cho học sinh</h3>
          <textarea id="lv-note" rows="3" placeholder="vd: Overview chưa có xu hướng chính, xem lại nhé! (Enter để gửi, Shift+Enter xuống dòng)"></textarea>
          <div class="row" style="margin-top:8px"><button class="btn orange small" id="lv-send">Gửi</button><span class="small muted">Học sinh thấy ngay trên trang viết bài.</span></div>
          <div id="lv-sent" class="live-notes" style="margin-top:10px" hidden></div>
        </div>
      </aside>
      <div>
        <div id="lv-bs" hidden style="margin-bottom:12px"></div>
        <div id="lv-fields"><div class="empty">Đang chờ dữ liệu từ máy học sinh…<br><span class="small muted">Nếu lâu không thấy, có thể học sinh đã nộp bài hoặc rời trang.</span></div></div>
      </div>
    </div>`;

  const statusEl = document.getElementById('lv-status');
  const setStatus = (html) => { statusEl.innerHTML = html; };
  let fields = []; // [{ el, base, typedAt, timer, pending }]
  let lastSnapAt = 0;
  let done = false;
  try { await sb.realtime?.setAuth?.(); } catch { /* bỏ qua */ }
  const ch = sb.channel('live:' + sid, { config: { private: true, broadcast: { self: false } } });

  const sendEdit = (i) => {
    const f = fields[i];
    f.timer = null;
    const cur = flatText(f.el), sk = skeleton(f.el);
    if (sk !== f.baseSkel) {
      // đổi định dạng / xuống dòng / gạch đầu dòng → gửi cả ô
      ch.send({ type: 'broadcast', event: 'html-edit', payload: { field: i, html: richClean(f.el.innerHTML), baseFlat: f.baseFlat } });
    } else if (cur !== f.baseFlat) {
      const base = f.baseFlat;
      let a = 0;
      while (a < base.length && a < cur.length && base[a] === cur[a]) a++;
      let b = 0;
      while (b < base.length - a && b < cur.length - a && base[base.length - 1 - b] === cur[cur.length - 1 - b]) b++;
      ch.send({ type: 'broadcast', event: 'edit', payload: {
        field: i, from: a, old: base.slice(a, base.length - b), text: cur.slice(a, cur.length - b), ctx: base.slice(Math.max(0, a - 20), a),
      } });
    }
    f.baseFlat = cur; f.baseSkel = sk;
  };
  let lastEd = null;
  const setField = (f, html) => {
    if (f.el.innerHTML === html) { f.baseFlat = flatText(f.el); f.baseSkel = skeleton(f.el); return; }
    const focused = document.activeElement === f.el;
    const c = focused ? caretFlat(f.el) : null;
    f.el.innerHTML = html;
    if (c) setCaretFlat(f.el, c.map((x) => Math.min(x, flatText(f.el).length)));
    f.baseFlat = flatText(f.el); f.baseSkel = skeleton(f.el);
  };
  const fdHtml = (fd) => richClean(fd.html != null ? fd.html : plainToRich(fd.text));
  const build = (snap) => {
    const box = document.getElementById('lv-fields');
    box.innerHTML = `<div class="rich-toolbar rt-bar" id="lv-rt">${richToolbarHTML()}</div>` + snap.fields.map((fd, i) => `
      <div class="g-part"><div class="g-head"><strong>${esc(fd.label)}</strong><span class="g-wc small muted" data-lwc="${i}"></span></div>
        <div class="lv-ed essay-rich" data-lf="${i}" contenteditable="true" spellcheck="false" style="min-height:${snap.fields.length > 1 ? 7 : 24}em"></div></div>`).join('');
    fields = snap.fields.map((fd, i) => {
      const el = box.querySelector(`[data-lf="${i}"]`);
      const f = { el, baseFlat: '', baseSkel: '', typedAt: 0, timer: null, pending: null };
      el.innerHTML = fdHtml(fd);
      f.baseFlat = flatText(el); f.baseSkel = skeleton(el);
      el.addEventListener('focus', () => { lastEd = el; });
      el.addEventListener('input', () => {
        f.typedAt = Date.now();
        if (f.timer) clearTimeout(f.timer);
        f.timer = setTimeout(() => sendEdit(i), 500);
      });
      return f;
    });
    lastEd = fields[0]?.el || null;
    bindRichToolbar(document.getElementById('lv-rt'), () => lastEd);
  };
  const applySnap = (snap) => {
    if (!snap || !Array.isArray(snap.fields)) return;
    lastSnapAt = Date.now();
    if (fields.length !== snap.fields.length) build(snap);
    snap.fields.forEach((fd, i) => {
      const f = fields[i];
      document.querySelector(`[data-lwc="${i}"]`).textContent = countWords(fd.text) + ' từ';
      // giáo viên đang gõ ở ô này → giữ lại, cập nhật sau khi dừng gõ
      if (f.timer || Date.now() - f.typedAt < 1500) { f.pending = fdHtml(fd); return; }
      f.pending = null;
      setField(f, fdHtml(fd));
    });
    const over = snap.limit && snap.elapsed > snap.limit;
    document.getElementById('lv-stats').innerHTML = `
      <span>⏱ ${mmss(snap.elapsed)}${snap.limit ? ` / ${mmss(snap.limit)}` : ''} ${over ? '<b class="over">quá giờ</b>' : ''}</span>
      <span>📝 ${snap.words} từ</span><span>📋 dán ${snap.paste}</span><span>↗️ rời trang ${snap.tabs}</span>${snap.guided ? '<span>🧩 viết theo khung</span>' : ''}`;
    if (!done) setStatus('<span class="live-dot"></span> Đang xem trực tiếp');
    hintDefs.forEach(([lv]) => {
      const own = (snap.hints || []).includes(lv), byT = (snap.teacherHints || []).includes(lv);
      const el = document.querySelector(`[data-hstate="${lv}"]`);
      if (el) el.innerHTML = own ? '<span class="badge">✅ HS tự mở</span>' : byT ? '<span class="badge graded">👩‍🏫 Bạn đã mở</span>' : '<span class="small muted">chưa mở</span>';
      const b = document.querySelector(`[data-rhint="${lv}"]`);
      if (b) b.disabled = own || byT;
    });
    const vw = document.getElementById('lv-view');
    if (vw) vw.textContent = snap.view === 'chart' ? '· HS đang xem biểu đồ gợi ý' : '· HS đang xem ảnh gốc';
    const ts = document.getElementById('lv-tpl-sent');
    if (ts) ts.textContent = (snap.tpls || []).length ? 'Đã gửi: ' + snap.tpls.join(', ') : '';
  };
  const sentBox = document.getElementById('lv-sent');
  const sendNote = () => {
    const ta = document.getElementById('lv-note');
    const text = ta.value.trim();
    if (!text) return;
    ch.send({ type: 'broadcast', event: 'note', payload: { text } });
    sentBox.hidden = false;
    sentBox.insertAdjacentHTML('afterbegin', `<div class="live-note"><span class="small muted">${new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}</span> ${esc(text)}</div>`);
    ta.value = '';
    toast('Đã gửi cho học sinh', 'ok', 1800);
  };
  document.getElementById('lv-send').addEventListener('click', sendNote);
  $app.querySelectorAll('[data-rhint]').forEach((b) => b.addEventListener('click', () => {
    ch.send({ type: 'broadcast', event: 'open-hint', payload: { lv: Number(b.dataset.rhint) } });
    b.disabled = true;
    toast(`Đã mở Gợi ý ${b.dataset.rhint} trên màn hình học sinh`, 'ok', 2000);
  }));
  $app.querySelectorAll('[data-rview]').forEach((b) => b.addEventListener('click', () => {
    ch.send({ type: 'broadcast', event: 'show-view', payload: { view: b.dataset.rview } });
  }));
  const tplOf = () => tpls.find((t) => t.id === Number(document.getElementById('lv-tpl').value));
  document.getElementById('lv-tpl-prev')?.addEventListener('click', () => {
    const t = tplOf(); if (!t) return;
    modal({ title: esc(t.section), wide: true, body: `<div class="tpl-lines">${templateLinesHTML(t.content)}</div>` });
  });
  document.getElementById('lv-tpl-send')?.addEventListener('click', () => {
    const t = tplOf(); if (!t) return;
    ch.send({ type: 'broadcast', event: 'send-tpl', payload: { section: t.section, content: t.content } });
    toast(`Đã gửi "${t.section}" cho học sinh`, 'ok', 2200);
  });
  document.getElementById('lv-note').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendNote(); } });

  // ----- Brainstorming space: xem + sửa (chữ, định dạng, vẽ, tẩy)
  let bsCtl = null, bsTypedAt = 0, bsTimer = null, bsPending = null;
  const sendBsEdit = () => {
    bsTimer = null;
    ch.send({ type: 'broadcast', event: 'bs-edit', payload: { bs: bsCtl.get() } });
  };
  const applyBs = (bs) => {
    if (!bs) return;
    if (!bsCtl) {
      const box = document.getElementById('lv-bs');
      box.hidden = false;
      box.innerHTML = brainstormBoxHTML();
      box.querySelector('.bs-head .small').textContent = 'Bạn có thể gõ, định dạng, vẽ, tẩy: học sinh thấy ngay.';
      bsCtl = mountBrainstorm(null, {
        onChange: () => { bsTypedAt = Date.now(); if (bsTimer) clearTimeout(bsTimer); bsTimer = setTimeout(sendBsEdit, 600); },
        onPaste: () => true,
      });
      bsCtl.enable();
    }
    // đang sửa → giữ lại, cập nhật sau khi ngừng tay
    if (bsTimer || Date.now() - bsTypedAt < 1500) { bsPending = bs; return; }
    bsPending = null;
    bsCtl.set(bs, { width: Number(bs.w) || undefined });
  };
  ch.on('broadcast', { event: 'bs' }, ({ payload }) => applyBs(payload?.bs))
    .on('broadcast', { event: 'snap' }, ({ payload }) => applySnap(payload))
    .on('broadcast', { event: 'submitted' }, ({ payload }) => {
      done = true;
      setStatus('✅ Học sinh đã nộp bài');
      document.getElementById('lv-fields').insertAdjacentHTML('afterbegin', `<div class="info-box" style="margin-bottom:10px">✅ Học sinh vừa nộp bài. <a href="#/t/grade/${Number(payload?.id)}">Mở trang chấm bài →</a></div>`);
      fields.forEach((f) => { f.el.contentEditable = 'false'; });
    })
    .on('broadcast', { event: 'edit-conflict' }, ({ payload }) => {
      const f = fields[Number(payload?.field) || 0];
      if (f) { f.typedAt = 0; if (f.timer) { clearTimeout(f.timer); f.timer = null; } }
      toast('Học sinh vừa gõ đúng lúc bạn đổi định dạng, nên định dạng chưa được áp dụng (không mất chữ nào). Khung đã cập nhật: hãy làm lại.', 'warn', 6000);
    })
    .on('broadcast', { event: 'left' }, () => { if (!done) setStatus('<span class="live-dot idle"></span> Học sinh đã rời trang viết bài (bài nháp vẫn được lưu trên máy học sinh)'); })
    .subscribe((status) => {
      if (status === 'SUBSCRIBED') ch.send({ type: 'broadcast', event: 'watch', payload: { hello: true } });
      else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') setStatus('⚠️ Không kết nối được kênh trực tiếp (kiểm tra đã chạy SQL "Xem trực tiếp" chưa).');
    });
  // nhắc học sinh "vẫn đang xem" + áp các cập nhật bị giữ lại khi giáo viên dừng gõ
  const iv = setInterval(() => {
    ch.send({ type: 'broadcast', event: 'watch', payload: bsCtl ? {} : { hello: true } });
    if (!done && lastSnapAt && Date.now() - lastSnapAt > 60000) setStatus('<span class="live-dot idle"></span> Chưa thấy học sinh gõ thêm trong 1 phút');
  }, 10000);
  const ivFlush = setInterval(() => {
    if (bsPending && !bsTimer && Date.now() - bsTypedAt >= 1500) { const b = bsPending; bsPending = null; bsCtl.set(b, { width: Number(b.w) || undefined }); }
    fields.forEach((f) => {
      if (f.pending !== null && !f.timer && Date.now() - f.typedAt >= 1500) { const t = f.pending; f.pending = null; setField(f, t); }
    });
  }, 1000);
  onCleanup(() => {
    clearInterval(iv); clearInterval(ivFlush);
    fields.forEach((f) => { if (f.timer) { clearTimeout(f.timer); sendEdit(fields.indexOf(f)); } });
    if (bsTimer) { clearTimeout(bsTimer); sendBsEdit(); }
    ch.send({ type: 'broadcast', event: 'unwatch', payload: {} });
    sb.removeChannel(ch);
  });
}

// =====================================================================
//  READING: tải bài học HTML lên, mở cho lớp / từng học sinh, xem tiến độ
// =====================================================================
const READING_MAX = 1.5 * 1024 * 1024;
function readingTitleOf(html, fallback) {
  const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const t = m ? m[1].replace(/\s+/g, ' ').trim() : '';
  return t || fallback.replace(/\.html?$/i, '').replace(/[_-]+/g, ' ');
}
function readingDescOf(html) {
  const m = html.match(/<meta[^>]+name=["'](?:description|claude:search)["'][^>]*content=["']([^"']*)["']/i);
  if (!m) return '';
  const d = m[1].trim();
  return d.length <= 220 ? d : d.slice(0, 220).replace(/\s+\S*$/, '') + '…';
}
function pickHtmlFile() {
  return new Promise((resolve) => {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = '.html,.htm,text/html';
    inp.addEventListener('change', async () => {
      const f = inp.files?.[0];
      if (!f) { resolve(null); return; }
      if (f.size > READING_MAX) { toast('File quá lớn (tối đa 1,5 MB). Bài học có ảnh nặng nên nén ảnh trước.', 'error', 7000); resolve(null); return; }
      const html = await f.text();
      if (!/<(html|body|script|style|div|p)\b/i.test(html)) { toast('File này không giống một trang HTML.', 'error', 6000); resolve(null); return; }
      resolve({ html, name: f.name });
    });
    inp.click();
  });
}

export async function viewReadingAdmin(ctx) {
  const [lessons, access, classes, students, progress] = await Promise.all([
    fetchAll(() => sb.from('reading_lessons').select('id, title, description, sort_order, created_at, updated_at').order('sort_order').order('id')),
    fetchAll(() => sb.from('reading_access').select('id, lesson_id, class_id, student_id')),
    fetchAll(() => sb.from('classes').select('id, code, level').order('code')),
    fetchAll(() => sb.from('profiles').select('id, full_name, username, class_id').eq('role', 'student').order('full_name')),
    fetchAll(() => sb.from('reading_progress').select('student_id, lesson_id, correct, total, updated_at')),
  ]).catch((e) => {
    if (/reading_/.test(e?.message || '')) throw new Error('CSDL chưa có bảng Reading. Hãy chạy đoạn SQL "READING" trong supabase/schema.sql (Supabase → SQL Editor).');
    throw e;
  });
  if (!ctx.alive()) return;
  const sOf = Object.fromEntries(students.map((x) => [x.id, x]));
  const cOf = Object.fromEntries(classes.map((x) => [x.id, x]));

  const lessonHTML = (l, i) => {
    const acc = access.filter((a) => a.lesson_id === l.id);
    const clsOpen = new Set(acc.filter((a) => a.class_id).map((a) => a.class_id));
    const stuRows = acc.filter((a) => a.student_id);
    const stuOpen = new Set(stuRows.map((a) => a.student_id));
    const who = students.filter((s) => stuOpen.has(s.id) || clsOpen.has(s.class_id));
    const pOf = Object.fromEntries(progress.filter((p) => p.lesson_id === l.id).map((p) => [p.student_id, p]));
    const started = who.filter((s) => pOf[s.id]).length;
    return `
    <div class="card reading-admin" data-lesson="${l.id}">
      <div class="row" style="align-items:flex-start;gap:14px;flex-wrap:wrap">
        <div class="reading-ico">📖</div>
        <div style="flex:1;min-width:240px"><h3 style="margin:0 0 4px">${esc(l.title || 'Bài đọc')}</h3>
          ${l.description ? `<p class="small muted" style="margin:0 0 4px">${esc(l.description)}</p>` : ''}
          <span class="small muted">Cập nhật ${fmtDate(l.updated_at || l.created_at)}</span></div>
        <div class="row" style="gap:6px;flex-wrap:wrap">
          <a class="btn ghost small" href="#/reading/${l.id}">👁 Xem thử</a>
          <button class="btn ghost small" data-redit="${l.id}">✏️ Đổi tên</button>
          <button class="btn ghost small" data-rfile="${l.id}">📄 Thay file</button>
          ${i > 0 ? `<button class="btn ghost small" data-rup="${l.id}" title="Đưa lên trên">↑</button>` : ''}
          <button class="btn ghost small danger" data-rdel="${l.id}">🗑</button>
        </div>
      </div>
      <div class="reading-access">
        <div><span class="small muted">Mở cho lớp:</span>
          ${classes.length ? classes.map((c) => `<button type="button" class="chip-btn ${clsOpen.has(c.id) ? 'active' : ''}" data-rcls="${c.id}">${clsOpen.has(c.id) ? '✓ ' : ''}${esc(c.code)}</button>`).join('') : '<span class="small muted">Chưa có lớp</span>'}</div>
        <div><span class="small muted">Mở cho riêng học sinh:</span>
          ${stuRows.map((a) => `<span class="chip-btn active">${esc(sOf[a.student_id]?.full_name || '?')}${sOf[a.student_id]?.class_id ? ` <small>(${esc(cOf[sOf[a.student_id].class_id]?.code || '')})</small>` : ''} <button type="button" class="x" data-rstu-del="${a.id}" title="Đóng bài với học sinh này">×</button></span>`).join('')}
          <select class="filter-select small" data-rstu-add="${l.id}"><option value="">+ Thêm học sinh…</option>
            ${students.filter((s) => !stuOpen.has(s.id)).map((s) => `<option value="${s.id}">${esc(s.full_name)}${s.class_id ? ` (${esc(cOf[s.class_id]?.code || '')})` : ''}</option>`).join('')}</select></div>
      </div>
      ${who.length ? `<details class="reading-prog-box"><summary>📊 Tiến độ: ${started}/${who.length} học sinh đã làm</summary>
        <table class="list"><thead><tr><th>Học sinh</th><th>Lớp</th><th>Kết quả</th><th>Lần cuối</th></tr></thead><tbody>
        ${who.map((s) => { const p = pOf[s.id]; const pct = p?.total ? Math.round((p.correct / p.total) * 100) : 0; return `<tr><td>${esc(s.full_name)}</td><td>${esc(cOf[s.class_id]?.code || '')}</td>
          <td>${p ? `<div class="reading-prog"><span><i style="width:${pct}%"></i></span><small>${p.correct}/${p.total} đúng</small></div>` : '<span class="muted small">Chưa mở bài</span>'}</td>
          <td class="small muted">${p ? fmtDate(p.updated_at) : ''}</td></tr>`; }).join('')}
        </tbody></table></details>` : '<p class="small muted" style="margin:10px 0 0">Chưa mở cho ai: học sinh chưa thấy bài này.</p>'}
    </div>`;
  };

  $app.innerHTML = `
    <div class="page-head"><div><h1>📖 Reading</h1>
      <p class="muted">Tải bài học dạng file .html lên, rồi bấm tên lớp (hoặc chọn từng học sinh) để mở bài. Học sinh chỉ thấy và tải được bài đã mở cho mình; bài chỉ tải khi học sinh bấm vào học, nên không làm chậm trang.</p></div>
      <button class="btn" id="r-add">➕ Thêm bài (file .html)</button></div>
    ${lessons.length ? lessons.map(lessonHTML).join('') : '<div class="card empty">Chưa có bài Reading nào. Bấm “Thêm bài” để tải file .html lên.</div>'}`;

  const reload = () => { if (ctx.alive()) viewReadingAdmin(ctx); };
  const fail = (e) => { toast('Không lưu được: ' + e.message, 'error', 7000); };

  document.getElementById('r-add').addEventListener('click', async () => {
    const f = await pickHtmlFile(); if (!f) return;
    const title = readingTitleOf(f.html, f.name);
    const maxSort = lessons.reduce((m, l) => Math.max(m, l.sort_order || 0), 0);
    const { error } = await sb.from('reading_lessons').insert({ title, description: readingDescOf(f.html), html: f.html, sort_order: maxSort + 1 });
    if (error) { fail(error); return; }
    toast(`Đã thêm “${title}”. Bấm tên lớp để mở bài cho học sinh.`, 'ok', 5000); reload();
  });
  $app.querySelectorAll('[data-rfile]').forEach((b) => b.addEventListener('click', async () => {
    const f = await pickHtmlFile(); if (!f) return;
    if (!await confirmBox('Thay file bài học?', '<p>Nội dung bài sẽ được thay bằng file mới. Bài làm đã lưu của học sinh vẫn giữ (nếu file mới đổi câu hỏi, có thể lệch).</p>', 'Thay file')) return;
    const { error } = await sb.from('reading_lessons').update({ html: f.html, updated_at: new Date().toISOString() }).eq('id', Number(b.dataset.rfile));
    if (error) { fail(error); return; }
    toast('Đã thay file.', 'ok'); reload();
  }));
  $app.querySelectorAll('[data-redit]').forEach((b) => b.addEventListener('click', async () => {
    const l = lessons.find((x) => x.id === Number(b.dataset.redit));
    const vals = { t: l.title, d: l.description };
    const ok = await modal({
      title: 'Tên và mô tả bài',
      body: `<div class="field"><label>Tên bài</label><input id="rt" value="${esc(l.title)}"></div>
        <div class="field"><label>Mô tả ngắn (học sinh thấy)</label><textarea id="rd" rows="3">${esc(l.description)}</textarea></div>`,
      actions: [{ label: 'Huỷ', value: null, cls: 'ghost' }, { label: 'Lưu', value: 'ok' }],
      onMount: (w) => {
        const rt = w.querySelector('#rt'), rd = w.querySelector('#rd');
        rt.addEventListener('input', () => { vals.t = rt.value.trim(); });
        rd.addEventListener('input', () => { vals.d = rd.value.trim(); });
      },
    });
    if (ok !== 'ok') return;
    const { error } = await sb.from('reading_lessons').update({ title: vals.t || l.title, description: vals.d, updated_at: new Date().toISOString() }).eq('id', l.id);
    if (error) { fail(error); return; }
    reload();
  }));
  $app.querySelectorAll('[data-rup]').forEach((b) => b.addEventListener('click', async () => {
    const i = lessons.findIndex((x) => x.id === Number(b.dataset.rup)); if (i < 1) return;
    const a = lessons[i], c = lessons[i - 1];
    const [r1, r2] = await Promise.all([
      sb.from('reading_lessons').update({ sort_order: i - 1 }).eq('id', a.id),
      sb.from('reading_lessons').update({ sort_order: i }).eq('id', c.id),
    ]);
    if (r1.error || r2.error) { fail(r1.error || r2.error); return; }
    await Promise.all(lessons.filter((x, j) => j !== i && j !== i - 1 && x.sort_order !== j).map((x) => sb.from('reading_lessons').update({ sort_order: lessons.indexOf(x) }).eq('id', x.id)));
    reload();
  }));
  $app.querySelectorAll('[data-rdel]').forEach((b) => b.addEventListener('click', async () => {
    const l = lessons.find((x) => x.id === Number(b.dataset.rdel));
    if (!await confirmBox('Xoá bài Reading?', `<p>Xoá hẳn “${esc(l.title)}” và toàn bộ bài làm, tiến độ của học sinh với bài này. <b>Không khôi phục được.</b></p>`, 'Xoá hẳn', 'danger')) return;
    const { error } = await sb.from('reading_lessons').delete().eq('id', l.id);
    if (error) { fail(error); return; }
    toast('Đã xoá bài.', 'ok'); reload();
  }));
  $app.querySelectorAll('[data-rcls]').forEach((b) => b.addEventListener('click', async () => {
    const lid = Number(b.closest('[data-lesson]').dataset.lesson), cid = Number(b.dataset.rcls);
    const row = access.find((a) => a.lesson_id === lid && a.class_id === cid);
    b.disabled = true;
    const { error } = row ? await sb.from('reading_access').delete().eq('id', row.id) : await sb.from('reading_access').insert({ lesson_id: lid, class_id: cid });
    if (error) { b.disabled = false; fail(error); return; }
    toast(row ? `Đã đóng bài với lớp ${cOf[cid]?.code}` : `Đã mở bài cho lớp ${cOf[cid]?.code}`, 'ok'); reload();
  }));
  $app.querySelectorAll('[data-rstu-add]').forEach((sel) => sel.addEventListener('change', async () => {
    if (!sel.value) return;
    const { error } = await sb.from('reading_access').insert({ lesson_id: Number(sel.dataset.rstuAdd), student_id: sel.value });
    if (error) { fail(error); return; }
    toast(`Đã mở bài cho ${sOf[sel.value]?.full_name}`, 'ok'); reload();
  }));
  $app.querySelectorAll('[data-rstu-del]').forEach((b) => b.addEventListener('click', async () => {
    const { error } = await sb.from('reading_access').delete().eq('id', Number(b.dataset.rstuDel));
    if (error) { fail(error); return; }
    reload();
  }));
}
