// =====================================================================
//  EDGE FUNCTION: manage-students
//  Cho phép GIÁO VIÊN tạo tài khoản học sinh, đổi mật khẩu, xoá tài khoản
//  ngay trên website (khoá quản trị nằm an toàn trên máy chủ Supabase).
//
//  Cách cài: Supabase Dashboard → Edge Functions → Deploy a new function
//  → Via Editor → xoá code mẫu, dán toàn bộ file này → đặt tên
//  "manage-students" → Deploy.
// =====================================================================
import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{2,29}$/;
const DOMAIN_RE = /^[a-z0-9.-]+\.[a-z]{2,}$/;

function viError(msg: string): string {
  if (/already (been )?registered|already exists/i.test(msg)) return 'Tên đăng nhập đã tồn tại';
  if (/password/i.test(msg) && /(short|least|weak)/i.test(msg)) return 'Mật khẩu quá ngắn/yếu (ít nhất 6 ký tự)';
  if (/profiles_username_key|duplicate key/i.test(msg)) return 'Tên đăng nhập đã tồn tại';
  return msg;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    // Ưu tiên secret key kiểu mới (sb_secret_...), nếu không có thì dùng service_role kiểu cũ
    let adminKey = '';
    try { adminKey = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}').default || ''; } catch { /* bỏ qua */ }
    if (!adminKey) adminKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
    const admin = createClient(
      Deno.env.get('SUPABASE_URL')!,
      adminKey,
      { auth: { persistSession: false, autoRefreshToken: false } },
    );

    // 1. Kiểm tra người gọi là giáo viên
    const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    const { data: who, error: whoErr } = await admin.auth.getUser(token);
    if (whoErr || !who?.user) return json({ error: 'Phiên đăng nhập hết hạn. Hãy đăng nhập lại.' }, 401);
    const { data: me, error: meErr } = await admin.from('profiles').select('role').eq('id', who.user.id).maybeSingle();
    if (meErr) return json({ error: 'Hàm không đọc được bảng profiles: ' + meErr.message }, 500);
    if (me?.role !== 'teacher') return json({ error: 'Chỉ giáo viên mới được làm việc này.' }, 403);

    const body = await req.json();

    // 2. Tạo tài khoản (1 hoặc nhiều học sinh)
    if (body.action === 'create') {
      const domain = String(body.domain || '').toLowerCase().trim();
      if (!DOMAIN_RE.test(domain)) return json({ error: 'STUDENT_EMAIL_DOMAIN trong config.js không hợp lệ.' }, 400);
      const list = Array.isArray(body.students) ? body.students.slice(0, 200) : [];
      const results = [];
      for (const s of list) {
        const full_name = String(s.full_name || '').trim();
        const username = String(s.username || '').trim().toLowerCase();
        const password = String(s.password || '');
        if (!full_name) { results.push({ username, ok: false, error: 'Thiếu họ tên' }); continue; }
        if (!USERNAME_RE.test(username)) {
          results.push({ username, ok: false, error: 'Tên đăng nhập 3–30 ký tự, chỉ gồm chữ thường không dấu, số, dấu . _ -' });
          continue;
        }
        if (password.length < 6) { results.push({ username, ok: false, error: 'Mật khẩu ít nhất 6 ký tự' }); continue; }
        const { error } = await admin.auth.admin.createUser({
          email: `${username}@${domain}`,
          password,
          email_confirm: true,
          user_metadata: { full_name, username, class_id: s.class_id ? String(s.class_id) : '' },
        });
        results.push({ username, ok: !error, error: error ? viError(error.message) : null });
      }
      return json({ results });
    }

    // Các thao tác bên dưới chỉ áp dụng cho tài khoản HỌC SINH
    const userId = String(body.user_id || '');
    const { data: target } = await admin.from('profiles').select('role').eq('id', userId).maybeSingle();
    if (!target) return json({ error: 'Không tìm thấy tài khoản.' }, 404);
    if (target.role !== 'student') return json({ error: 'Chỉ thao tác được với tài khoản học sinh.' }, 403);

    // 3. Đổi mật khẩu
    if (body.action === 'reset_password') {
      const password = String(body.password || '');
      if (password.length < 6) return json({ error: 'Mật khẩu ít nhất 6 ký tự' }, 400);
      const { error } = await admin.auth.admin.updateUserById(userId, { password });
      if (error) return json({ error: viError(error.message) }, 400);
      return json({ ok: true });
    }

    // 4. Xoá tài khoản (xoá luôn bài làm của học sinh)
    if (body.action === 'delete') {
      const { error } = await admin.auth.admin.deleteUser(userId);
      if (error) return json({ error: error.message }, 400);
      return json({ ok: true });
    }

    return json({ error: 'Thao tác không hợp lệ' }, 400);
  } catch (e) {
    return json({ error: String((e as Error)?.message || e) }, 500);
  }
});
