import {
  type ExploreRegion,
  completeOnboardingInputSchema,
  exploreRegionSchema,
  onboardingArtistSearchResponseSchema,
  onboardingSuggestionsResponseSchema,
  userPreferencesResponseSchema,
} from "@musound/shared";
import { Router } from "express";
import { db } from "../db/index.js";
import { requireAuth } from "../middleware/auth.js";
import type { MusicProvider } from "../services/music.js";
import {
  completeOnboarding,
  getUserPreferences,
  normalizeTasteArtists,
  normalizeTasteGenres,
  skipOnboarding,
} from "../services/preferences.js";
import { getFallbackSuggestedArtists } from "../services/ytMusicMetadata.js";

const MAX_SUGGESTION_GENRE_PARAMS = 2;

async function resolveRegion(rawRegion: unknown, userId: string): Promise<ExploreRegion> {
  if (typeof rawRegion === "string" && rawRegion.trim()) {
    const parsed = exploreRegionSchema.safeParse(rawRegion.trim().toUpperCase());
    if (parsed.success) {
      return parsed.data;
    }
  }
  const prefs = await getUserPreferences(userId);
  return prefs.exploreRegion;
}

function parseGenreParams(raw: unknown): string[] {
  const parts: string[] = [];
  if (typeof raw === "string") {
    parts.push(...raw.split(","));
  } else if (Array.isArray(raw)) {
    for (const entry of raw) {
      if (typeof entry === "string") {
        parts.push(...entry.split(","));
      }
    }
  }
  return Array.from(new Set(parts.map((p) => p.trim()).filter(Boolean))).slice(
    0,
    MAX_SUGGESTION_GENRE_PARAMS
  );
}

export interface OnboardingRouterOptions {
  onUserActivity?: (userId: string) => void;
}

export function createOnboardingRouter(
  musicProvider: MusicProvider,
  options: OnboardingRouterOptions = {}
): Router {
  const router = Router();

  router.get("/suggestions", requireAuth, async (req, res) => {
    const region = await resolveRegion(req.query.region, req.user!.id);
    const genreParams = parseGenreParams(req.query.genres);

    const [overviewOutcome, artistsOutcome] = await Promise.allSettled([
      typeof musicProvider.getExploreOverview === "function"
        ? musicProvider.getExploreOverview(region)
        : Promise.resolve(null),
      typeof musicProvider.getSuggestedArtists === "function"
        ? musicProvider.getSuggestedArtists(region, genreParams)
        : Promise.resolve([]),
    ]);

    const genres =
      overviewOutcome.status === "fulfilled" && overviewOutcome.value
        ? overviewOutcome.value.moods
        : [];
    const dynamicArtists =
      artistsOutcome.status === "fulfilled" && Array.isArray(artistsOutcome.value)
        ? artistsOutcome.value
        : [];
    const artists =
      dynamicArtists.length > 0 ? dynamicArtists : getFallbackSuggestedArtists(region);

    res.status(200).json(
      onboardingSuggestionsResponseSchema.parse({
        region,
        genres,
        artists,
      })
    );
  });

  router.get("/artists/search", requireAuth, async (req, res) => {
    const rawQuery = typeof req.query.q === "string" ? req.query.q.trim() : "";
    if (!rawQuery) {
      res.status(200).json(
        onboardingArtistSearchResponseSchema.parse({
          query: "",
          artists: [],
        })
      );
      return;
    }

    const region = await resolveRegion(req.query.region, req.user!.id);
    let artists = [] as Awaited<ReturnType<NonNullable<MusicProvider["searchArtists"]>>>;
    if (typeof musicProvider.searchArtists === "function") {
      try {
        artists = await musicProvider.searchArtists(rawQuery, region);
      } catch {
        artists = [];
      }
    }

    res.status(200).json(
      onboardingArtistSearchResponseSchema.parse({
        query: rawQuery,
        artists,
      })
    );
  });

  router.post("/complete", requireAuth, async (req, res) => {
    if (!db) {
      res.status(503).json({
        error: "Cơ sở dữ liệu chưa được cấu hình",
        code: "DB_UNAVAILABLE",
      });
      return;
    }

    const parsed = completeOnboardingInputSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      const flattened = parsed.error.flatten();
      const firstErr =
        Object.values(flattened.fieldErrors).flat().find(Boolean) ??
        flattened.formErrors.find(Boolean) ??
        "Vui lòng chọn ít nhất 1 nghệ sĩ hoặc 1 thể loại";
      res.status(400).json({
        error: firstErr,
        code: "VALIDATION_ERROR",
        fieldErrors: flattened.fieldErrors,
      });
      return;
    }

    const normalizedArtists = normalizeTasteArtists(parsed.data.tasteArtists);
    const normalizedGenres = normalizeTasteGenres(parsed.data.tasteGenres);
    if (normalizedArtists.length === 0 && normalizedGenres.length === 0) {
      res.status(400).json({
        error: "Vui lòng chọn ít nhất 1 nghệ sĩ hoặc 1 thể loại",
        code: "VALIDATION_ERROR",
      });
      return;
    }

    const preferences = await completeOnboarding(req.user!.id, {
      exploreRegion: parsed.data.exploreRegion,
      tasteArtists: normalizedArtists,
      tasteGenres: normalizedGenres,
    });
    options.onUserActivity?.(req.user!.id);
    res.status(200).json(userPreferencesResponseSchema.parse({ preferences }));
  });

  router.post("/skip", requireAuth, async (req, res) => {
    if (!db) {
      res.status(503).json({
        error: "Cơ sở dữ liệu chưa được cấu hình",
        code: "DB_UNAVAILABLE",
      });
      return;
    }

    const preferences = await skipOnboarding(req.user!.id);
    options.onUserActivity?.(req.user!.id);
    res.status(200).json(userPreferencesResponseSchema.parse({ preferences }));
  });

  return router;
}
