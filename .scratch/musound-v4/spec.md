# Đặc tả Kỹ thuật: MuSound v4.0 — Gợi ý thông minh & Trải nghiệm hàng đợi

**Status:** resolved

## Problem Statement

Sau bản MuSound v3.0, giao diện và trình phát đã mượt mà hơn nhưng thuật toán gợi ý và trải nghiệm hàng đợi / danh sách vẫn còn nhiều điểm hạn chế:

1. `Autoplay` hiện chỉ chạy khi hàng đợi đã cạn hoàn toàn và thay cả hàng đợi bằng 10 bài gợi ý. Hàng đợi không phân biệt bài do người dùng thêm và bài do thuật toán thêm.
2. Hệ thống chưa học từ tín hiệu tiêu cực: bài người dùng xóa khỏi hàng đợi, skip sớm hoặc thấy nhiều lần trên Trang chủ mà không nghe vẫn tiếp tục bị gợi ý lại.
3. Gợi ý chỉ dựa vào một seed duy nhất (bài đang phát hoặc bài gần nhất) và chưa lọc bỏ video rác (dài quá 12 phút, mix/compilation/playlist) hay các bản trùng khác phiên bản (Official Video / Lyric / Audio / Live).
4. Thư viện tải và hiển thị toàn bộ danh sách bài yêu thích / đã tải lên / playlist; Lịch sử bị giới hạn cứng 50 bài ở server; Trang chủ chỉ có tối đa 12 mục mỗi hàng.
5. Chưa có cơ chế tải trước link stream cho bài kế tiếp, gây độ trễ 1–3 giây khi chuyển bài YouTube chưa cache.

## Solution

Xây dựng **MuSound v4.0** tập trung vào chất lượng gợi ý, kiểm soát hàng đợi của người dùng và phân trang gọn nhẹ:

1. **Tín hiệu gợi ý & chặn 90 ngày (`track_feedback`)**: Lưu server-side ở bảng `track_feedback`. Chỉ tính điểm cho bài do thuật toán gợi ý: xóa khỏi hàng đợi `-2`, bỏ qua sớm (`< 30s` và `< 40%`) `-1`, hiển thị ở Home 3 lần không phát `-0.5`, nghe hết (`>= 80%`) `+1`. Điểm `<= -3` sẽ chặn bài trong 90 ngày (không có mục "Bài đã ẩn"; thả tim xóa toàn bộ điểm âm và bỏ chặn; bài đang yêu thích không bao giờ bị chặn).
2. **Gợi ý đa seed & lọc trùng/rác (`GET /api/recommendations`)**: Trộn tối đa 3 seed (bài đang phát + 2 bài nghe hết gần nhất), lọc bỏ video > 12 phút / tiêu đề rác (giữ lại "remix"), gộp bản trùng theo `songKey`, lọc bài bị chặn và trả kèm `reasonSeedByTrackId`.
3. **Hàng đợi 2 vùng & nạp lại chủ động tối đa 8**: Tách *Tiếp theo* thành **Tiếp theo của bạn** và **Tự động phát** (có nhãn "Vì bạn nghe X" và nút Làm mới). Autoplay chỉ tự thêm khi tổng số bài *Tiếp theo* ≤ 3 và nạp cho đủ 8; người dùng thêm thủ công không giới hạn và luôn nằm trước vùng tự động.
4. **Hành động "Không quan tâm" & Toast Hoàn tác**: Chỉ xuất hiện trên bài do thuật toán gợi ý (vùng Tự động phát và hàng "Gợi ý cho bạn" ở Home), chặn ngay theo bài kèm toast hoàn tác 5 giây.
5. **Phân trang gọn (`‹ 2 / 5 ›`) & Trang chủ 20 mục**: Yêu thích / Đã tải lên / Offline / Nhạc trên máy phân trang client 20 mục/trang, Playlist 12 mục/trang, Lịch sử phân trang server 20 mục/trang (`?page=&pageSize=`, giữ nguyên mặc định không tham số cho Home). Trang chủ nâng lên 20 mục/hàng, nút `‹ ›` lật đúng 1 trang, không có chỉ báo trang.
6. **Tải trước bài kế tiếp (`POST /api/tracks/:id/prefetch`)**: Khi bài hiện tại còn ≤ 20 giây, làm nóng LRU cache link stream YouTube của `queue[1]` mà không ghi lịch sử và không kích hoạt cache B2.

## Comments

- Completed on `feat/musound-v4`. Verified with `pnpm -r typecheck`, `pnpm -r test` (shared 18/18, web 137/137, api 79/79), and `pnpm --filter @musound/web build`.
