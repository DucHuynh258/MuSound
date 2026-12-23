import type { TrackFeedbackEvent } from "@musound/shared";
import { and, desc, eq, gt, notInArray, sql } from "drizzle-orm";
import { db } from "../db/index.js";
import { likes, playHistory, trackFeedback, tracks } from "../db/schema.js";

export const SUPPRESSION_THRESHOLD = -3;
export const SUPPRESSION_DAYS = 90;
export const MIN_FEEDBACK_SCORE = -6;
export const MAX_FEEDBACK_SCORE = 3;

const EVENT_DELTAS: Partial<Record<TrackFeedbackEvent, number>> = {
  suggestion_removed: -2,
  suggestion_skipped: -1,
  suggestion_ignored: -0.5,
  suggestion_completed: 1,
  undo_removed: 2,
};

function clampScore(value: number): number {
  return Math.min(MAX_FEEDBACK_SCORE, Math.max(MIN_FEEDBACK_SCORE, value));
}

function futureSuppressionDate(): Date {
  return new Date(Date.now() + SUPPRESSION_DAYS * 24 * 60 * 60 * 1000);
}

export interface FeedbackResult {
  trackId: string;
  score: number;
  suppressed: boolean;
}

export async function applyTrackFeedback(
  userId: string,
  trackId: string,
  event: TrackFeedbackEvent
): Promise<FeedbackResult> {
  if (!db) {
    throw new Error("DB_UNAVAILABLE");
  }

  const [likedRow] = await db
    .select({ trackId: likes.trackId })
    .from(likes)
    .where(and(eq(likes.userId, userId), eq(likes.trackId, trackId)))
    .limit(1);
  const isLiked = Boolean(likedRow);

  const now = new Date();
  const suppressedDate = futureSuppressionDate();

  if (event === "not_interested") {
    const [row] = await db
      .insert(trackFeedback)
      .values({
        userId,
        trackId,
        score: MIN_FEEDBACK_SCORE,
        scoreBeforeBlock: 0,
        suppressedUntil: isLiked ? null : suppressedDate,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [trackFeedback.userId, trackFeedback.trackId],
        set: {
          scoreBeforeBlock: sql`COALESCE(${trackFeedback.scoreBeforeBlock}, ${trackFeedback.score})`,
          score: MIN_FEEDBACK_SCORE,
          suppressedUntil: isLiked ? null : suppressedDate,
          updatedAt: now,
        },
      })
      .returning();

    return {
      trackId,
      score: row.score,
      suppressed: Boolean(row.suppressedUntil && row.suppressedUntil.getTime() > Date.now() && !isLiked),
    };
  }

  if (event === "undo_not_interested") {
    const [existing] = await db
      .select()
      .from(trackFeedback)
      .where(and(eq(trackFeedback.userId, userId), eq(trackFeedback.trackId, trackId)))
      .limit(1);

    if (!existing) {
      return { trackId, score: 0, suppressed: false };
    }

    const restoredScore = clampScore(existing.scoreBeforeBlock ?? 0);
    const [row] = await db
      .update(trackFeedback)
      .set({
        score: restoredScore,
        scoreBeforeBlock: null,
        suppressedUntil: null,
        updatedAt: now,
      })
      .where(and(eq(trackFeedback.userId, userId), eq(trackFeedback.trackId, trackId)))
      .returning();

    return {
      trackId,
      score: row.score,
      suppressed: false,
    };
  }

  const delta = EVENT_DELTAS[event] ?? 0;
  const removeDelta = event === "suggestion_removed" ? 1 : event === "undo_removed" ? -1 : 0;
  const skipDelta = event === "suggestion_skipped" ? 1 : 0;
  const ignoreDelta = event === "suggestion_ignored" ? 1 : 0;

  const initialScore = clampScore(delta);
  const initialSuppressedUntil =
    !isLiked && initialScore <= SUPPRESSION_THRESHOLD ? suppressedDate : null;

  const nextScoreSql = sql`LEAST(${MAX_FEEDBACK_SCORE}::real, GREATEST(${MIN_FEEDBACK_SCORE}::real, ${trackFeedback.score} + ${delta}::real))`;

  const nextSuppressedSql = isLiked
    ? sql`NULL::timestamptz`
    : event === "undo_removed"
      ? sql`CASE WHEN ${nextScoreSql} > ${SUPPRESSION_THRESHOLD}::real THEN NULL::timestamptz ELSE ${trackFeedback.suppressedUntil} END`
      : sql`CASE WHEN ${nextScoreSql} <= ${SUPPRESSION_THRESHOLD}::real THEN ${suppressedDate.toISOString()}::timestamptz ELSE ${trackFeedback.suppressedUntil} END`;

  const [row] = await db
    .insert(trackFeedback)
    .values({
      userId,
      trackId,
      score: initialScore,
      removeCount: Math.max(0, removeDelta),
      skipCount: skipDelta,
      ignoreCount: ignoreDelta,
      suppressedUntil: initialSuppressedUntil,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [trackFeedback.userId, trackFeedback.trackId],
      set: {
        score: nextScoreSql,
        removeCount: sql`GREATEST(0, ${trackFeedback.removeCount} + ${removeDelta}::integer)`,
        skipCount: sql`${trackFeedback.skipCount} + ${skipDelta}::integer`,
        ignoreCount: sql`${trackFeedback.ignoreCount} + ${ignoreDelta}::integer`,
        suppressedUntil: nextSuppressedSql,
        updatedAt: now,
      },
    })
    .returning();

  return {
    trackId,
    score: row.score,
    suppressed: Boolean(row.suppressedUntil && row.suppressedUntil.getTime() > Date.now() && !isLiked),
  };
}

