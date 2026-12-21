import type { TrackFeedbackEvent } from "@musound/shared";
import { and, eq, gt, notInArray, sql } from "drizzle-orm";
import { db } from "../db/index.js";
import { likes, trackFeedback } from "../db/schema.js";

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

export async function clearTrackFeedback(userId: string, trackId: string): Promise<void> {
  if (!db) {
    return;
  }
  await db
    .delete(trackFeedback)
    .where(and(eq(trackFeedback.userId, userId), eq(trackFeedback.trackId, trackId)));
}
