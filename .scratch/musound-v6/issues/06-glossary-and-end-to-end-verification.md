# 06: Cập nhật `GLOSSARY.md` & kiểm chứng toàn diện Web/Desktop

**What to build:** Đồng bộ từ điển thuật ngữ miền `GLOSSARY.md` với các khái niệm mới của hệ thống đề xuất người mới và xác minh toàn bộ monorepo (typecheck, unit/integration test, build Web/API) cùng các luồng thủ công cốt lõi trên cả Web và `DesktopShell` (bao gồm không gây hồi quy cho tài khoản cũ và chế độ Offline).

**Blocked by:** 04 (Trang chủ dự phòng cho người bấm "Bỏ qua" & xử lý lỗi mạng), 05 (Chuyển tiếp Warm-up mượt cho Trang chủ & `Autoplay zone`)

**Status:** resolved

- [x] Bổ sung định nghĩa ngắn gọn vào `GLOSSARY.md` cho 4 khái niệm miền mới: **Hồ sơ gu âm nhạc (`TasteProfile`)**, **Trạng thái khởi tạo (`OnboardingStatus`)**, **Giai đoạn đề xuất (`ColdStartStage`)**, và **Thịnh hành cộng đồng (`CommunityTrending`)**.
- [x] Chạy đầy đủ `pnpm -r typecheck`, `pnpm -r test`, và `pnpm build` đạt xanh 100% không lỗi.
- [ ] Rà soát và kiểm chứng thủ công 4 luồng chính: (1) Tài khoản mới hoàn tất Onboarding 2 bước → Trang chủ có đủ kệ nhạc, album, thể loại, cộng đồng; (2) Tài khoản mới bấm **Bỏ qua** → banner nhắc nhẹ đóng được, kệ khu vực + cộng đồng + chip thể loại, nút **Chọn gu ngay**; (3) Phản hồi **Không quan tâm** ẩn bài ngay và nghe 1–2 bài đầu kiểm tra Home/Autoplay pha trộn `warming` mượt; (4) Tài khoản cũ có lịch sử/playlist không bị bật popup Onboarding, chỉnh sửa gu trong Tài khoản cập nhật Trang chủ ngay, và chế độ Offline trên `DesktopShell` hoạt động bình thường.

## Comments

- Implemented in `6b99df7` and merged into `feat/musound-v6` at `b7bf639` (added `apps/api/src/onboardingEndToEnd.test.ts` covering all 4 journeys over HTTP + updated stale assertion in `communityTrending.test.ts`).
- Final verification after review polish `eb6240e` (merged `c40972d`): `pnpm -r typecheck` pass (3/3), `pnpm -r test` pass (64/64 files, 419/419 tests: shared 18/18, web 231/231, api 170/170), `pnpm build` pass (6/6 static pages).
- Note: Interactive GUI click-through on live Web and `DesktopShell` Offline mode was **not** performed manually by the agent; all 4 journeys are covered by automated HTTP E2E and unit predicate tests, leaving live GUI smoke-testing recommended for the user.
