import { Router } from "express";
import {
  type ArtworkService,
  clampArtworkSize,
  isAllowedArtworkUrl,
} from "../services/artwork.js";

export function createArtworkRouter(artworkService: ArtworkService) {
  const router = Router();

  router.get("/", async (req, res) => {
    const rawUrl = typeof req.query.url === "string" ? req.query.url : "";
    if (!isAllowedArtworkUrl(rawUrl)) {
      res.status(400).json({ error: "Đường dẫn ảnh bìa không hợp lệ", code: "INVALID_ARTWORK_URL" });
      return;
    }

    const rawSize = typeof req.query.size === "string" ? Number(req.query.size) : undefined;
    const size = clampArtworkSize(rawSize);

    const result = await artworkService.getSquareArtwork(rawUrl, size);
    if (!result) {
      res.status(404).json({ error: "Không tìm thấy ảnh bìa", code: "ARTWORK_NOT_FOUND" });
      return;
    }

    res.setHeader("Content-Type", result.contentType);
    res.setHeader("Cache-Control", "public, max-age=604800, immutable");
    res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.status(200).send(result.buffer);
  });

  return router;
}
