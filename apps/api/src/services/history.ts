import { db } from "../db/index.js";
import { playHistory } from "../db/schema.js";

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
