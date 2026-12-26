import {
  type RecommendationStage,
  type TrackFeedbackEvent,
  WARMUP_ACTIVITY_THRESHOLD,
} from "@musound/shared";
import { and, desc, eq, gt, notInArray, sql } from "drizzle-orm";
import { db } from "../db/index.js";
import { likes, playHistory, trackFeedback, tracks } from "../db/schema.js";

export const SUPPRESSION_THRESHOLD = -3;
export const SUPPRESSION_DAYS = 90;
export const MIN_FEEDBACK_SCORE = -6;
export const MAX_FEEDBACK_SCORE = 3;
export const DISCOVERY_COOLDOWN_DAYS = 14;
export const FAMILIAR_PENALTY_DAYS = 3;
export const RECENT_SESSION_ARTIST_LIMIT = 20;
export const PLAY_HISTORY_SIGNAL_LIMIT = 300;

const COOLDOWN_MS = DISCOVERY_COOLDOWN_DAYS * 24 * 60 * 60 * 1000;
const FAMILIAR_PENALTY_MS = FAMILIAR_PENALTY_DAYS * 24 * 60 * 60 * 1000;

const STRIP_SUFFIX_PATTERN =
  /\b(official\s+music\s+video|official\s+video|official\s+mv|official\s+audio|official\s+lyric\s+video|lyric\s+video|lyrics?|audio|mv|live\s+performance|live|visualizer|hd|4k|hq)\b/g;

const FEAT_SUFFIX_PATTERN = /\b(ft\.?|feat\.?|featuring)\b.*$/g;

export function normalizeText(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase();
}

