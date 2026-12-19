import type { SearchCandidate, Track } from "@musound/shared";
import { sql } from "drizzle-orm";
import type { db as appDb } from "../db/index.js";
import { type TrackRow, tracks } from "../db/schema.js";

type TrackDbExecutor = Pick<NonNullable<typeof appDb>, "insert">;

export function toPublicTrack(row: TrackRow): Track {
  return {
    id: row.id,
    sourceType: row.sourceType,
    sourceId: row.sourceId,
    title: row.title,
    artist: row.artist,
    durationSec: row.durationSec,
    thumbnailUrl: row.thumbnailUrl,
    cacheStatus: row.cacheStatus,
    isCached: row.cacheStatus === "cached" && Boolean(row.storageKey),
    mimeType: row.mimeType,
    fileSizeBytes: row.fileSizeBytes,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Upserts YouTube track candidates by `source_id` without overwriting existing
 * cache state, positive durations, or non-null thumbnails when incoming metadata is sparse.
 * Returns upserted rows ordered to match the deduplicated input sequence.
 */
export async function upsertYouTubeTracks(
  executor: TrackDbExecutor,
  candidates: readonly SearchCandidate[]
): Promise<TrackRow[]> {
  const seen = new Set<string>();
  const uniqueCandidates: SearchCandidate[] = [];
  for (const candidate of candidates) {
    const sourceId = candidate.sourceId.trim();
    if (!sourceId || seen.has(sourceId)) {
      continue;
    }
    seen.add(sourceId);
    uniqueCandidates.push({ ...candidate, sourceId });
  }
  if (uniqueCandidates.length === 0) {
    return [];
  }

  const upserted = await executor
    .insert(tracks)
    .values(
      uniqueCandidates.map((candidate) => ({
        sourceType: "youtube" as const,
        sourceId: candidate.sourceId,
        title: candidate.title,
        artist: candidate.artist,
        durationSec: candidate.durationSec,
        thumbnailUrl: candidate.thumbnailUrl,
        storageKey: null,
        mimeType: null,
        fileSizeBytes: null,
        cacheStatus: "none" as const,
        uploadedBy: null,
      }))
    )
    .onConflictDoUpdate({
      target: tracks.sourceId,
      set: {
        title: sql`excluded.title`,
        artist: sql`excluded.artist`,
        durationSec: sql`CASE WHEN excluded.duration_sec > 0 THEN excluded.duration_sec ELSE ${tracks.durationSec} END`,
        thumbnailUrl: sql`COALESCE(excluded.thumbnail_url, ${tracks.thumbnailUrl})`,
      },
    })
    .returning();

  const bySourceId = new Map<string, TrackRow>();
  for (const row of upserted) {
    if (row.sourceId) {
      bySourceId.set(row.sourceId, row);
    }
  }

  const ordered: TrackRow[] = [];
  for (const candidate of uniqueCandidates) {
    const row = bySourceId.get(candidate.sourceId);
    if (row) {
      ordered.push(row);
    }
  }
  return ordered;
}

export function deriveTitleFromFilename(filename: string): string {
  const baseName = filename.split(/[/\\]/).pop() ?? filename;
  const stripped = baseName.replace(/\.[^.]+$/, "").trim();
  return stripped || "Bài hát không tên";
}
