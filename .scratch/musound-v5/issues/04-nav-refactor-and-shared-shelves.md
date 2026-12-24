# 04: Tách component kệ dùng chung & cập nhật điều hướng (thêm `Khám phá`, chuyển `Tài khoản` lên góc trên phải ở di động)

**What to build:** Chuẩn bị nền giao diện dùng chung và tách biệt rõ không gian cá nhân với không gian khám phá: trên di động (`< 900px`), thanh điều hướng dưới có 4 tab (`Trang chủ`, `Khám phá`, `Thư viện`, `Tìm kiếm`) còn nút **Tài khoản** nằm ở góc trên bên phải các màn hình chính (có nút Quay lại trong màn hình Tài khoản); trên desktop (`>= 900px`), sidebar thêm mục **Khám phá** giữa Trang chủ và Tìm kiếm; các kệ ngang và thẻ bài hát/bộ sưu tập được tách thành component dùng chung để Home và Explore tái sử dụng.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] Tách `HorizontalShelf`, `ShelfCard` (hỗ trợ tùy chọn `onStartRadio` trong menu 3 chấm bên cạnh `Đề xuất ít hơn`) và skeleton kệ ngang thành module dùng chung; Trang chủ sử dụng lại mà không thay đổi hành vi hiện có.
- [ ] Cập nhật thanh điều hướng di động thành 4 tab: `Trang chủ`, `Khám phá`, `Thư viện`, `Tìm kiếm`; khi đang xem màn hình Tài khoản trên di động thì ẩn highlight pill và giữ nguyên tab chính gần nhất cho orb thu gọn.
- [ ] Tạo nút avatar Tài khoản góc trên bên phải dùng chung cho các màn hình chính trên di động (`< 900px`) và thêm nút Quay lại trong màn hình Tài khoản di động để trở về tab trước đó.
- [ ] Thêm mục `Khám phá` vào điều hướng chính trên desktop sidebar (giữa `Trang chủ` và `Tìm kiếm`), giữ phần Tài khoản ở chân sidebar, và dựng vùng hiển thị chờ sạch sẽ cho tab `Khám phá`.
- [ ] Các test hiện có liên quan đến cuộn/chuyển tab thanh điều hướng di động đều pass với bố cục 4 tab mới.
