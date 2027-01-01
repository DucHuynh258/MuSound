import {
  type CompleteOnboardingInput,
  type DiscoveryMode,
  type ExploreRegion,
  MAX_RECENT_SEARCHES,
  MAX_TASTE_ARTISTS,
  MAX_TASTE_GENRES,
  type OnboardingStatus,
  type TasteArtist,
  type TasteGenre,
  type UpdateUserPreferencesInput,
  type UserPreferences,
} from "@musound/shared";
import { eq } from "drizzle-orm";
import { LRUCache } from "lru-cache";
import { db } from "../db/index.js";
import { type UserPreferencesRow, userPreferences } from "../db/schema.js";
import { normalizeText } from "./feedback.js";

export const DEFAULT_DISCOVERY_MODE: DiscoveryMode = "balanced";
export const DEFAULT_EXPLORE_REGION: ExploreRegion = "VN";
export const DEFAULT_ONBOARDING_STATUS: OnboardingStatus = "pending";

const PREFERENCES_CACHE_MAX_ITEMS = 500;
const PREFERENCES_CACHE_TTL_MS = 5 * 60 * 1000;
const preferencesCache = new LRUCache<string, UserPreferences>({
  max: PREFERENCES_CACHE_MAX_ITEMS,
  ttl: PREFERENCES_CACHE_TTL_MS,
});

export function clearUserPreferencesCache(userId?: string): void {
  if (userId) {
    preferencesCache.delete(userId);
    return;
  }
  preferencesCache.clear();
}

function normalizeArtistNameKey(raw: string): string {
  return normalizeText(raw)
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeRecentSearches(items: readonly string[]): string[] {
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const raw of items) {
    if (typeof raw !== "string") {
      continue;
    }
    const trimmed = raw.trim();
    if (!trimmed || trimmed.includes("\uFFFD")) {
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

export function normalizeTasteArtists(items: readonly TasteArtist[]): TasteArtist[] {
  const seenIds = new Set<string>();
  const seenNames = new Set<string>();
  const normalized: TasteArtist[] = [];
  for (const raw of items) {
    if (!raw || typeof raw !== "object") {
      continue;
    }
    const id = typeof raw.id === "string" ? raw.id.trim() : "";
    const name = typeof raw.name === "string" ? raw.name.trim() : "";
    if (!id || !name) {
      continue;
    }
    const idKey = id.toLowerCase();
    const nameKey = normalizeArtistNameKey(name);
    if (seenIds.has(idKey) || (nameKey && seenNames.has(nameKey))) {
      continue;
    }
    seenIds.add(idKey);
    if (nameKey) {
      seenNames.add(nameKey);
    }
    const thumbnailUrl =
      typeof raw.thumbnailUrl === "string" && raw.thumbnailUrl.trim()
        ? raw.thumbnailUrl.trim()
        : raw.thumbnailUrl === null
          ? null
          : undefined;
    normalized.push(
      thumbnailUrl === undefined ? { id, name } : { id, name, thumbnailUrl }
    );
    if (normalized.length >= MAX_TASTE_ARTISTS) {
      break;
    }
  }
  return normalized;
}

export function normalizeTasteGenres(items: readonly TasteGenre[]): TasteGenre[] {
  const seenIds = new Set<string>();
  const seenParams = new Set<string>();
  const normalized: TasteGenre[] = [];
  for (const raw of items) {
    if (!raw || typeof raw !== "object") {
      continue;
    }
    const id = typeof raw.id === "string" ? raw.id.trim() : "";
    const title = typeof raw.title === "string" ? raw.title.trim() : "";
    const params = typeof raw.params === "string" ? raw.params.trim() : "";
    if (!id || !title || !params) {
      continue;
    }
    const idKey = id.toLowerCase();
    if (seenIds.has(idKey) || seenParams.has(params)) {
      continue;
    }
    seenIds.add(idKey);
    seenParams.add(params);
    normalized.push({ id, title, params });
    if (normalized.length >= MAX_TASTE_GENRES) {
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
      onboardingStatus: DEFAULT_ONBOARDING_STATUS,
      onboardingCompletedAt: null,
      tasteArtists: [],
      tasteGenres: [],
      updatedAt: new Date(0).toISOString(),
    };
  }
  return {
    discoveryMode: row.discoveryMode,
    exploreRegion: row.exploreRegion,
    recentSearches: Array.isArray(row.recentSearches)
      ? normalizeRecentSearches(row.recentSearches)
      : [],
    onboardingStatus: row.onboardingStatus ?? DEFAULT_ONBOARDING_STATUS,
    onboardingCompletedAt: row.onboardingCompletedAt
      ? row.onboardingCompletedAt.toISOString()
      : null,
    tasteArtists: Array.isArray(row.tasteArtists)
      ? normalizeTasteArtists(row.tasteArtists)
      : [],
    tasteGenres: Array.isArray(row.tasteGenres)
      ? normalizeTasteGenres(row.tasteGenres)
      : [],
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function getUserPreferences(userId: string): Promise<UserPreferences> {
  if (!db) {
    return toPublicPreferences(undefined);
  }
  const cached = preferencesCache.get(userId);
  if (cached) {
    return cached;
  }
  const [row] = await db
    .select()
    .from(userPreferences)
    .where(eq(userPreferences.userId, userId))
    .limit(1);
  const result = toPublicPreferences(row);
  preferencesCache.set(userId, result);
  return result;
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
  const normalizedArtists =
    patch.tasteArtists !== undefined ? normalizeTasteArtists(patch.tasteArtists) : undefined;
  const normalizedGenres =
    patch.tasteGenres !== undefined ? normalizeTasteGenres(patch.tasteGenres) : undefined;

  const insertValues: typeof userPreferences.$inferInsert = {
    userId,
    discoveryMode: patch.discoveryMode ?? DEFAULT_DISCOVERY_MODE,
    exploreRegion: patch.exploreRegion ?? DEFAULT_EXPLORE_REGION,
    recentSearches: normalizedRecent ?? [],
    onboardingStatus: patch.onboardingStatus ?? DEFAULT_ONBOARDING_STATUS,
    onboardingCompletedAt: patch.onboardingStatus === "completed" ? now : null,
    tasteArtists: normalizedArtists ?? [],
    tasteGenres: normalizedGenres ?? [],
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
  if (patch.onboardingStatus !== undefined) {
    updateSet.onboardingStatus = patch.onboardingStatus;
    if (patch.onboardingStatus === "completed") {
      updateSet.onboardingCompletedAt = now;
    }
  }
  if (normalizedArtists !== undefined) {
    updateSet.tasteArtists = normalizedArtists;
  }
  if (normalizedGenres !== undefined) {
    updateSet.tasteGenres = normalizedGenres;
  }

  const [row] = await db
    .insert(userPreferences)
    .values(insertValues)
    .onConflictDoUpdate({
      target: userPreferences.userId,
      set: updateSet,
    })
    .returning();

  const result = toPublicPreferences(row);
  preferencesCache.set(userId, result);
  return result;
}

export async function completeOnboarding(
  userId: string,
  input: CompleteOnboardingInput
): Promise<UserPreferences> {
  return updateUserPreferences(userId, {
    ...(input.exploreRegion !== undefined ? { exploreRegion: input.exploreRegion } : {}),
    onboardingStatus: "completed",
    tasteArtists: input.tasteArtists,
    tasteGenres: input.tasteGenres,
  });
}

export async function skipOnboarding(userId: string): Promise<UserPreferences> {
  return updateUserPreferences(userId, {
    onboardingStatus: "skipped",
  });
}
