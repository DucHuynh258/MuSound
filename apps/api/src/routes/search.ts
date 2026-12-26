import {
  STREAM_UNAVAILABLE,
  type SearchResponse,
  searchFilterTypeSchema,
  searchResponseSchema,
  searchSourceSchema,
  searchSuggestionsResponseSchema,
} from "@musound/shared";
import { Router } from "express";
import { LRUCache } from "lru-cache";
import { z } from "zod";
import { requireAuth } from "../middleware/auth.js";
import { type MusicProvider, StreamUnavailableError } from "../services/music.js";

const SEARCH_CACHE_TTL_MS = 20 * 60 * 1000;
const SEARCH_CACHE_MAX_ITEMS = 250;
const SUGGESTIONS_CACHE_TTL_MS = 15 * 60 * 1000;
const SUGGESTIONS_CACHE_MAX_ITEMS = 300;
const MAX_SUGGESTIONS = 8;

const searchQuerySchema = z.object({
  q: z
    .string()
    .trim()
    .min(1, "Vui lòng nhập từ khóa tìm kiếm")
    .max(200, "Từ khóa tìm kiếm tối đa 200 ký tự"),
});

export function createSearchRouter(musicProvider: MusicProvider): Router {
  const router = Router();
  const searchCache = new LRUCache<string, SearchResponse>({
    max: SEARCH_CACHE_MAX_ITEMS,
    ttl: SEARCH_CACHE_TTL_MS,
  });
  const suggestionsCache = new LRUCache<string, string[]>({
    max: SUGGESTIONS_CACHE_MAX_ITEMS,
    ttl: SUGGESTIONS_CACHE_TTL_MS,
  });

  router.get("/suggestions", requireAuth, async (req, res) => {
    const parsed = searchQuerySchema.safeParse({
      q: typeof req.query.q === "string" ? req.query.q : "",
    });
    if (!parsed.success) {
      const firstErr = parsed.error.issues[0]?.message ?? "Từ khóa tìm kiếm không hợp lệ";
      res.status(400).json({
        error: firstErr,
        code: "VALIDATION_ERROR",
      });
      return;
    }

    const rawSource = typeof req.query.source === "string" ? req.query.source.trim() : "";
    const parsedSource = rawSource ? searchSourceSchema.safeParse(rawSource) : null;
    const source = parsedSource && parsedSource.success ? parsedSource.data : "ytmusic";

    const query = parsed.data.q;
    const cacheKey = `${source}:${query.toLowerCase()}`;
    const cached = suggestionsCache.get(cacheKey);
    if (cached) {
      res.status(200).json(
        searchSuggestionsResponseSchema.parse({
          query,
          source,
          suggestions: cached,
        })
      );
      return;
    }

    let suggestions: string[] = [];
    if (typeof musicProvider.getSearchSuggestions === "function") {
      try {
        const raw = await musicProvider.getSearchSuggestions(query, source);
        const seen = new Set<string>();
        for (const item of raw) {
          const clean = item.trim();
          const key = clean.toLowerCase();
          if (!clean || seen.has(key)) {
            continue;
          }
          seen.add(key);
          suggestions.push(clean);
          if (suggestions.length >= MAX_SUGGESTIONS) {
            break;
          }
        }
      } catch {
        suggestions = [];
      }
    }

    suggestionsCache.set(cacheKey, suggestions);
    res.status(200).json(
      searchSuggestionsResponseSchema.parse({
        query,
        source,
        suggestions,
      })
    );
  });

  router.get("/", requireAuth, async (req, res) => {
    const parsed = searchQuerySchema.safeParse({
      q: typeof req.query.q === "string" ? req.query.q : "",
    });
    if (!parsed.success) {
      const firstErr = parsed.error.issues[0]?.message ?? "Từ khóa tìm kiếm không hợp lệ";
      res.status(400).json({
        error: firstErr,
        code: "VALIDATION_ERROR",
      });
      return;
    }

    const rawSource = typeof req.query.source === "string" ? req.query.source.trim() : "";
    const parsedSource = rawSource ? searchSourceSchema.safeParse(rawSource) : null;
    const source = parsedSource && parsedSource.success ? parsedSource.data : "ytmusic";

    const rawType = typeof req.query.type === "string" ? req.query.type.trim() : "";
    const parsedType = rawType ? searchFilterTypeSchema.safeParse(rawType) : null;
    const type =
      source === "youtube"
        ? "video"
        : parsedType && parsedType.success
          ? parsedType.data
          : "song";

    const query = parsed.data.q;
    const cacheKey = `${source}:${type}:${query.toLowerCase()}`;
    const cachedResult = searchCache.get(cacheKey);
    if (cachedResult) {
      res.status(200).json(
        searchResponseSchema.parse({
          ...cachedResult,
          query,
          source,
          type,
          cached: true,
        })
      );
      return;
    }

    try {
      let result: SearchResponse;
      if (typeof musicProvider.searchCatalog === "function") {
        const catalog = await musicProvider.searchCatalog(query, { source, type });
        result = {
          query,
          source,
          type,
          cached: false,
          candidates: catalog.candidates,
          collections: catalog.collections,
        };
      } else {
        const candidates = await musicProvider.search(query);
        result = {
          query,
          source,
          type,
          cached: false,
          candidates,
          collections: [],
        };
      }
      searchCache.set(cacheKey, result);
      res.status(200).json(searchResponseSchema.parse(result));
    } catch (error) {
      if (error instanceof StreamUnavailableError) {
        res.status(503).json({
          code: STREAM_UNAVAILABLE,
          message: error.message,
          error: error.message,
        });
        return;
      }
      throw error;
    }
  });

  return router;
}
