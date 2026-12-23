// Các hàm/hằng số dùng chung (không phụ thuộc giao diện)

export const CRITERIA = {
  TA:  { short: 'TA',  name: 'Task Achievement / Response', vi: 'Hoàn thành yêu cầu đề', color: '#db2777' },
  CC:  { short: 'CC',  name: 'Coherence & Cohesion',        vi: 'Mạch lạc & liên kết',  color: '#9333ea' },
  LR:  { short: 'LR',  name: 'Lexical Resource',            vi: 'Từ vựng',              color: '#2563eb' },
  GRA: { short: 'GRA', name: 'Grammatical Range & Accuracy', vi: 'Ngữ pháp',            color: '#ea580c' },
};

// Danh sách lỗi theo tiêu chí. Có thể thêm/bớt tuỳ ý (giữ nguyên "code" của lỗi cũ để thống kê không bị lệch).
export const TAGS = {
  TA: [
    ['off_topic', 'Lạc đề / hiểu sai đề'],
    ['partial', 'Chưa trả lời đủ các phần của đề'],
    ['no_position', 'Quan điểm không rõ ràng / không nhất quán'],
    ['underdeveloped', 'Ý chưa được phát triển, giải thích'],
    ['no_example', 'Thiếu ví dụ, dẫn chứng'],
    ['irrelevant', 'Thông tin không liên quan'],
    ['no_overview', 'Thiếu overview (Task 1)'],
    ['data_error', 'Số liệu sai / thiếu so sánh (Task 1)'],
    ['word_count', 'Thiếu số từ'],
    ['ta_other', 'Khác'],
  ],
  CC: [
    ['paragraphing', 'Chia đoạn chưa hợp lý'],
    ['topic_sentence', 'Thiếu / yếu câu chủ đề'],
    ['logic_jump', 'Lập luận nhảy cóc, thiếu liên kết ý'],
    ['linking_misuse', 'Dùng từ nối sai'],
    ['linking_overuse', 'Lạm dụng / lặp từ nối'],
    ['referencing', 'Đại từ, tham chiếu không rõ'],
    ['conclusion', 'Kết bài yếu / thiếu'],
    ['cc_other', 'Khác'],
  ],
  LR: [
    ['word_choice', 'Dùng từ sai nghĩa'],
    ['collocation', 'Sai collocation (kết hợp từ)'],
    ['word_form', 'Sai dạng từ (noun/verb/adj/adv)'],
    ['spelling', 'Sai chính tả'],
    ['repetition', 'Lặp từ'],
    ['informal', 'Văn phong không trang trọng'],
    ['limited_range', 'Từ vựng đơn giản, ít đa dạng'],
    ['lr_other', 'Khác'],
  ],
  GRA: [
    ['tense', 'Sai thì'],
    ['sva', 'Hoà hợp chủ ngữ – động từ'],
    ['article', 'Mạo từ (a/an/the)'],
    ['plural', 'Số ít / số nhiều'],
    ['preposition', 'Giới từ'],
    ['sentence_structure', 'Cấu trúc câu sai'],
    ['run_on', 'Câu chạy dài / nối câu sai dấu'],
    ['fragment', 'Câu cụt (thiếu thành phần)'],
    ['punctuation', 'Dấu câu'],
    ['limited_structures', 'Ít cấu trúc câu phức'],
    ['gra_other', 'Khác'],
  ],
};

export function tagLabel(criterion, code) {
  const t = (TAGS[criterion] || []).find(([c]) => c === code);
  return t ? t[1] : code;
}

// Đếm từ kiểu IELTS (đơn giản): chuỗi ký tự không chứa khoảng trắng
export function countWords(text) {
  const m = (text || '').trim().match(/\S+/g);
  return m ? m.length : 0;
}

// Làm tròn band tổng theo quy tắc IELTS: .25 → .5, .75 → lên số nguyên
export function overallBand(ta, cc, lr, gra) {
  const vals = [ta, cc, lr, gra].map(Number);
  if (vals.some((v) => !Number.isFinite(v))) return null;
  const avg = vals.reduce((a, b) => a + b, 0) / 4;
  const base = Math.floor(avg);
  const frac = avg - base;
  if (frac < 0.25) return base;
  if (frac < 0.75) return base + 0.5;
  return base + 1;
}

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

