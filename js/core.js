// Các hàm/hằng số dùng chung (không phụ thuộc giao diện)

export const CRITERIA = {
  TA:  { short: 'TA',  name: 'Task Achievement / Response', vi: 'Hoàn thành yêu cầu đề', color: '#2563eb' },
  CC:  { short: 'CC',  name: 'Coherence & Cohesion',        vi: 'Mạch lạc & liên kết',  color: '#9333ea' },
  LR:  { short: 'LR',  name: 'Lexical Resource',            vi: 'Từ vựng',              color: '#0d9488' },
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
