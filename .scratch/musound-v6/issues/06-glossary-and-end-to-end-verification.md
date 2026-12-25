# 06: Cập nhật `GLOSSARY.md` & kiểm chứng toàn diện Web/Desktop

**What to build:** Đồng bộ từ điển thuật ngữ miền `GLOSSARY.md` với các khái niệm mới của hệ thống đề xuất người mới và xác minh toàn bộ monorepo (typecheck, unit/integration test, build Web/API) cùng các luồng thủ công cốt lõi trên cả Web và `DesktopShell` (bao gồm không gây hồi quy cho tài khoản cũ và chế độ Offline).

**Blocked by:** 04 (Trang chủ dự phòng cho người bấm "Bỏ qua" & xử lý lỗi mạng), 05 (Chuyển tiếp Warm-up mượt cho Trang chủ & `Autoplay zone`)

**Status:** ready-for-agent

- [ ] Bổ sung định nghĩa ngắn gọn vào `GLOSSARY.md` cho 4 khái niệm miền mới: **Hồ sơ gu âm nhạc (`TasteProfile`)**, **Trạng thái khởi tạo (`OnboardingStatus`)**, **Giai đoạn đề xuất (`ColdStartStage`)**, và **Thịnh hành cộng đồng (`CommunityTrending`)**.
- [ ] Chạy đầy đủ `pnpm -r typecheck`, `pnpm -r test`, và `pnpm build` đạt xanh 100% không lỗi.
- [ ] Rà soát và kiểm chứng thủ công 4 luồng chính: (1) Tài khoản mới hoàn tất Onboarding 2 bước → Trang chủ có đủ kệ nhạc, album, thể loại, cộng đồng; (2) Tài khoản mới bấm **Bỏ qua** → banner nhắc nhẹ đóng được, kệ khu vực + cộng đồng + chip thể loại, nút **Chọn gu ngay**; (3) Phản hồi **Không quan tâm** ẩn bài ngay và nghe 1–2 bài đầu kiểm tra Home/Autoplay pha trộn `warming` mượt; (4) Tài khoản cũ có lịch sử/playlist không bị bật popup Onboarding, chỉnh sửa gu trong Tài khoản cập nhật Trang chủ ngay, và chế độ Offline trên `DesktopShell` hoạt động bình thường.