export function songKey(title: string, artist: string): string {
  const artistNorm = normalizeText(artist)
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .replace(FEAT_SUFFIX_PATTERN, " ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  let titleNorm = normalizeText(title)
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .replace(FEAT_SUFFIX_PATTERN, " ");

  if (artistNorm) {
    const artistTokenPattern = artistNorm
      .split(" ")
      .map((tok) => tok.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join("[^a-z0-9]+");
    titleNorm = titleNorm.replace(new RegExp(`^\\s*${artistTokenPattern}\\s*[-–—:|]\\s*`), "");
  }

  titleNorm = titleNorm
    .replace(/[-–—|•·/]+/g, " ")
    .replace(STRIP_SUFFIX_PATTERN, " ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  return `${artistNorm}|${titleNorm}`;
}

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

export function classifyRecommendationStage(activityScore: number): RecommendationStage {
  if (activityScore <= 0) {
    return "cold";
  }
  if (activityScore < WARMUP_ACTIVITY_THRESHOLD) {
    return "warming";
  }
  return "warm";
}

export interface UserTasteSignals {
  suppressedTrackIds: Set<string>;
  trackScoreByTrackId: Map<string, number>;
  artistFeedbackScore: Map<string, number>;
  likedArtistCounts: Map<string, number>;
  recentArtistCounts: Map<string, number>;
  heardTrackIds: Set<string>;
  heardSongKeys: Set<string>;
  recentCooldownTrackIds: Set<string>;
  recentCooldownSongKeys: Set<string>;
  recent3DayTrackIds: Set<string>;
  recentSessionArtistKeys: Set<string>;
  positivePlayedTrackIds: Set<string>;
  likedTrackCount: number;
  activityScore: number;
  stage: RecommendationStage;
}

export async function getUserTasteSignals(userId: string): Promise<UserTasteSignals> {
  const suppressedTrackIds = new Set<string>();
  const trackScoreByTrackId = new Map<string, number>();
  const artistFeedbackScore = new Map<string, number>();
  const likedArtistCounts = new Map<string, number>();
  const recentArtistCounts = new Map<string, number>();
  const heardTrackIds = new Set<string>();
  const heardSongKeys = new Set<string>();
  const recentCooldownTrackIds = new Set<string>();
  const recentCooldownSongKeys = new Set<string>();
  const recent3DayTrackIds = new Set<string>();
  const recentSessionArtistKeys = new Set<string>();
  const positivePlayedTrackIds = new Set<string>();

  if (!db) {
    return {
      suppressedTrackIds,
      trackScoreByTrackId,
      artistFeedbackScore,
      likedArtistCounts,
      recentArtistCounts,
      heardTrackIds,
      heardSongKeys,
      recentCooldownTrackIds,
      recentCooldownSongKeys,
      recent3DayTrackIds,
      recentSessionArtistKeys,
      positivePlayedTrackIds,
      likedTrackCount: 0,
      activityScore: 0,
      stage: "cold",
    };
  }

  const [likedRows, feedbackRows, historyRows] = await Promise.all([
    db
      .select({
        trackId: likes.trackId,
        title: tracks.title,
        artist: tracks.artist,
      })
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
      .select({
        trackId: playHistory.trackId,
        title: tracks.title,
        artist: tracks.artist,
        playedAt: playHistory.playedAt,
      })
      .from(playHistory)
      .innerJoin(tracks, eq(playHistory.trackId, tracks.id))
      .where(eq(playHistory.userId, userId))
      .orderBy(desc(playHistory.playedAt))
      .limit(PLAY_HISTORY_SIGNAL_LIMIT),
  ]);

  const likedTrackIds = new Set<string>();
  for (const row of likedRows) {
    likedTrackIds.add(row.trackId);
    heardTrackIds.add(row.trackId);
    const sKey = songKey(row.title, row.artist);
    if (sKey !== "|") {
      heardSongKeys.add(sKey);
    }
    const key = normalizeArtistKey(row.artist);
    if (key) {
      likedArtistCounts.set(key, (likedArtistCounts.get(key) ?? 0) + 1);
    }
  }

  const nowMs = Date.now();
  const cooldownCutoffMs = nowMs - COOLDOWN_MS;
  const penaltyCutoffMs = nowMs - FAMILIAR_PENALTY_MS;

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

  for (let i = 0; i < historyRows.length; i += 1) {
    const row = historyRows[i]!;
    heardTrackIds.add(row.trackId);
    const trackScore = trackScoreByTrackId.get(row.trackId) ?? 0;
    if (trackScore >= -0.5 && !suppressedTrackIds.has(row.trackId)) {
      positivePlayedTrackIds.add(row.trackId);
    }
    const sKey = songKey(row.title, row.artist);
    if (sKey !== "|") {
      heardSongKeys.add(sKey);
    }
    const playedMs = row.playedAt.getTime();
    if (playedMs >= cooldownCutoffMs) {
      recentCooldownTrackIds.add(row.trackId);
      if (sKey !== "|") {
        recentCooldownSongKeys.add(sKey);
      }
    }
    if (playedMs >= penaltyCutoffMs) {
      recent3DayTrackIds.add(row.trackId);
    }
    const key = normalizeArtistKey(row.artist);
    if (key) {
      if (i < 50) {
        recentArtistCounts.set(key, (recentArtistCounts.get(key) ?? 0) + 1);
      }
      if (i < RECENT_SESSION_ARTIST_LIMIT) {
        recentSessionArtistKeys.add(key);
      }
    }
  }

  const likedTrackCount = likedTrackIds.size;
  const activityScore = positivePlayedTrackIds.size + 2 * likedTrackCount;
  const stage = classifyRecommendationStage(activityScore);

  return {
    suppressedTrackIds,
    trackScoreByTrackId,
    artistFeedbackScore,
    likedArtistCounts,
    recentArtistCounts,
    heardTrackIds,
    heardSongKeys,
    recentCooldownTrackIds,
    recentCooldownSongKeys,
    recent3DayTrackIds,
    recentSessionArtistKeys,
    positivePlayedTrackIds,
    likedTrackCount,
    activityScore,
    stage,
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
