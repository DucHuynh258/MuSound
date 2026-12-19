# 01: Lời bài hát đồng bộ theo thời gian thực (Synced Lyrics via LRCLIB)

**What to build:** Người dùng có thể mở bảng lời bài hát cho `Track` đang phát trên cả Desktop và Mobile Player Sheet. Hệ thống tự động tra cứu lời bài hát chuẩn LRC từ LRCLIB (miễn phí, không cần API key), lưu cache dùng chung trong PostgreSQL để tải lại tức thì, tự động cuộn và làm nổi bật câu đang hát theo thời gian thực, cho phép bấm vào bất kỳ dòng nào có mốc thời gian để tua tới đúng giây đó, và hiển thị gọn gàng trạng thái lời thường (plain), nhạc không lời (instrumental) hoặc không tìm thấy mà không bao giờ làm gián đoạn quá trình phát nhạc.

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] Gói dùng chung cung cấp các schema lời bài hát cùng hàm thuần phân tích định dạng LRC (hỗ trợ nhiều mốc thời gian trên một dòng, sắp xếp tăng dần) và hàm tìm dòng lời đang hoạt động theo giây phát, kèm unit test.
- [x] Cơ sở dữ liệu có bảng `track_lyrics` liên kết 1–1 với `tracks` (tự xóa theo `Track`), lưu `status` (`synced` | `plain` | `instrumental` | `not_found`), nội dung synced/plain, nguồn `lrclib` và thời điểm tra cứu, kèm migration idempotent.
- [x] Backend định nghĩa cổng trừu tượng `LyricsProvider` và bộ chuyển đổi LRCLIB làm sạch hậu tố rác trên tiêu đề YouTube trước khi tra cứu, ưu tiên khớp chính xác rồi fallback sang tìm kiếm theo chênh lệch thời lượng nhỏ nhất (≤ 5 giây), giới hạn timeout 6 giây, và cache cả kết quả `not_found` trong 7 ngày để tránh gọi lặp.
- [x] Endpoint `GET /api/tracks/:id/lyrics` (yêu cầu đăng nhập) đọc từ cache database trước, chỉ gọi `LyricsProvider` khi chưa có hoặc bản ghi `not_found` đã quá hạn, lưu kết quả rồi trả về kèm danh sách dòng lời đã phân tích.
- [x] Giao diện lời bài hát trên Desktop (mở từ thanh Now Playing) và trong Mobile Player Sheet tuân thủ Apple HIG, tôn trọng `prefers-reduced-motion`, tự cuộn theo câu đang phát, tạm dừng tự cuộn 4 giây khi người dùng cuộn tay, cho phép bấm vào dòng có timestamp để tua, và hiển thị rõ ràng trạng thái đang tải / plain / instrumental / không tìm thấy.
- [x] Lỗi hoặc timeout từ LRCLIB không làm gián đoạn luồng phát âm thanh đang chạy.
- [x] Có HTTP seam test (với fake `LyricsProvider` và PostgreSQL thật) xác minh cả 4 trạng thái lời, cache ngăn gọi lặp provider, hết hạn `not_found`, và xử lý lỗi/timeout; cùng test frontend xác minh đồng bộ dòng đang hát và click-to-seek.

## Comments

- Resolved on `feat/musound-v2` (commits `d3e6559`, merged at `829b66b`; review polish `e3837a6` merged at `d19e87f` added `motion-reduce:transition-none` and user-intent scroll-pause handling).
- Verified with `pnpm -r typecheck` and `pnpm -r test` (`@musound/shared`: 15/15, `@musound/api`: 61/61, `@musound/web`: 69/69).
