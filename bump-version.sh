#!/bin/sh
# Đổi số phiên bản để trình duyệt tải bản mới sau mỗi lần cập nhật
V=$(date +%Y%m%d%H%M)
sed -i -E "s/(style\.css|app\.js)(\?v=[0-9]+)?\"/\1?v=$V\"/g" index.html
# import trong app.js / teacher.js phải cùng số phiên bản với index.html, nếu không trình duyệt sẽ nạp 2 bản app.js
sed -i -E "s#'\./(config|core|feedback|app|teacher)\.js(\?v=[0-9]+)?'#'./\1.js?v=$V'#g" js/app.js js/teacher.js
echo "version $V"
