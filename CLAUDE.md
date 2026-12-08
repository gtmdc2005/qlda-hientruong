# CLAUDE.md – Bản web hiện trường (iPad/iPhone)

Đọc trước khi làm. Trả lời người dùng bằng tiếng Việt. Bối cảnh đầy đủ, cách làm việc với anh Giang (hỏi bằng ô lựa chọn, chốt phương án/ảnh mẫu trước khi viết mã, tone màu ấm dịu theo mệnh Hỏa, phong cách iOS) xem `CLAUDE.md` trong repo `gtmdc2005/qlda`.

## Là gì
- Bản web gọn cho hiện trường của phần mềm Quản lý Dự án Windows (`gtmdc2005/qlda`), chạy trên **GitHub Pages** (repo công khai này), cài vào màn hình chính iPad/iPhone (PWA).
- Người dùng: anh Giang + vài kỹ sư/chỉ huy trưởng; đăng nhập bằng **SĐT + PIN** do anh cấp từ phần mềm Windows.
- 4 chức năng: báo cáo ngày (kèm ảnh, thời tiết Open-Meteo từ trình duyệt), % thực tế theo tuần (lookahead), nhiệm vụ, kết quả nghiệm thu; xem PDF bản vẽ bản hiện hành. **Nhập được khi mất mạng** (hàng đợi IndexedDB, tự gửi khi có mạng).

## Cấu trúc
- `index.html`, `style.css`, `app.js` (JS thuần, không framework), `sw.js` (service worker, cache – tăng tên cache `qlda-ht-vN` khi đổi file), `manifest.webmanifest`, `icons/`.
- `apps-script/Code.gs`: backend Google Apps Script (doPost JSON dạng text/plain, LockService, Sheets làm bảng, Drive lưu ảnh/PDF, PIN = sha256(sđt:pin)). Bản gốc dùng chung với `cloud/Code.gs` của repo qlda – sửa thì sửa cả hai.
- `app.js`: `DEFAULT_SERVER` = địa chỉ exec của Apps Script anh đã triển khai (ô máy chủ ẩn trên màn hình đăng nhập; ô PIN tối đa 6 số, `autocomplete=one-time-code` để Chrome không tự điền mật khẩu).
- Ảnh nén bằng canvas trước khi gửi.

## Lưu ý
- Repo công khai: **không** đưa ADMIN_KEY hay dữ liệu dự án vào đây.
- Kiểm thử giao diện bằng Playwright (Chrome) với mock server `cloud/test/mock_server.js` của repo qlda.
- Việc tồn: làm lại giao diện theo phong cách iOS + tone ấm (đồng bộ với bản Windows, gửi ảnh mẫu duyệt trước).