export async function getSuppressedTrackIds(userId: string): Promise<Set<string>> {
  if (!db) {
    return new Set();
  }

  const likedSubquery = db
    .select({ trackId: likes.trackId })
    .from(likes)
    .where(eq(likes.userId, userId));

  const rows = await db
    .select({ trackId: trackFeedback.trackId })
    .from(trackFeedback)
    .where(
      and(
        eq(trackFeedback.userId, userId),
        gt(trackFeedback.suppressedUntil, new Date()),
        notInArray(trackFeedback.trackId, likedSubquery)
      )
    );

  return new Set(rows.map((row) => row.trackId));
}

export function normalizeArtistKey(artist: string): string {
  const normalized = artist
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .replace(/[\(\[]\s*(?:feat\.?|ft\.?|featuring)\b[^\)\]]*[\)\]]/g, " ")
    .replace(/\b(?:feat\.?|ft\.?|featuring)\b.*$/g, " ")
    .trim();
  const primary = normalized.split(/\s*(?:,|&|\/)\s*|\s+x\s+/)[0] ?? "";
  return primary.replace(/\s+/g, " ").trim();
}

export interface UserTasteSignals {
  suppressedTrackIds: Set<string>;
  trackScoreByTrackId: Map<string, number>;
  artistFeedbackScore: Map<string, number>;
  likedArtistCounts: Map<string, number>;
  recentArtistCounts: Map<string, number>;
}

export async function getUserTasteSignals(userId: string): Promise<UserTasteSignals> {
  const suppressedTrackIds = new Set<string>();
  const trackScoreByTrackId = new Map<string, number>();
  const artistFeedbackScore = new Map<string, number>();
  const likedArtistCounts = new Map<string, number>();
  const recentArtistCounts = new Map<string, number>();

  if (!db) {
    return {
      suppressedTrackIds,
      trackScoreByTrackId,
      artistFeedbackScore,
      likedArtistCounts,
      recentArtistCounts,
    };
  }

  const [likedRows, feedbackRows, historyRows] = await Promise.all([
    db
      .select({ trackId: likes.trackId, artist: tracks.artist })
      .from(likes)
      .innerJoin(tracks, eq(likes.trackId, tracks.id))
      .where(eq(likes.userId, userId))
      .orderBy(desc(likes.createdAt))
      .limit(200),
    db
      .select({
        trackId: trackFeedback.trackId,
        score: trackFeedback.score,
        suppressedUntil: trackFeedback.suppressedUntil,
        artist: tracks.artist,
      })
      .from(trackFeedback)
      .innerJoin(tracks, eq(trackFeedback.trackId, tracks.id))
      .where(eq(trackFeedback.userId, userId)),
    db
      .select({ artist: tracks.artist })
      .from(playHistory)
      .innerJoin(tracks, eq(playHistory.trackId, tracks.id))
      .where(eq(playHistory.userId, userId))
      .orderBy(desc(playHistory.playedAt))
      .limit(50),
  ]);

  const likedTrackIds = new Set<string>();
  for (const row of likedRows) {
    likedTrackIds.add(row.trackId);
    const key = normalizeArtistKey(row.artist);
    if (key) {
      likedArtistCounts.set(key, (likedArtistCounts.get(key) ?? 0) + 1);
    }
  }

  const nowMs = Date.now();
  const artistScoreTotals = new Map<string, { sum: number; count: number }>();
  for (const row of feedbackRows) {
    trackScoreByTrackId.set(row.trackId, row.score);
    if (
      row.suppressedUntil &&
      row.suppressedUntil.getTime() > nowMs &&
      !likedTrackIds.has(row.trackId)
    ) {
      suppressedTrackIds.add(row.trackId);
    }
    const key = normalizeArtistKey(row.artist);
    if (key) {
      const entry = artistScoreTotals.get(key) ?? { sum: 0, count: 0 };
      entry.sum += row.score;
      entry.count += 1;
      artistScoreTotals.set(key, entry);
    }
  }
  for (const [key, entry] of artistScoreTotals) {
    artistFeedbackScore.set(key, entry.sum / entry.count);
  }

  for (const row of historyRows) {
    const key = normalizeArtistKey(row.artist);
    if (key) {
      recentArtistCounts.set(key, (recentArtistCounts.get(key) ?? 0) + 1);
    }
  }

  return {
    suppressedTrackIds,
    trackScoreByTrackId,
    artistFeedbackScore,
    likedArtistCounts,
    recentArtistCounts,
  };
}

export async function clearTrackFeedback(userId: string, trackId: string): Promise<void> {
  if (!db) {
    return;
  }
  await db
    .delete(trackFeedback)
    .where(and(eq(trackFeedback.userId, userId), eq(trackFeedback.trackId, trackId)));
}
