"use client";

import { Download, RefreshCw, X } from "lucide-react";
import { formatFileSize } from "../lib/format";
import { useDesktopUpdateStore } from "../store/desktopUpdateStore";

interface DesktopUpdateBannerProps {
  isDesktop: boolean;
}

export function DesktopUpdateBanner({ isDesktop }: DesktopUpdateBannerProps) {
  const status = useDesktopUpdateStore((state) => state.status);
  const availableUpdate = useDesktopUpdateStore((state) => state.availableUpdate);
  const progress = useDesktopUpdateStore((state) => state.progress);
  const downloadedBytes = useDesktopUpdateStore((state) => state.downloadedBytes);
  const totalBytes = useDesktopUpdateStore((state) => state.totalBytes);
  const error = useDesktopUpdateStore((state) => state.error);
  const dismissed = useDesktopUpdateStore((state) => state.dismissed);
  const installUpdate = useDesktopUpdateStore((state) => state.installUpdate);
  const dismissBanner = useDesktopUpdateStore((state) => state.dismissBanner);

  const visible =
    isDesktop &&
    !dismissed &&
    availableUpdate !== null &&
    (status === "available" ||
      status === "downloading" ||
      status === "installing" ||
      status === "error");

  if (!visible || !availableUpdate) {
    return null;
  }

  const isBusy = status === "downloading" || status === "installing";
  const downloadedLabel = formatFileSize(downloadedBytes);
  const totalLabel = formatFileSize(totalBytes);
  const progressLabel =
    status === "installing"
      ? "Đang cài đặt và khởi động lại..."
      : progress !== null
        ? `Đang tải ${progress}%${downloadedLabel && totalLabel ? ` (${downloadedLabel} / ${totalLabel})` : ""}`
        : downloadedLabel
          ? `Đang tải ${downloadedLabel}...`
          : "Đang tải bản cập nhật...";

  const notesSnippet = availableUpdate.body?.trim();

  return (
    <div
      role="status"
      className="mb-5 flex flex-col justify-between gap-3 rounded-2xl border border-[var(--separator)] bg-[var(--bg-cell)] px-4 py-3.5 sm:flex-row sm:items-center"
    >
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex items-start gap-2.5">
          <Download
            className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent-text)]"
            aria-hidden="true"
          />
          <div className="min-w-0 flex-1">
            <p className="text-[14px] font-semibold text-[var(--label)]">
              Có bản cập nhật mới v{availableUpdate.version}
            </p>
            {status === "error" && error ? (
              <p className="text-[13px] text-[var(--accent-text)]">{error}</p>
            ) : isBusy ? (
              <p className="text-[13px] text-[var(--label-2)]">{progressLabel}</p>
            ) : notesSnippet ? (
              <p className="line-clamp-2 text-[13px] text-[var(--label-2)]">
                {notesSnippet}
              </p>
            ) : (
              <p className="text-[13px] text-[var(--label-2)]">
                Dữ liệu nhạc trên máy và nhạc offline sẽ được giữ nguyên sau khi nâng cấp.
              </p>
            )}
          </div>
        </div>

        {isBusy ? (
          <div
            className="ml-6 h-1.5 overflow-hidden rounded-full bg-[var(--fill-subtle)]"
            aria-hidden="true"
          >
            <div
              className="h-full rounded-full transition-[width] duration-150"
              style={{
                width: `${status === "installing" ? 100 : (progress ?? 8)}%`,
                backgroundColor: "var(--accent-fill)",
              }}
            />
          </div>
        ) : null}
      </div>

      <div className="flex shrink-0 items-center gap-2">
        <button
          type="button"
          onClick={() => void installUpdate()}
          disabled={isBusy}
          className="apple-press inline-flex min-h-[36px] items-center gap-1.5 rounded-xl px-3.5 text-[13px] font-semibold text-white hover:opacity-95 disabled:opacity-60"
          style={{ backgroundColor: "var(--accent-fill)" }}
        >
          {isBusy ? (
            <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          <span>
            {status === "installing"
              ? "Đang cài..."
              : status === "downloading"
                ? progress !== null
                  ? `Đang tải ${progress}%`
                  : "Đang tải..."
                : status === "error"
                  ? "Thử lại"
                  : "Cập nhật ngay"}
          </span>
        </button>

        {!isBusy ? (
          <button
            type="button"
            onClick={dismissBanner}
            aria-label="Để sau"
            className="apple-press inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-[var(--separator)] bg-[var(--bg-grouped)] px-3 text-[13px] font-medium text-[var(--label)] hover:bg-[var(--fill-subtle)]"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Để sau</span>
          </button>
        ) : null}
      </div>
    </div>
  );
}
