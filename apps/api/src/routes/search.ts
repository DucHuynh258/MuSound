import {
  STREAM_UNAVAILABLE,
  type SearchCandidate,
  searchResponseSchema,
} from "@musound/shared";
import { Router } from "express";
import { LRUCache } from "lru-cache";
import { z } from "zod";
import { requireAuth } from "../middleware/auth.js";
import { type MusicProvider, StreamUnavailableError } from "../services/music.js";

const SEARCH_CACHE_TTL_MS = 20 * 60 * 1000;
const SEARCH_CACHE_MAX_ITEMS = 200;

const searchQuerySchema = z.object({
  q: z
    .string()
    .trim()
    .min(1, "Vui lòng nhập từ khóa tìm kiếm")
    .max(200, "Từ khóa tìm kiếm tối đa 200 ký tự"),
});

export function createSearchRouter(musicProvider: MusicProvider): Router {
  const router = Router();
  const searchCache = new LRUCache<string, SearchCandidate[]>({
    max: SEARCH_CACHE_MAX_ITEMS,
    ttl: SEARCH_CACHE_TTL_MS,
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

    const query = parsed.data.q;
    const cacheKey = query.toLowerCase();
    const cachedCandidates = searchCache.get(cacheKey);
    if (cachedCandidates) {
      const payload = searchResponseSchema.parse({
        query,
        cached: true,
        candidates: cachedCandidates,
      });
      res.status(200).json(payload);
      return;
    }

    try {
      const candidates = await musicProvider.search(query);
      searchCache.set(cacheKey, candidates);
      const payload = searchResponseSchema.parse({
        query,
        cached: false,
        candidates,
      });
      res.status(200).json(payload);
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
