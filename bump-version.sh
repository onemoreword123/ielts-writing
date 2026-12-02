#!/bin/sh
# Đổi số phiên bản để trình duyệt tải bản mới sau mỗi lần cập nhật
V=$(date +%Y%m%d%H%M)
sed -i -E "s/(style\.css|app\.js)(\?v=[0-9]+)?\"/\1?v=$V\"/g" index.html
sed -i -E "s#from './(config|core|feedback)\.js(\?v=[0-9]+)?'#from './\1.js?v=$V'#g" js/app.js
echo "version $V"
