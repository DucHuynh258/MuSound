export const RECOMMENDATION_IMPRESSIONS_STORAGE_KEY = "musound:rec-impressions-v1";
export const IGNORED_IMPRESSION_THRESHOLD = 3;

interface ImpressionEntry {
  count: number;
  lastDate: string;
}

type ImpressionsMap = Record<string, ImpressionEntry>;

function todayDateKey(now = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function readImpressions(): ImpressionsMap {
  if (typeof window === "undefined") {
    return {};
  }
  try {
    const raw = window.localStorage.getItem(RECOMMENDATION_IMPRESSIONS_STORAGE_KEY);
    if (!raw) {
      return {};
    }
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    return parsed as ImpressionsMap;
  } catch {
    return {};
  }
}

function writeImpressions(map: ImpressionsMap): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.localStorage.setItem(RECOMMENDATION_IMPRESSIONS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage errors
  }
}

/**
 * Records at most 1 impression per track per calendar day.
 * Returns track IDs that just reached IGNORED_IMPRESSION_THRESHOLD (and resets their counter).
 */
export function recordRecommendationImpressions(
  trackIds: readonly string[],
  now = new Date()
): string[] {
  if (trackIds.length === 0) {
    return [];
  }
  const today = todayDateKey(now);
  const map = readImpressions();
  const ignoredIds: string[] = [];
  let changed = false;

  for (const trackId of new Set(trackIds)) {
    const entry = map[trackId];
    if (entry?.lastDate === today) {
      continue;
    }
    const nextCount = (entry?.count ?? 0) + 1;
    changed = true;
    if (nextCount >= IGNORED_IMPRESSION_THRESHOLD) {
      delete map[trackId];
      ignoredIds.push(trackId);
    } else {
      map[trackId] = { count: nextCount, lastDate: today };
    }
  }

  if (changed) {
    writeImpressions(map);
  }
  return ignoredIds;
}

export function clearRecommendationImpression(trackId: string): void {
  const map = readImpressions();
  if (!(trackId in map)) {
    return;
  }
  delete map[trackId];
  writeImpressions(map);
}
