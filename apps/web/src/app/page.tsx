import { Disc3, Heart, Home, Library, ListMusic, Play, Search, SkipForward } from "lucide-react";

const navItems = [
  { label: "Trang chủ", icon: Home, active: true },
  { label: "Tìm kiếm", icon: Search, active: false },
];

const libraryItems = [
  { label: "Yêu thích", icon: Heart },
  { label: "Nghe gần đây", icon: Disc3 },
  { label: "Playlist của tôi", icon: ListMusic },
];

export default function HomePage() {
  return (
    <div className="flex min-h-dvh flex-col md:flex-row">
      {/* Sidebar Desktop (>= 900px / md) */}
      <aside className="apple-glass hidden w-64 shrink-0 flex-col justify-between border-r border-[var(--separator)] p-4 md:flex">
        <div className="space-y-6">
          <div className="flex items-center gap-2.5 px-2 pt-1">
            <span
              className="flex h-8 w-8 items-center justify-center rounded-lg text-white"
              style={{ backgroundColor: "var(--accent)" }}
            >
              <Disc3 className="h-4 w-4" aria-hidden="true" />
            </span>
            <span className="text-[17px] font-semibold tracking-tight">MuSound</span>
          </div>

          <nav aria-label="Điều hướng chính" className="space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.label}
                  type="button"
                  className="flex min-h-9 w-full items-center gap-3 rounded-lg px-2.5 text-left text-[14px] font-medium transition-colors"
                  style={{
                    backgroundColor: item.active ? "var(--fill-subtle)" : "transparent",
                    color: item.active ? "var(--accent-text)" : "var(--label)",
                  }}
                >
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="space-y-1">
            <p className="px-2.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--label-2)]">
              Thư viện
            </p>
            {libraryItems.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.label}
                  type="button"
                  className="flex min-h-9 w-full items-center gap-3 rounded-lg px-2.5 text-left text-[14px] font-medium text-[var(--label)] transition-colors hover:bg-[var(--fill-subtle)]"
                >
                  <Icon className="h-4 w-4 shrink-0 text-[var(--label-2)]" aria-hidden="true" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <p className="px-2 text-[12px] text-[var(--label-2)]">Giai đoạn 1 — Khung Monorepo</p>
      </aside>

      {/* Nội dung chính */}
      <main className="flex-1 px-4 pb-36 pt-6 md:px-8 md:pb-28 md:pt-8">
        <header className="mb-8 flex items-center justify-between gap-4">
          <div>
            <h1 className="text-[28px] font-bold tracking-tight">Trang chủ</h1>
            <p className="mt-1 text-[14px] text-[var(--label-2)]">
              Nghe nhạc cá nhân tối giản, liền mạch trên Web và PWA.
            </p>
          </div>
        </header>

        <section
          aria-label="Trạng thái khởi tạo"
          className="rounded-2xl border border-[var(--separator)] bg-[var(--bg-cell)] p-6"
        >
          <h2 className="text-[17px] font-semibold">MuSound đã sẵn sàng cho Giai đoạn 2</h2>
          <p className="mt-2 text-[14px] leading-relaxed text-[var(--label-2)]">
            Khung Monorepo, hệ thống Design Tokens Light/Dark theo Apple HIG và cấu hình môi trường
            cục bộ đã được khởi tạo. Các tính năng tài khoản, tìm kiếm YouTube, upload và phát nhạc
            Hybrid sẽ được kết nối ở bước tiếp theo.
          </p>
        </section>
      </main>

      {/* Floating Now Playing Bar (Liquid Glass) */}
      <div className="pointer-events-none fixed inset-x-0 bottom-16 z-20 px-3 md:bottom-4 md:left-64 md:px-6">
        <div className="apple-glass pointer-events-auto mx-auto flex h-14 max-w-4xl items-center justify-between gap-4 rounded-2xl px-4">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[var(--fill-subtle)]">
              <Disc3 className="h-5 w-5 text-[var(--label-2)]" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <p className="truncate text-[14px] font-semibold">Chưa phát bài hát nào</p>
              <p className="truncate text-[12px] text-[var(--label-2)]">
                Chọn một bài hát hoặc dán link YouTube để bắt đầu
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              aria-label="Phát nhạc"
              className="flex h-11 w-11 items-center justify-center rounded-full text-[var(--label)] transition-colors hover:bg-[var(--fill-subtle)] md:h-9 md:w-9"
            >
              <Play className="h-4 w-4 fill-current" aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label="Bài tiếp theo"
              className="flex h-11 w-11 items-center justify-center rounded-full text-[var(--label-2)] transition-colors hover:bg-[var(--fill-subtle)] md:h-9 md:w-9"
            >
              <SkipForward className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>

      {/* Tab Bar Mobile (< 900px / md) */}
      <nav
        aria-label="Thanh điều hướng di động"
        className="apple-glass fixed inset-x-0 bottom-0 z-20 flex h-14 items-center justify-around border-t border-[var(--separator)] px-2 md:hidden"
      >
        <button
          type="button"
          className="flex h-11 min-w-16 flex-col items-center justify-center gap-0.5 text-[11px] font-medium"
          style={{ color: "var(--accent-text)" }}
        >
          <Home className="h-5 w-5" aria-hidden="true" />
          <span>Trang chủ</span>
        </button>
        <button
          type="button"
          className="flex h-11 min-w-16 flex-col items-center justify-center gap-0.5 text-[11px] font-medium text-[var(--label-2)]"
        >
          <Search className="h-5 w-5" aria-hidden="true" />
          <span>Tìm kiếm</span>
        </button>
        <button
          type="button"
          className="flex h-11 min-w-16 flex-col items-center justify-center gap-0.5 text-[11px] font-medium text-[var(--label-2)]"
        >
          <Library className="h-5 w-5" aria-hidden="true" />
          <span>Thư viện</span>
        </button>
      </nav>
    </div>
  );
}
