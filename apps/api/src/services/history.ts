import { and, eq, lt, sql } from "drizzle-orm";
import { db } from "../db/index.js";
import { playHistory } from "../db/schema.js";
import { env } from "../lib/env.js";

export const DEFAULT_PLAY_HISTORY_PRUNE_INTERVAL_MS = 24 * 60 * 60 * 1000;

export interface PrunePlayHistoryOptions {
  retentionDays?: number;
  maxPerUser?: number;
  now?: Date;
  userId?: string;
}

export interface PrunePlayHistoryResult {
  deletedByAge: number;
  deletedByUserCap: number;
  totalDeleted: number;
}

/**
 * Only record stream playback history on initial full/start-of-file GET requests,
 * avoiding duplicate rows from HEAD probes, fallback `?probe=1` checks, or HTTP Range seeks (> 0).
 */
export function shouldRecordStreamHistory(
  method: string,
  rangeHeader?: string,
  isProbe = false
): boolean {
  if (isProbe || method.toUpperCase() === "HEAD") {
    return false;
  }
  if (!rangeHeader) {
    return true;
  }
  return /^bytes=0-/i.test(rangeHeader.trim());
}

export async function recordPlayHistory(
  userId: string,
  trackId: string
): Promise<{ playedAt: Date } | null> {
  if (!db) {
    return null;
  }
  const [inserted] = await db
    .insert(playHistory)
    .values({ userId, trackId })
    .returning({ playedAt: playHistory.playedAt });
  return inserted ? { playedAt: inserted.playedAt } : null;
}

/**
 * Deletes play_history rows older than `retentionDays` and trims each user's rows
 * to the newest `maxPerUser` entries. Setting either value to `0` disables that rule.
 */
export async function prunePlayHistory(
  options: PrunePlayHistoryOptions = {}
): Promise<PrunePlayHistoryResult> {
  if (!db) {
    return { deletedByAge: 0, deletedByUserCap: 0, totalDeleted: 0 };
  }

  const retentionDays = Math.max(
    0,
    Math.floor(options.retentionDays ?? env.PLAY_HISTORY_RETENTION_DAYS)
  );
  const maxPerUser = Math.max(
    0,
    Math.floor(options.maxPerUser ?? env.PLAY_HISTORY_MAX_PER_USER)
  );

  let deletedByAge = 0;
  if (retentionDays > 0) {
    const nowMs = (options.now ?? new Date()).getTime();
    const cutoff = new Date(nowMs - retentionDays * 24 * 60 * 60 * 1000);
    const whereClause = options.userId
      ? and(eq(playHistory.userId, options.userId), lt(playHistory.playedAt, cutoff))
      : lt(playHistory.playedAt, cutoff);

    const deleted = await db
      .delete(playHistory)
      .where(whereClause)
      .returning({ id: playHistory.id });
    deletedByAge = deleted.length;
  }

  let deletedByUserCap = 0;
  if (maxPerUser > 0) {
    const userFilter = options.userId
      ? sql`WHERE user_id = ${options.userId}::uuid`
      : sql``;
    const deleted = await db.execute<{ id: string }>(sql`
      DELETE FROM play_history
      WHERE id IN (
        SELECT id FROM (
          SELECT id, ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY played_at DESC, id DESC) AS rn
          FROM play_history
          ${userFilter}
        ) ranked
        WHERE rn > ${maxPerUser}
      )
      RETURNING id
    `);
    deletedByUserCap = deleted.rows.length;
  }

  return {
    deletedByAge,
    deletedByUserCap,
    totalDeleted: deletedByAge + deletedByUserCap,
  };
}
