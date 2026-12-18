"use client";

import type { Playlist } from "@musound/shared";
import { AlertCircle, Disc3 } from "lucide-react";
import { type FormEvent, useState } from "react";
import { ApiError } from "../lib/api";
import { usePlaylistsStore } from "../store/playlistsStore";

interface CreatePlaylistFormProps {
  onCreated?: (playlist: Playlist) => void;
  onCancel?: () => void;
  compact?: boolean;
}

export function CreatePlaylistForm({
  onCreated,
  onCancel,
  compact = false,
}: CreatePlaylistFormProps) {
  const createPlaylist = usePlaylistsStore((state) => state.createPlaylist);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError("Vui lòng nhập tên playlist");
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const created = await createPlaylist({
        name: trimmedName,
        description: description.trim() ? description.trim() : null,
      });
      setName("");
      setDescription("");
      onCreated?.(created);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else if (err instanceof Error && err.message) {
        setError(err.message);
      } else {
        setError("Không thể tạo playlist. Vui lòng thử lại.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      noValidate
      className={compact ? "space-y-2.5" : "space-y-3"}
    >
      <div>
        <label
          htmlFor={compact ? "sidebar-playlist-name" : "library-playlist-name"}
          className="sr-only"
        >
          Tên playlist
        </label>
        <input
          id={compact ? "sidebar-playlist-name" : "library-playlist-name"}
          type="text"
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            if (error) {
              setError(null);
            }
          }}
          placeholder="Tên playlist mới..."
          maxLength={120}
          disabled={submitting}
          autoFocus
          className="min-h-[44px] w-full rounded-xl border border-[var(--separator)] bg-[var(--bg-grouped)] px-3 text-[15px] text-[var(--label)] placeholder:text-[var(--label-2)] min-[900px]:min-h-[36px] min-[900px]:text-[14px]"
        />
      </div>

      {!compact ? (
        <div>
          <label htmlFor="library-playlist-description" className="sr-only">
            Mô tả playlist
          </label>
          <input
            id="library-playlist-description"
            type="text"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="Mô tả ngắn (không bắt buộc)"
            maxLength={500}
            disabled={submitting}
            className="min-h-[44px] w-full rounded-xl border border-[var(--separator)] bg-[var(--bg-grouped)] px-3 text-[15px] text-[var(--label)] placeholder:text-[var(--label-2)] min-[900px]:min-h-[36px] min-[900px]:text-[14px]"
          />
        </div>
      ) : null}

      {error ? (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-xl border px-3 py-2 text-[13px]"
          style={{
            backgroundColor: "var(--danger-bg)",
            borderColor: "var(--danger-border)",
            color: "var(--danger-text)",
          }}
        >
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      ) : null}

      <div className="flex items-center gap-2">
        <button
          type="submit"
          disabled={submitting}
          className="flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl px-3 text-[14px] font-semibold text-white transition-opacity hover:opacity-95 disabled:opacity-60 min-[900px]:min-h-[34px] min-[900px]:text-[13px]"
          style={{ backgroundColor: "var(--accent-fill)" }}
        >
          {submitting ? (
            <>
              <Disc3 className="h-4 w-4 animate-spin" aria-hidden="true" />
              <span>Đang tạo...</span>
            </>
          ) : (
            <span>Tạo playlist</span>
          )}
        </button>

        {onCancel ? (
          <button
            type="button"
            onClick={onCancel}
            disabled={submitting}
            className="flex min-h-[44px] items-center justify-center rounded-xl bg-[var(--fill-subtle)] px-3 text-[14px] font-medium text-[var(--label)] transition-opacity hover:opacity-80 min-[900px]:min-h-[34px] min-[900px]:text-[13px]"
          >
            Hủy
          </button>
        ) : null}
      </div>
    </form>
  );
}
