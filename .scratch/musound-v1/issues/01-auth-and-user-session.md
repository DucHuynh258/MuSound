# 01: Đăng ký, đăng nhập & phiên tài khoản cá nhân

**What to build:** Người dùng có thể tạo tài khoản mới bằng email, mật khẩu và tên hiển thị, đăng nhập vào hệ thống, duy trì phiên đăng nhập qua HTTP-only JWT cookie khi tải lại trang và đăng xuất trên giao diện tiếng Việt chuẩn Apple HIG (bao gồm bảng `users`, migration Drizzle lên Neon, API xác thực, giao diện đăng nhập/đăng ký và hiển thị tài khoản trên Sidebar).

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] Có bảng `users` trong PostgreSQL và chạy migration thành công lên nhánh Neon hiện tại qua kết nối direct.
- [x] Endpoint đăng ký băm mật khẩu an toàn, từ chối email trùng lặp với mã lỗi rõ ràng và thiết lập HTTP-only cookie chứa JWT phiên.
- [x] Endpoint đăng nhập xác thực mật khẩu, cấp cookie phiên; endpoint lấy thông tin người dùng hiện tại trả về thông tin người dùng đang đăng nhập; endpoint đăng xuất xóa cookie phiên.
- [x] Giao diện đăng nhập và đăng ký tuân thủ phong cách Apple HIG (Light/Dark tự động, nhãn tiếng Việt rõ ràng, vùng chạm đạt chuẩn, thông báo lỗi ngay trong form) và tự động điều hướng khi đăng nhập thành công.
- [x] Người dùng đã đăng nhập tải lại trang vẫn giữ nguyên trạng thái phiên và thấy tên hiển thị kèm nút đăng xuất trên Sidebar (hoặc trang tài khoản trên mobile).
- [x] Các test tích hợp HTTP qua Supertest (đăng ký, trùng email, đăng nhập sai/đúng, đọc phiên hiện tại, đăng xuất) đều vượt qua.

## Comments

- Implemented on `ticket/01-auth` (`18d5a52`) and merged into `feat/musound-v1` (`a59235f`). Verified again after review polish at `a91fce0`.