export function fmtDuration(sec) {
  sec = Math.max(0, Math.round(sec || 0));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function fmtDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' }) +
    ' ' + d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
}

export function fmtBand(v) {
  if (v === null || v === undefined || v === '') return '–';
  return Number(v).toFixed(1);
}

// Chia văn bản thành các đoạn để tô màu lỗi.
// Trả về [{start, end, text, anns: [annotation...]}] phủ kín toàn bộ văn bản.
export function buildSegments(text, annotations) {
  const len = text.length;
  const valid = (annotations || []).filter(
    (a) => a.start_offset >= 0 && a.end_offset <= len && a.end_offset > a.start_offset
  );
  const cuts = new Set([0, len]);
  valid.forEach((a) => { cuts.add(a.start_offset); cuts.add(a.end_offset); });
  const points = [...cuts].sort((a, b) => a - b);
  const segs = [];
  for (let i = 0; i < points.length - 1; i++) {
    const start = points[i];
    const end = points[i + 1];
    if (end <= start) continue;
    const anns = valid.filter((a) => a.start_offset <= start && a.end_offset >= end);
    segs.push({ start, end, text: text.slice(start, end), anns });
  }
  return segs;
}

// Tạo "bài đã sửa": thay đoạn sai bằng phần sửa của giáo viên (bỏ qua lỗi chồng lấn)
// Trả về [{type: 'text'|'fix', text, ann?}]
export function applyCorrections(text, annotations) {
  const list = (annotations || [])
    .filter((a) => a.end_offset > a.start_offset && a.end_offset <= text.length && (a.correction || '').trim())
    .sort((a, b) => a.start_offset - b.start_offset || b.end_offset - a.end_offset);
  const out = [];
  let pos = 0;
  for (const a of list) {
    if (a.start_offset < pos) continue;
    if (a.start_offset > pos) out.push({ type: 'text', text: text.slice(pos, a.start_offset) });
    out.push({ type: 'fix', text: a.correction, ann: a });
    pos = a.end_offset;
  }
  if (pos < text.length) out.push({ type: 'text', text: text.slice(pos) });
  return out;
}

// Gom thống kê lỗi từ danh sách annotation
export function aggregateErrors(annotations) {
  const byCrit = { TA: 0, CC: 0, LR: 0, GRA: 0 };
  const byTag = {};
  (annotations || []).forEach((a) => {
    if (byCrit[a.criterion] !== undefined) byCrit[a.criterion]++;
    const key = a.criterion + ':' + a.tag;
    if (!byTag[key]) byTag[key] = { criterion: a.criterion, tag: a.tag, count: 0, examples: [] };
    byTag[key].count++;
    if (byTag[key].examples.length < 3) byTag[key].examples.push(a);
  });
  const tags = Object.values(byTag).sort((a, b) => b.count - a.count);
  return { byCrit, tags, total: (annotations || []).length };
}

// =====================================================================
//  BIỂU ĐỒ ĐƯỜNG (dynamic chart)
// =====================================================================
export const CHART_COLORS = ['#222222', '#2fae3a', '#e0303d', '#2563eb', '#9333ea', '#ea580c'];

// Bước chia trục "đẹp" để có khoảng `target` vạch
export function niceStep(range, target = 6) {
  const raw = range / target;
  const pow = 10 ** Math.floor(Math.log10(raw || 1));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * pow >= raw) return m * pow;
  return 10 * pow;
}

