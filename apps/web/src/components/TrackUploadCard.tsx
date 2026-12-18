"use client";

import {
  MAX_UPLOAD_SIZE_BYTES,
  isAllowedAudioExtension,
} from "@musound/shared";
import { AlertCircle, CheckCircle2, FileAudio, Upload } from "lucide-react";
import { type ChangeEvent, type FormEvent, useRef, useState } from "react";
import { formatFileSize } from "../lib/format";
import { useTracksStore } from "../store/tracksStore";

function extractDefaultTitle(filename: string): string {
  return filename.replace(/\.[^.]+$/, "").trim();
}

async function readAudioDurationSec(file: File): Promise<number> {
  if (typeof window === "undefined" || typeof URL === "undefined") {
    return 0;
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    return await new Promise<number>((resolve) => {
      const audio = document.createElement("audio");
      audio.preload = "metadata";
      const cleanup = () => {
        audio.removeAttribute("src");
        audio.load();
      };
      audio.onloadedmetadata = () => {
        const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? Math.round(audio.duration) : 0;
        cleanup();
        resolve(dur);
      };
      audio.onerror = () => {
        cleanup();
        resolve(0);
      };
      audio.src = objectUrl;
    });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function TrackUploadCard() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const { uploading, uploadError, uploadTrack, clearUploadError } = useTracksStore();

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [artist, setArtist] = useState("");
  const [detectedDuration, setDetectedDuration] = useState<number>(0);
  const [localError, setLocalError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const activeError = localError ?? uploadError;

  async function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    setLocalError(null);
    setSuccessMessage(null);
    clearUploadError();

    const file = event.target.files?.[0] ?? null;
    if (!file) {
      setSelectedFile(null);
      setDetectedDuration(0);
      return;
    }

    if (!isAllowedAudioExtension(file.name)) {
      setSelectedFile(null);
      setDetectedDuration(0);
      event.target.value = "";
      setLocalError("Định dạng không được hỗ trợ. Chỉ chấp nhận .mp3, .m4a, .flac, .wav");
      return;
    }

    if (file.size > MAX_UPLOAD_SIZE_BYTES) {
      setSelectedFile(null);
      setDetectedDuration(0);
      event.target.value = "";
      setLocalError("Tệp âm thanh vượt quá giới hạn tối đa 50 MB");
      return;
    }

    setSelectedFile(file);
    setTitle((prev) => (prev.trim() ? prev : extractDefaultTitle(file.name)));

    const duration = await readAudioDurationSec(file);
    setDetectedDuration(duration);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLocalError(null);
    setSuccessMessage(null);
    clearUploadError();

    if (!selectedFile) {
      setLocalError("Vui lòng chọn tệp âm thanh (.mp3, .m4a, .flac, .wav) để tải lên");
      return;
    }

    try {
      const created = await uploadTrack({
        file: selectedFile,
        title: title.trim() || undefined,
        artist: artist.trim() || undefined,
        durationSec: detectedDuration,
      });

      setSelectedFile(null);
      setTitle("");
      setArtist("");
      setDetectedDuration(0);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
      setSuccessMessage(`Đã tải lên "${created.title}" thành công`);
    } catch {
      // Error is exposed via tracksStore.uploadError
    }
  }

  return (
    <section
      aria-label="Tải nhạc cá nhân lên"
      className="rounded-2xl border border-[var(--separator)] bg-[var(--bg-cell)] p-5 sm:p-6"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-[17px] font-semibold text-[var(--label)]">Tải nhạc cá nhân lên</h2>
          <p className="mt-1 text-[14px] text-[var(--label-2)]">
            Hỗ trợ .mp3, .m4a, .flac, .wav (tối đa 50 MB mỗi tệp).
          </p>
        </div>
      </div>

      <form onSubmit={handleSubmit} noValidate className="mt-4 space-y-4">
        {activeError ? (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-xl border px-3.5 py-3 text-[14px] leading-snug"
            style={{
              backgroundColor: "var(--danger-bg)",
              borderColor: "var(--danger-border)",
              color: "var(--danger-text)",
            }}
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{activeError}</span>
          </div>
        ) : null}

        {successMessage ? (
          <div
            role="status"
            className="flex items-center gap-2 rounded-xl border border-[var(--separator)] bg-[var(--bg-grouped)] px-3.5 py-2.5 text-[14px] font-medium text-[var(--label)]"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--accent-text)]" aria-hidden="true" />
            <span>{successMessage}</span>
          </div>
        ) : null}

        <div>
          <label
            htmlFor="track-file-input"
            className="block text-[14px] font-medium text-[var(--label)]"
          >
            Tệp âm thanh
          </label>
          <div className="mt-1.5 flex flex-col gap-2 sm:flex-row sm:items-center">
            <input
              ref={fileInputRef}
              id="track-file-input"
              type="file"
              accept=".mp3,.m4a,.flac,.wav,audio/mpeg,audio/mp4,audio/flac,audio/wav"
              onChange={handleFileChange}
              className="sr-only"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploading}
              className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-[var(--separator)] bg-[var(--bg-grouped)] px-4 text-[14px] font-medium text-[var(--label)] transition-colors hover:bg-[var(--fill-subtle)] disabled:opacity-60 min-[900px]:min-h-[36px]"
            >
              <FileAudio className="h-4 w-4 shrink-0 text-[var(--label-2)]" aria-hidden="true" />
              <span>{selectedFile ? "Đổi tệp khác" : "Chọn tệp từ máy"}</span>
            </button>

            <span className="truncate text-[13px] text-[var(--label-2)]">
              {selectedFile
                ? `${selectedFile.name} (${formatFileSize(selectedFile.size) ?? ""})`
                : "Chưa chọn tệp nào"}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label
              htmlFor="track-title-input"
              className="block text-[14px] font-medium text-[var(--label)]"
            >
              Tên bài hát (tùy chọn)
            </label>
            <input
              id="track-title-input"
              type="text"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="Tự lấy từ tên tệp nếu để trống"
              maxLength={200}
              disabled={uploading}
              className="min-h-[44px] w-full rounded-xl border border-[var(--separator)] bg-[var(--bg-grouped)] px-3.5 text-[16px] text-[var(--label)] placeholder:text-[var(--label-2)] min-[900px]:min-h-[38px] min-[900px]:text-[15px]"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="track-artist-input"
              className="block text-[14px] font-medium text-[var(--label)]"
            >
              Nghệ sĩ (tùy chọn)
            </label>
            <input
              id="track-artist-input"
              type="text"
              value={artist}
              onChange={(event) => setArtist(event.target.value)}
              placeholder="Ví dụ: Hoàng Dũng"
              maxLength={200}
              disabled={uploading}
              className="min-h-[44px] w-full rounded-xl border border-[var(--separator)] bg-[var(--bg-grouped)] px-3.5 text-[16px] text-[var(--label)] placeholder:text-[var(--label-2)] min-[900px]:min-h-[38px] min-[900px]:text-[15px]"
            />
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 pt-1">
          <button
            type="submit"
            disabled={uploading}
            className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-5 text-[15px] font-semibold text-white transition-opacity hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-60 min-[900px]:min-h-[38px]"
            style={{ backgroundColor: "var(--accent-fill)" }}
          >
            <Upload className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{uploading ? "Đang tải lên..." : "Tải lên bài hát"}</span>
          </button>
        </div>
      </form>
    </section>
  );
}
