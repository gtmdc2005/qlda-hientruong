# QLDA – Hiện trường

Bản web cho iPad / iPhone của **Phần mềm Quản lý Dự án**: báo cáo ngày kèm chụp ảnh, cập nhật % thực tế tiến độ tuần, nhiệm vụ, xem bản vẽ PDF, ghi nhận nghiệm thu. Vẫn nhập được khi mất mạng, có mạng thì tự gửi.

- Dữ liệu nằm trong Google Sheet và Google Drive của chủ dự án, qua cổng `apps-script/Code.gs`. Repo này chỉ chứa giao diện, không chứa dữ liệu hay mật khẩu.
- Mở: https://gtmdc2005.github.io/qlda-hientruong/

## Cài đặt lần đầu (chủ dự án, khoảng 10 phút)

### 1. Tạo cổng dữ liệu trên Google
1. Vào https://sheets.google.com và tạo **Bảng tính trống**, đặt tên `QLDA hien truong`.
2. Mở menu **Tiện ích mở rộng → Apps Script**.
3. Xóa hết nội dung có sẵn, dán toàn bộ nội dung file [`apps-script/Code.gs`](apps-script/Code.gs) vào, rồi bấm 💾 Lưu.
4. Chọn hàm **`setup`** ở thanh trên cùng, bấm **▶ Chạy**. Google sẽ hỏi cấp quyền: chọn tài khoản → **Nâng cao** → **Đi tới … (không an toàn)** → **Cho phép**. Đây là script của chính anh nên Google cảnh báo như vậy.
5. Bấm **Triển khai → Tùy chọn triển khai mới**, chọn loại **Ứng dụng web**:
   - *Thực thi dưới dạng*: **Tôi**
   - *Người có quyền truy cập*: **Bất kỳ ai**

   Bấm **Triển khai** và copy **URL ứng dụng web** (dạng `https://script.google.com/macros/s/…/exec`).
6. Quay lại bảng tính, mở sheet **Config** và copy mã **ADMIN_KEY** ở ô B1.

### 2. Kết nối phần mềm Windows
1. Mở **⚙ Cài đặt**, vào mục *Đồng bộ bản web hiện trường*. Dán **Địa chỉ máy chủ** (URL ở bước 1.5) và **ADMIN_KEY**, bấm *Kiểm tra kết nối máy chủ*.
2. Mở **👥 Danh bạ**. Mỗi kỹ sư cần có số điện thoại; chọn người đó và bấm **🔑 Cấp mã PIN bản web**. Phần mềm copy sẵn tin nhắn gồm link + SĐT + PIN để anh gửi Zalo.
3. Đưa kỹ sư vào dự án ở tab **7. Sơ đồ tổ chức** (kỹ sư chỉ thấy dự án mình tham gia).
4. Bấm **☁ Đồng bộ hiện trường**.

### 3. Kỹ sư dùng trên iPad / iPhone
1. Mở link nhận qua Zalo bằng **Safari**, đăng nhập bằng SĐT và PIN.
2. Bấm nút **Chia sẻ → Thêm vào MH chính** để có biểu tượng như một ứng dụng.

## Hằng ngày
- **Hiện trường:** lập báo cáo ngày, chụp ảnh, nhập % thực tế, đánh dấu nghiệm thu Đạt / Không đạt.
- **Văn phòng:** bấm **☁ Đồng bộ hiện trường**. Báo cáo, ảnh (vào `X. Hình ảnh\<ngày>`), % thực tế, nhiệm vụ và kết quả nghiệm thu (ghi vào control sheet) được kéo về. Tiến độ tuần, nhiệm vụ, bản vẽ PDF và danh sách nghiệm thu được đẩy lên. Sau đó xuất Excel báo cáo ngày như bình thường.

## Lưu ý
- Mỗi lần sửa `Code.gs` phải **Triển khai → Quản lý các bản triển khai → Chỉnh sửa → Phiên bản mới** thì thay đổi mới có hiệu lực.
- Ảnh được nén còn khoảng 300 KB mỗi tấm. Dung lượng miễn phí của Google là 15 GB, dùng chung với Gmail.
- Thu hồi quyền một người: vào Danh bạ, bấm **⛔ Thu hồi quyền web**, rồi Đồng bộ.