// Đọc dữ liệu biểu đồ dạng chữ:
//   Tiêu đề: ...
//   Đơn vị: %
//   USA | #222222 | 1940: 9, 1960: 10, 1980: 15
export function parseChartText(text) {
  const lines = String(text || '').split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.some((l) => /^(loại|loai|type)\s*:\s*(table|bảng|bang|bar|cột|cot)/i.test(l) || /^(cột|cot|columns?)\s*:/i.test(l))) return parseTableText(lines);
  if (lines.some((l) => /^(nhóm|nhom|groups?)\s*:/i.test(l) || /^(loại|loai|type)\s*:\s*(pie|tròn|tron)/i.test(l))) return parsePieText(lines);
  const chart = { type: 'line', title: '', unit: '', series: [] };
  for (const line of lines) {
    // "Hiển thị: cột" → vẽ thành biểu đồ cột theo năm (vẫn phân tích xu hướng như biểu đồ đường)
    const disp = line.match(/^(hiển thị|hien thi|display)\s*:\s*(.*)$/i);
    if (disp) { if (/bar|cột|cot/i.test(disp[2])) chart.display = 'bar'; continue; }
    const meta = line.match(/^(tiêu đề|tieu de|title|đơn vị|don vi|unit)\s*:\s*(.*)$/i);
    if (meta) {
      if (/^(tiêu đề|tieu de|title)$/i.test(meta[1])) chart.title = meta[2].trim();
      else chart.unit = meta[2].trim();
      continue;
    }
    const parts = line.split('|').map((x) => x.trim());
    if (parts.length < 2) throw new Error(`Dòng không đúng định dạng: "${line}"`);
    const name = parts[0];
    const color = parts.length >= 3 && /^#?[0-9a-f]{3,8}$/i.test(parts[1]) ? (parts[1].startsWith('#') ? parts[1] : '#' + parts[1]) : '';
    const dataPart = parts[parts.length - 1];
    const points = dataPart.split(/[,;]/).map((x) => x.trim()).filter(Boolean).map((pair) => {
      const m = pair.match(/^(-?\d+(?:\.\d+)?)\s*[:=]\s*(-?\d+(?:[.,]\d+)?)$/);
      if (!m) throw new Error(`Không đọc được điểm "${pair}" của ${name}. Viết dạng năm: giá trị, vd 1940: 9`);
      return [Number(m[1]), Number(m[2].replace(',', '.'))];
    }).sort((a, b) => a[0] - b[0]);
    if (points.length < 2) throw new Error(`${name} cần ít nhất 2 điểm.`);
    chart.series.push({ name, color: color || CHART_COLORS[chart.series.length % CHART_COLORS.length], points });
  }
  if (!chart.series.length) throw new Error('Chưa có đường nào.');
  return chart;
}

