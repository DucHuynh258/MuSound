import {
  type DiscoveryMode,
  type ExploreRegion,
  MAX_RECENT_SEARCHES,
  type UpdateUserPreferencesInput,
  type UserPreferences,
} from "@musound/shared";
import { eq } from "drizzle-orm";
import { db } from "../db/index.js";
import { type UserPreferencesRow, userPreferences } from "../db/schema.js";

export const DEFAULT_DISCOVERY_MODE: DiscoveryMode = "balanced";
export const DEFAULT_EXPLORE_REGION: ExploreRegion = "VN";

export function normalizeRecentSearches(items: readonly string[]): string[] {
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const raw of items) {
    if (typeof raw !== "string") {
      continue;
    }
    const trimmed = raw.trim();
    if (!trimmed) {
      continue;
    }
    const key = trimmed.toLowerCase();
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    normalized.push(trimmed);
    if (normalized.length >= MAX_RECENT_SEARCHES) {
      break;
    }
  }
  return normalized;
}

function toPublicPreferences(row: UserPreferencesRow | undefined): UserPreferences {
  if (!row) {
    return {
      discoveryMode: DEFAULT_DISCOVERY_MODE,
      exploreRegion: DEFAULT_EXPLORE_REGION,
      recentSearches: [],
      updatedAt: new Date(0).toISOString(),
    };
  }
  return {
    discoveryMode: row.discoveryMode,
    exploreRegion: row.exploreRegion,
    recentSearches: Array.isArray(row.recentSearches)
      ? normalizeRecentSearches(row.recentSearches)
      : [],
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function getUserPreferences(userId: string): Promise<UserPreferences> {
  if (!db) {
    return toPublicPreferences(undefined);
  }
  const [row] = await db
    .select()
    .from(userPreferences)
    .where(eq(userPreferences.userId, userId))
    .limit(1);
  return toPublicPreferences(row);
}

export async function updateUserPreferences(
  userId: string,
  patch: UpdateUserPreferencesInput
): Promise<UserPreferences> {
  if (!db) {
    throw new Error("DB_UNAVAILABLE");
  }

  const now = new Date();
  const normalizedRecent =
    patch.recentSearches !== undefined
      ? normalizeRecentSearches(patch.recentSearches)
      : undefined;

  const insertValues: typeof userPreferences.$inferInsert = {
    userId,
    discoveryMode: patch.discoveryMode ?? DEFAULT_DISCOVERY_MODE,
    exploreRegion: patch.exploreRegion ?? DEFAULT_EXPLORE_REGION,
    recentSearches: normalizedRecent ?? [],
    updatedAt: now,
  };

  const updateSet: Partial<typeof userPreferences.$inferInsert> = {
    updatedAt: now,
  };
  if (patch.discoveryMode !== undefined) {
    updateSet.discoveryMode = patch.discoveryMode;
  }
  if (patch.exploreRegion !== undefined) {
    updateSet.exploreRegion = patch.exploreRegion;
  }
  if (normalizedRecent !== undefined) {
    updateSet.recentSearches = normalizedRecent;
  }

  const [row] = await db
    .insert(userPreferences)
    .values(insertValues)
    .onConflictDoUpdate({
      target: userPreferences.userId,
      set: updateSet,
    })
    .returning();

  return toPublicPreferences(row);
}
