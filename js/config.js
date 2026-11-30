// =====================================================================
//  DÁN THÔNG TIN SUPABASE CỦA BẠN VÀO ĐÂY
//  Supabase Dashboard → Project Settings → API Keys (và Data API / Overview)
//
//  - SUPABASE_URL: dạng https://xxxxxxxx.supabase.co
//  - SUPABASE_KEY: "Publishable key" (sb_publishable_...) hoặc "anon public" key.
//    ⚠️ TUYỆT ĐỐI KHÔNG dùng "secret" / "service_role" key ở đây.
// =====================================================================

export const SUPABASE_URL = 'https://jfwojluavfttmuiedfca.supabase.co';
export const SUPABASE_KEY = 'sb_publishable_f_uoGciVybl1s3tCZhOTGw_Q0EyEjTi';

// Đuôi email "ảo" gắn sau tên đăng nhập của học sinh (học sinh không cần biết).
// vd: anh.oi10 → anh.oi10@hocsinh.ieltslab.app. Không có email nào được gửi đi.
// ⚠️ Đặt 1 lần rồi ĐỪNG đổi, nếu đổi thì học sinh cũ sẽ không đăng nhập được.
export const STUDENT_EMAIL_DOMAIN = 'hocsinh.ieltslab.app';

// Tên hiển thị của website
export const SITE_NAME = 'IELTS Writing Lab';