// Biểu đồ tròn:
//   Loại: pie
//   Tiêu đề: ...
//   Đơn vị: %
//   Nhóm: 10–17 #1f3b6e, 18–34 #fbd23c, 35–49 #2f8ac4
//   Facebook | 14, 29, 30
function parsePieText(lines) {
  const chart = { type: 'pie', title: '', unit: '%', categories: [], series: [] };
  for (const line of lines) {
    const meta = line.match(/^(tiêu đề|tieu de|title|đơn vị|don vi|unit|loại|loai|type|nhóm|nhom|groups?)\s*:\s*(.*)$/i);
    if (meta) {
      const k = meta[1].toLowerCase();
      if (/^(tiêu đề|tieu de|title)$/.test(k)) chart.title = meta[2].trim();
      else if (/^(đơn vị|don vi|unit)$/.test(k)) chart.unit = meta[2].trim();
      else if (/^(nhóm|nhom|group|groups)$/.test(k)) {
        chart.categories = meta[2].split(',').map((x) => x.trim()).filter(Boolean).map((x, i) => {
          const m = x.match(/^(.*?)\s*(#[0-9a-f]{3,8})?$/i);
          return { name: m[1].trim(), color: m[2] || CHART_COLORS[(i + 1) % CHART_COLORS.length] };
        });
      }
      continue;
    }
    const parts = line.split('|').map((x) => x.trim());
    if (parts.length < 2) throw new Error(`Dòng không đúng định dạng: "${line}"`);
    const values = parts[parts.length - 1].split(/[,;]/).map((x) => x.trim()).filter(Boolean).map((v) => {
      const n = Number(v.replace('%', '').replace(',', '.'));
      if (!Number.isFinite(n)) throw new Error(`Không đọc được giá trị "${v}" của ${parts[0]}.`);
      return n;
    });
    chart.series.push({ name: parts[0], values });
  }
  if (!chart.categories.length) throw new Error('Thiếu dòng "Nhóm: …" (tên các nhóm, vd: Nhóm: 10–17, 18–34, 35–49).');
  if (!chart.series.length) throw new Error('Chưa có biểu đồ tròn nào (vd: Facebook | 14, 29, 30).');
  chart.series.forEach((s) => {
    if (s.values.length !== chart.categories.length) throw new Error(`${s.name} có ${s.values.length} giá trị nhưng có ${chart.categories.length} nhóm.`);
  });
  return chart;
}

// Bảng số liệu:
//   Loại: table
//   Đơn vị: hours
//   Cột: Women, Men
//   # Tên bảng 1
//   Greece | 39.9, 42.5
//   # Tên bảng 2 ...
//   Cột phụ: % change (chỉ để hiển thị, không bấm được)  →  Greece | 39.9, 42.5 | +10.2%
function parseTableText(lines) {
  const chart = { type: 'table', title: '', unit: '', decimals: 0, series: [] };
  let columns = [];
  let extra = [];
  let cur = null;
  const dec = (v) => ((v.replace(/[%$]/g, '').split('.')[1] || '').length);
  const seenDec = new Set();
  for (const line of lines) {
    if (line.startsWith('#')) {
      cur = { name: line.replace(/^#+\s*/, ''), columns: [...columns], rows: [] };
      if (extra.length) cur.extraCols = extra.map((n) => ({ name: n, values: [] }));
      chart.series.push(cur);
      continue;
    }
    const meta = line.match(/^(tiêu đề|tieu de|title|đơn vị|don vi|unit|loại|loai|type|cột|cot|columns?|hiển thị|hien thi|display|màu|mau|colors?|chiều|chieu|cột phụ|cot phu|extra columns?)\s*:\s*(.*)$/i);
    if (meta) {
      const k = meta[1].toLowerCase();
      if (/^(loại|loai|type)$/.test(k) && /bar|cột|cot/i.test(meta[2])) chart.display = 'bar';
      if (/^(loại|loai|type)$/.test(k) && /dynamic|thời gian|thoi gian/i.test(meta[2])) chart.dynamic = true;
      if (/^(hiển thị|hien thi|display)$/.test(k) && /bar|cột|cot/i.test(meta[2])) chart.display = 'bar';
      if (/^(chiều|chieu)$/.test(k)) chart.orientation = /dọc|doc|vertical/i.test(meta[2]) ? 'vertical' : 'horizontal';
      if (/^(màu|mau|color|colors)$/.test(k)) {
        chart.colors = {};
        meta[2].split(',').forEach((x) => { const m = x.trim().match(/^(.*\S)\s+(#[0-9a-f]{3,8})$/i); if (m) chart.colors[m[1]] = m[2]; });
      }
      if (/^(tiêu đề|tieu de|title)$/.test(k)) chart.title = meta[2].trim();
      else if (/^(đơn vị|don vi|unit)$/.test(k)) chart.unit = meta[2].trim();
      else if (/^(cột phụ|cot phu|extra columns?)$/.test(k)) {
        extra = meta[2].split(',').map((x) => x.trim()).filter(Boolean);
        if (cur && !cur.rows.length) cur.extraCols = extra.map((n) => ({ name: n, values: [] }));
      } else if (/^(cột|cot|column|columns)$/.test(k)) {
        columns = meta[2].split(',').map((x) => x.trim()).filter(Boolean);
        if (cur && !cur.rows.length) cur.columns = [...columns];
      }
      continue;
    }
    const parts = line.split('|').map((x) => x.trim());
    if (parts.length < 2) throw new Error(`Dòng không đúng định dạng: "${line}"`);
    if (!cur) {
      cur = { name: chart.title || '', columns: [...columns], rows: [] };
      if (extra.length) cur.extraCols = extra.map((n) => ({ name: n, values: [] }));
      chart.series.push(cur);
    }
    const nx = cur.extraCols?.length && parts.length >= 3 ? parts.length - 2 : 0;
    (cur.extraCols || []).forEach((c, i) => { c.values.push(nx ? (parts[2 + i] ?? '') : ''); });
    const raw = parts[nx ? 1 : parts.length - 1].split(/;|,(?!\d{3}\b)|\s*,\s+/).map((x) => x.trim()).filter(Boolean);
    const values = raw.map((v) => {
      const n = Number(v.replace(/[%$]/g, '').replace(/,/g, ''));
      if (!Number.isFinite(n)) throw new Error(`Không đọc được giá trị "${v}" của ${parts[0]}.`);
      if (seenDec.size && !seenDec.has(dec(v))) chart.mixed = true;
      seenDec.add(dec(v));
      chart.decimals = Math.max(chart.decimals, dec(v));
      return n;
    });
    cur.rows.push({ name: parts[0], values });
  }
  if (!chart.series.length) throw new Error('Chưa có dòng số liệu nào (vd: Greece | 39.9, 42.5).');
  if (chart.mixed) chart.decimals = null; // vừa có 33 vừa có 43.6 → hiện đúng như nhập
  delete chart.mixed;
  chart.series.forEach((t) => {
    if (!t.columns.length) throw new Error('Thiếu dòng "Cột: …" (vd: Cột: Women, Men).');
    t.rows.forEach((r) => { if (r.values.length !== t.columns.length) throw new Error(`${r.name} có ${r.values.length} giá trị nhưng bảng có ${t.columns.length} cột.`); });
  });
  return chart;
}

export function formatChartText(chart) {
  if (chart && chart.type === 'table') {
    const out = [(chart.display === 'bar' ? 'Loại: bar' : 'Loại: table') + (chart.dynamic ? ' dynamic' : '')];
    if (chart.display === 'bar') {
      out.push(`Chiều: ${chart.orientation === 'vertical' ? 'dọc' : 'ngang'}`);
      if (chart.colors && Object.keys(chart.colors).length) out.push(`Màu: ${Object.entries(chart.colors).map(([k, v]) => `${k} ${v}`).join(', ')}`);
    }
    if (chart.title) out.push(`Tiêu đề: ${chart.title}`);
    if (chart.unit) out.push(`Đơn vị: ${chart.unit}`);
    let cols = '', xcols = '';
    chart.series.forEach((t) => {
      const c = t.columns.join(', ');
      if (c !== cols) { out.push(`Cột: ${c}`); cols = c; }
      const xc = (t.extraCols || []).map((x) => x.name).join(', ');
      if (xc !== xcols) { out.push(`Cột phụ: ${xc}`); xcols = xc; }
      if (t.name || chart.series.length > 1) out.push(`# ${t.name}`);
      t.rows.forEach((r, ri) => out.push(`${r.name} | ${r.values.map((v) => (chart.decimals === null || chart.decimals === undefined ? String(v) : Number(v).toFixed(chart.decimals))).join(', ')}${(t.extraCols || []).map((x) => ` | ${x.values?.[ri] ?? ''}`).join('')}`));
    });
    return out.join('\n');
  }
  if (chart && chart.type === 'pie') {
    const out = ['Loại: pie'];
    if (chart.title) out.push(`Tiêu đề: ${chart.title}`);
    if (chart.unit) out.push(`Đơn vị: ${chart.unit}`);
    out.push(`Nhóm: ${chart.categories.map((c) => `${c.name} ${c.color}`).join(', ')}`);
    chart.series.forEach((s) => out.push(`${s.name} | ${s.values.join(', ')}`));
    return out.join('\n');
  }
  if (!chart || !Array.isArray(chart.series)) return '';
  const out = [];
  if (chart.display === 'bar') out.push('Hiển thị: cột');
  if (chart.title) out.push(`Tiêu đề: ${chart.title}`);
  if (chart.unit) out.push(`Đơn vị: ${chart.unit}`);
  chart.series.forEach((s) => out.push(`${s.name} | ${s.color} | ${s.points.map(([x, y]) => `${x}: ${y}`).join(', ')}`));
  return out.join('\n');
}

export function chartBounds(chart) {
  const xs = chart.series.flatMap((s) => s.points.map((p) => p[0]));
  const ys = chart.series.flatMap((s) => s.points.map((p) => p[1]));
  const xMin = Math.min(...xs);
  const xMax = Math.max(...xs);
  const rawMax = Math.max(...ys);
  const rawMin = Math.min(0, ...ys);
  const yStep = niceStep(rawMax - rawMin, 6);
  const yMax = Math.ceil(rawMax / yStep) * yStep || yStep;
  const yMin = Math.floor(rawMin / yStep) * yStep;
  const xStep = niceStep(xMax - xMin, 5);
  return { xMin, xMax, yMin, yMax, yStep, xStep };
}

// Phân loại từng đoạn & từng điểm
//   segment.kind: rise | fall | stable ; degree: sharp | significant | moderate | slight
//   point.kind: start | end | peak | trough | ''
export function analyzeChart(chart) {
  const { yMin, yMax } = chartBounds(chart);
  const range = (yMax - yMin) || 1;
  const segments = [];
  const points = [];
  chart.series.forEach((s, si) => {
    s.points.forEach(([x, y], i) => {
      const prev = s.points[i - 1];
      const next = s.points[i + 1];
      let kind = '';
      if (!prev) kind = 'start';
      else if (!next) kind = 'end';
      else if (prev[1] < y && next[1] <= y && !(next[1] === y)) kind = 'peak';
      else if (prev[1] < y && next[1] < y) kind = 'peak';
      else if (prev[1] > y && next[1] >= y) kind = 'trough';
      points.push({ series: si, index: i, x, y, kind });
      if (next) {
        const dy = next[1] - y;
        const dx = (next[0] - x) || 1;
        const mag = Math.abs(dy) / range;
        const rate = mag / dx;
        let kindS = dy > 0 ? 'rise' : 'fall';
        let degree = 'slight';
        if (mag <= 0.025) { kindS = 'stable'; degree = ''; }
        else if (rate >= 0.05) degree = 'sharp';
        else if (mag >= 0.2) degree = 'significant';
        else if (mag >= 0.08) degree = 'moderate';
        segments.push({ series: si, index: i, x1: x, y1: y, x2: next[0], y2: next[1], dy, kind: kindS, degree });
      }
    });
  });
  return { segments, points };
}

export const DEGREE_WORDS = {
  rise: {
    sharp: { vi: 'Tăng vọt', words: 'surge, soar, rocket, jump · sharply, dramatically, rapidly' },
    significant: { vi: 'Tăng mạnh', words: 'rise / increase significantly, substantially · a significant rise' },
    moderate: { vi: 'Tăng vừa', words: 'rise / grow steadily, moderately · a steady increase' },
    slight: { vi: 'Tăng nhẹ', words: 'rise / increase slightly, gradually, marginally · a slight rise' },
  },
  fall: {
    sharp: { vi: 'Giảm mạnh, đột ngột', words: 'plummet, plunge · fall sharply, dramatically · a sharp fall' },
    significant: { vi: 'Giảm đáng kể', words: 'fall / decline significantly, substantially · a significant drop' },
    moderate: { vi: 'Giảm vừa', words: 'fall / decrease steadily, moderately · a steady decline' },
    slight: { vi: 'Giảm nhẹ', words: 'fall / dip slightly, gradually, marginally · a slight decrease' },
  },
};

// Phân tích 1 miếng của biểu đồ tròn: xếp hạng trong biểu đồ, so sánh cùng nhóm ở biểu đồ khác, miếng gần bằng
export function analyzeSlice(chart, si, ci) {
  const vals = chart.series[si].values;
  const v = vals[ci];
  const sorted = [...vals].sort((a, b) => b - a);
  const rank = sorted.indexOf(v) + 1;
  const total = vals.length;
  const others = chart.series.map((s, i) => ({ name: s.name, value: s.values[ci], i })).filter((o) => o.i !== si);
  const near = vals.map((x, i) => ({ i, x })).filter((o) => o.i !== ci && Math.abs(o.x - v) <= 1.5)
    .map((o) => ({ name: chart.categories[o.i].name, value: o.x }));
  const nearAcross = others.filter((o) => Math.abs(o.value - v) <= 1.5);
  const ratio = (a, b) => (b ? a / b : 0);
  const ratios = others.map((o) => ({ ...o, r: ratio(v, o.value) }));
  return { value: v, rank, total, others, near, nearAcross, ratios, isTop: rank === 1, isBottom: rank === total };
}

// Phân tích 1 ô của bảng: xếp hạng trong cột (không tính dòng "average"), so với cột khác, so với bảng khác, ô gần bằng
export const isAverageRow = (name) => /average|trung bình|mean|total|tổng/i.test(name || '');
export function analyzeCell(chart, ti, ri, ci) {
  const t = chart.series[ti];
  const row = t.rows[ri];
  const v = row.values[ci];
  const eps = chart.decimals ? 0.5 : 1;
  const peers = t.rows.filter((r) => !isAverageRow(r.name));
  const isAvg = isAverageRow(row.name);
  const sorted = peers.map((r) => r.values[ci]).sort((a, b) => b - a);
  const rank = isAvg ? 0 : sorted.indexOf(v) + 1;
  const avgRow = t.rows.find((r) => isAverageRow(r.name) && r !== row);
  const otherCols = t.columns.map((name, j) => ({ name, value: row.values[j], j })).filter((o) => o.j !== ci);
  const otherTables = chart.series.map((tt, j) => {
    if (j === ti) return null;
    const rr = tt.rows.find((r) => r.name === row.name);
    const cc = tt.columns.indexOf(t.columns[ci]);
    return rr && cc >= 0 ? { name: tt.name, value: rr.values[cc] } : null;
  }).filter(Boolean);
  const nearCols = otherCols.filter((o) => Math.abs(o.value - v) <= eps);
  const nearRows = peers.filter((r) => r !== row && Math.abs(r.values[ci] - v) <= eps).map((r) => ({ name: r.name, value: r.values[ci] }));
  return {
    value: v, rank, total: peers.length, isAvg, isTop: rank === 1, isBottom: !isAvg && rank === peers.length,
    avg: avgRow ? { name: avgRow.name, value: avgRow.values[ci] } : null,
    otherCols, otherTables, nearCols, nearRows,
  };
}

// =====================================================================
//  MẪU CÂU: chuyển nội dung dạng chữ (## nhóm, ### nhãn, > ghi chú, VD:, TỪ:, MẸO:)
//  sang cấu trúc để sửa bằng nút bấm, rồi ghi lại đúng định dạng cũ.
// =====================================================================
export const TPL_WORD_SPLIT = /\s*,\s*(?![^()]*\))/;
export function parseTemplate(content) {
  const groups = [{ title: '', items: [] }];
  const cur = () => groups[groups.length - 1];
  String(content || '').split('\n').map((l) => l.trim()).filter(Boolean).forEach((l) => {
    const it = cur().items;
    if (/^##(?!#)/.test(l)) { groups.push({ title: l.replace(/^#+\s*/, ''), items: [] }); return; }
    if (l.startsWith('###')) { it.push({ t: 'label', text: l.replace(/^#+\s*/, '') }); return; }
    if (l.startsWith('>')) { it.push({ t: 'note', text: l.replace(/^>\s*/, '') }); return; }
    if (/^MẸO\s*:/i.test(l)) { it.push({ t: 'tip', text: l.replace(/^MẸO\s*:\s*/i, '') }); return; }
    if (/^TỪ\s*:/i.test(l)) { it.push({ t: 'words', list: l.replace(/^TỪ\s*:\s*/i, '').split(TPL_WORD_SPLIT).map((w) => w.trim()).filter(Boolean) }); return; }
    if (/^VD\s*:/i.test(l)) {
      const ex = l.replace(/^VD\s*:\s*/i, '');
      const last = it[it.length - 1];
      if (last && last.t === 'row') last.ex.push(ex); else it.push({ t: 'ex', text: ex });
      return;
    }
    it.push({ t: 'row', s: l, ex: [] });
  });
  // nhóm đầu không tiêu đề và trống thì bỏ (khi nội dung bắt đầu bằng ##)
  if (groups.length > 1 && !groups[0].items.length) groups.shift();
  return groups;
}
export function serializeTemplate(groups) {
  const out = [];
  const one = (s) => String(s || '').replace(/\s*\n\s*/g, ' ').trim();
  (groups || []).forEach((g) => {
    if (one(g.title)) out.push('## ' + one(g.title));
    (g.items || []).forEach((it) => {
      if (it.t === 'row') {
        if (one(it.s)) out.push(one(it.s));
        (it.ex || []).map(one).filter(Boolean).forEach((x) => out.push('VD: ' + x));
      } else if (it.t === 'label') { if (one(it.text)) out.push('### ' + one(it.text)); }
      else if (it.t === 'note') { if (one(it.text)) out.push('> ' + one(it.text)); }
      else if (it.t === 'tip') { if (one(it.text)) out.push('MẸO: ' + one(it.text)); }
      else if (it.t === 'ex') { if (one(it.text)) out.push('VD: ' + one(it.text)); }
      else if (it.t === 'words') { const w = (it.list || []).map(one).filter(Boolean); if (w.length) out.push('TỪ: ' + w.join(', ')); }
    });
  });
  return out.join('\n');
}
