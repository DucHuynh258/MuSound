"use client";

import { ListMusic } from "lucide-react";
import { useState } from "react";

interface PlaylistArtworkProps {
  coverUrl: string | null;
  name: string;
  sizeClass?: string;
  iconSizeClass?: string;
  roundedClass?: string;
}

export function PlaylistArtwork({
  coverUrl,
  name,
  sizeClass = "h-12 w-12",
  iconSizeClass = "h-5 w-5",
  roundedClass = "rounded-xl",
}: PlaylistArtworkProps) {
  const [failed, setFailed] = useState(false);

  if (coverUrl && !failed) {
    return (
      <div
        className={`relative shrink-0 overflow-hidden border border-[var(--separator)] bg-[var(--fill-subtle)] ${sizeClass} ${roundedClass}`}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={coverUrl}
          alt={`Ảnh bìa playlist ${name}`}
          onError={() => setFailed(true)}
          className="h-full w-full object-cover"
          loading="lazy"
        />
      </div>
    );
  }

  return (
    <div
      className={`flex shrink-0 items-center justify-center border border-[var(--separator)] bg-[var(--fill-subtle)] ${sizeClass} ${roundedClass}`}
    >
      <ListMusic className={`${iconSizeClass} text-[var(--label-2)]`} aria-hidden="true" />
    </div>
  );
}
