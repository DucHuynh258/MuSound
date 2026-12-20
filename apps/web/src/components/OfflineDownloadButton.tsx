"use client";

import { AlertCircle, CheckCircle2, Disc3, Download } from "lucide-react";
import { useEffect, useState } from "react";
import { desktopBridge } from "../lib/desktopBridge";
import { type PlayableTrack, isLocalTrack } from "../lib/localLibrary";
import { useOfflineStore } from "../store/offlineStore";
import { useToastStore } from "../store/toastStore";

interface OfflineDownloadButtonProps {
  track: PlayableTrack;
  theme?: "adaptive" | "immersive";
}

export function OfflineDownloadButton({
  track,
  theme = "adaptive",
}: OfflineDownloadButtonProps) {
  const [isDesktop, setIsDesktop] = useState(false);

  const status = useOfflineStore((state) => state.statusesById[track.id] ?? "idle");
  const progress = useOfflineStore((state) => state.progressById[track.id] ?? 0);
  const errorMessage = useOfflineStore((state) => state.errorsById[track.id]);
  const saveTrackOffline = useOfflineStore((state) => state.saveTrackOffline);
  const deleteOfflineTrack = useOfflineStore((state) => state.deleteOfflineTrack);

  useEffect(() => {
    setIsDesktop(desktopBridge.isDesktop());
  }, []);

  if (!isDesktop || isLocalTrack(track)) {
    return null;
  }

  function handleSave() {
    useToastStore.getState().showToast(`Đang tải offline "${track.title}"`);
    void saveTrackOffline(track).then((ok) => {
      if (ok) {
        useToastStore.getState().showToast("Đã lưu nghe offline", { tone: "success" });
      } else if (useOfflineStore.getState().statusesById[track.id] === "error") {
        useToastStore.getState().showToast("Lưu offline thất bại", { tone: "error" });
      }
    });
  }

  function handleDelete() {
    void deleteOfflineTrack(track.id).then(() => {
      const afterStatus = useOfflineStore.getState().statusesById[track.id];
      if (afterStatus !== "saved") {
        useToastStore.getState().showToast("Đã xóa bản offline");
      } else {
        useToastStore.getState().showToast("Không thể xóa bản offline", { tone: "error" });
      }
    });
  }

  const isImmersive = theme === "immersive";
  const btnSizeClass =
    "h-11 w-11 min-h-[44px] min-w-[44px] min-[900px]:h-8 min-[900px]:w-8 min-[900px]:min-h-[28px] min-[900px]:min-w-[28px]";

  if (status === "downloading") {
    const pct = Math.max(0, Math.min(100, Math.round(progress)));
    return (
      <span
        role="status"
        onClick={(event) => event.stopPropagation()}
        aria-label={`Đang tải offline ${track.title} ${pct}%`}
        title={`Đang tải offline (${pct}%)`}
        className={`inline-flex h-11 min-w-[44px] items-center justify-center gap-1 rounded-lg px-1.5 text-[11px] font-semibold tabular-nums min-[900px]:h-8 ${
          isImmersive
            ? "bg-white/15 text-[var(--accent-text)]"
            : "bg-[var(--fill-subtle)] text-[var(--accent-text)]"
        }`}
      >
        <Disc3 className="h-3.5 w-3.5 animate-spin shrink-0" aria-hidden="true" />
        <span>{pct}%</span>
      </span>
    );
  }

  if (status === "saved") {
    return (
      <button
        type="button"
        onClick={(event) => {
          event.stopPropagation();
          handleDelete();
        }}
        aria-label={`Xóa bản offline ${track.title}`}
        title="Đã lưu offline — bấm để xóa"
        className={`apple-press flex cursor-pointer items-center justify-center rounded-lg ${btnSizeClass} ${
          isImmersive
            ? "text-[var(--accent-text)] hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/85"
            : "text-[var(--accent-text)] hover:bg-[var(--fill-subtle)]"
        }`}
      >
        <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
      </button>
    );
  }

  if (status === "error") {
    return (
      <button
        type="button"
        onClick={(event) => {
          event.stopPropagation();
          handleSave();
        }}
        aria-label={`Thử lưu offline lại ${track.title}`}
        title={errorMessage || "Lưu offline thất bại — bấm để thử lại"}
        className={`apple-press flex cursor-pointer items-center justify-center rounded-lg ${btnSizeClass} ${
          isImmersive
            ? "text-[#ffb0be] hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/85"
            : "text-[var(--danger-text)] hover:bg-[var(--fill-subtle)]"
        }`}
      >
        <AlertCircle className="h-4 w-4" aria-hidden="true" />
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation();
        handleSave();
      }}
      aria-label={`Lưu offline ${track.title}`}
      title="Lưu nghe offline"
      className={`apple-press flex cursor-pointer items-center justify-center rounded-lg ${btnSizeClass} ${
        isImmersive
          ? "text-white/85 hover:bg-white/15 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/85"
          : "text-[var(--label-2)] hover:bg-[var(--fill-subtle)] hover:text-[var(--label)]"
      }`}
    >
      <Download className="h-4 w-4" aria-hidden="true" />
    </button>
  );
}
