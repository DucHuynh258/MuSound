import sharp from "sharp";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "./app.js";
import {
  buildSquareCropFilter,
  createArtworkService,
  isAllowedArtworkUrl,
  parseImageDimensions,
} from "./services/artwork.js";

function makeMinimalJpeg(width: number, height: number): Buffer {
  // SOI (FF D8) + SOF0 (FF C0) with length 11 + precision 8 + height + width + EOI (FF D9)
  const buf = Buffer.alloc(17);
  buf[0] = 0xff;
  buf[1] = 0xd8;
  buf[2] = 0xff;
  buf[3] = 0xc0;
  buf.writeUInt16BE(11, 4);
  buf[6] = 8;
  buf.writeUInt16BE(height, 7);
  buf.writeUInt16BE(width, 9);
  buf[11] = 1;
  buf[15] = 0xff;
  buf[16] = 0xd9;
  return buf;
}

function makeMinimalPng(width: number, height: number): Buffer {
  const buf = Buffer.alloc(24);
  buf.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  buf.write("IHDR", 12, "ascii");
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  return buf;
}

describe("artwork service helpers", () => {
  it("allows only YouTube and Google thumbnail hosts", () => {
    expect(isAllowedArtworkUrl("https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg")).not.toBeNull();
    expect(
      isAllowedArtworkUrl("https://lh3.googleusercontent.com/abc=w120-h120-l90-rj")
    ).not.toBeNull();
    expect(isAllowedArtworkUrl("http://img.youtube.com/vi/dQw4w9WgXcQ/0.jpg")?.protocol).toBe(
      "https:"
    );

    expect(isAllowedArtworkUrl("https://example.com/cover.jpg")).toBeNull();
    expect(isAllowedArtworkUrl("http://127.0.0.1:4000/secret")).toBeNull();
    expect(isAllowedArtworkUrl("http://169.254.169.254/latest/meta-data")).toBeNull();
    expect(isAllowedArtworkUrl("file:///etc/passwd")).toBeNull();
    expect(isAllowedArtworkUrl("")).toBeNull();
  });

  it("parses JPEG and PNG image dimensions from buffer headers", () => {
    expect(parseImageDimensions(makeMinimalJpeg(1280, 720))).toEqual({ width: 1280, height: 720 });
    expect(parseImageDimensions(makeMinimalJpeg(120, 90))).toEqual({ width: 120, height: 90 });
    expect(parseImageDimensions(makeMinimalPng(800, 800))).toEqual({ width: 800, height: 800 });
    expect(parseImageDimensions(Buffer.from("not-an-image"))).toBeNull();
  });

  it("builds letterbox-free crop filter for 4:3 YouTube thumbnails and center-square for 16:9", () => {
    expect(
      buildSquareCropFilter({
        size: 800,
        letterboxed: false,
        dimensions: { width: 1280, height: 720 },
      })
    ).toBe("crop=min(iw\\,ih):min(iw\\,ih),scale=800:800:flags=lanczos");

    expect(
      buildSquareCropFilter({
        size: 800,
        letterboxed: true,
        dimensions: { width: 640, height: 480 },
      })
    ).toBe("crop=min(iw\\,iw*9/16):min(iw\\,iw*9/16),scale=800:800:flags=lanczos");
  });
});

describe("GET /api/artwork", () => {
  it("rejects disallowed or missing URLs with 400", async () => {
    const app = createApp();
    const res1 = await request(app).get("/api/artwork");
    expect(res1.status).toBe(400);

    const res2 = await request(app)
      .get("/api/artwork")
      .query({ url: "https://evil.example.com/img.jpg" });
    expect(res2.status).toBe(400);
  });

  it("skips 120x90 YouTube placeholders, crops high-res candidate to square, and caches result", async () => {
    const placeholder = makeMinimalJpeg(120, 90);
    const sdThumb = makeMinimalJpeg(640, 480);
    const croppedSquare = makeMinimalJpeg(800, 800);

    const requestedUrls: string[] = [];
    const fetchFn = vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input.toString();
      requestedUrls.push(url);
      if (url.endsWith("/maxresdefault.jpg")) {
        return new Response(new Uint8Array(placeholder), {
          status: 200,
          headers: { "content-type": "image/jpeg" },
        });
      }
      if (url.endsWith("/hq720.jpg")) {
        return new Response("Not Found", { status: 404 });
      }
      if (url.endsWith("/sddefault.jpg")) {
        return new Response(new Uint8Array(sdThumb), {
          status: 200,
          headers: { "content-type": "image/jpeg" },
        });
      }
      return new Response("Not Found", { status: 404 });
    });

    const cropFn = vi.fn(async () => croppedSquare);
    const artworkService = createArtworkService({ fetchFn, cropFn });
    const app = createApp({ artworkService });

    const res1 = await request(app)
      .get("/api/artwork")
      .query({ url: "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg", size: "800" });

    expect(res1.status).toBe(200);
    expect(res1.headers["content-type"]).toContain("image/jpeg");
    expect(res1.headers["cache-control"]).toContain("max-age=604800");
    expect(res1.headers["cache-control"]).toContain("immutable");
    expect(res1.headers["cross-origin-resource-policy"]).toBe("cross-origin");
    expect(Buffer.compare(res1.body, croppedSquare)).toBe(0);

    expect(requestedUrls).toEqual([
      "https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg",
      "https://i.ytimg.com/vi/dQw4w9WgXcQ/hq720.jpg",
      "https://i.ytimg.com/vi/dQw4w9WgXcQ/sddefault.jpg",
    ]);
    expect(cropFn).toHaveBeenCalledTimes(1);
    expect(cropFn).toHaveBeenCalledWith(sdThumb, {
      size: 800,
      letterboxed: true,
      dimensions: { width: 640, height: 480 },
    });

    // Second request hits cache without re-fetching or re-cropping
    const res2 = await request(app)
      .get("/api/artwork")
      .query({ url: "https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg", size: "800" });
    expect(res2.status).toBe(200);
    expect(fetchFn).toHaveBeenCalledTimes(3);
    expect(cropFn).toHaveBeenCalledTimes(1);
  });

  it("gracefully falls back to original high-res bytes if ffmpeg cropping fails", async () => {
    const maxres = makeMinimalJpeg(1280, 720);
    const fetchFn = vi.fn(async () => {
      return new Response(new Uint8Array(maxres), {
        status: 200,
        headers: { "content-type": "image/jpeg" },
      });
    });
    const cropFn = vi.fn(async () => {
      throw new Error("ffmpeg not installed");
    });

    const artworkService = createArtworkService({ fetchFn, cropFn });
    const app = createApp({ artworkService });

    const res = await request(app)
      .get("/api/artwork")
      .query({ url: "https://i.ytimg.com/vi/abc123XYZ00/hqdefault.jpg" });

    expect(res.status).toBe(200);
    expect(Buffer.compare(res.body, maxres)).toBe(0);
  });

  it("caps concurrent crop operations and falls back to raw image bytes when queue is full", async () => {
    const maxres = makeMinimalJpeg(1280, 720);
    const cropped = makeMinimalJpeg(800, 800);
    let currentRunning = 0;
    let peakRunning = 0;
    const releases: Array<() => void> = [];

    const fetchFn = vi.fn(async () => {
      return new Response(new Uint8Array(maxres), {
        status: 200,
        headers: { "content-type": "image/jpeg" },
      });
    });

    const cropFn = vi.fn(async () => {
      currentRunning += 1;
      peakRunning = Math.max(peakRunning, currentRunning);
      await new Promise<void>((resolve) => {
        releases.push(resolve);
      });
      currentRunning -= 1;
      return cropped;
    });

    const artworkService = createArtworkService({
      fetchFn,
      cropFn,
      maxCropConcurrency: 1,
      maxCropQueue: 1,
    });

    const p1 = artworkService.getSquareArtwork(
      "https://i.ytimg.com/vi/vid11111111/hqdefault.jpg",
      800
    );
    const p2 = artworkService.getSquareArtwork(
      "https://i.ytimg.com/vi/vid22222222/hqdefault.jpg",
      800
    );
    const p3 = artworkService.getSquareArtwork(
      "https://i.ytimg.com/vi/vid33333333/hqdefault.jpg",
      800
    );

    // Wait briefly so p1 enters cropFn, p2 queues, and p3 overflows queue and falls back
    await new Promise((resolve) => setTimeout(resolve, 25));
    const r3 = await p3;
    expect(r3).not.toBeNull();
    expect(Buffer.compare(r3!.buffer, maxres)).toBe(0);
    expect(peakRunning).toBe(1);

    // Release queued crop jobs one by one
    releases.shift()?.();
    const r1 = await p1;
    await new Promise((resolve) => setTimeout(resolve, 25));
    releases.shift()?.();
    const r2 = await p2;

    expect(r1 && Buffer.compare(r1.buffer, cropped)).toBe(0);
    expect(r2 && Buffer.compare(r2.buffer, cropped)).toBe(0);
    expect(peakRunning).toBe(1);
    expect(cropFn).toHaveBeenCalledTimes(2);
  });

  it("crops 4:3 letterboxed YouTube thumbnails to square JPEG via sharp by default", async () => {
    const source4x3 = await sharp({
      create: {
        width: 640,
        height: 480,
        channels: 3,
        background: { r: 220, g: 40, b: 80 },
      },
    })
      .jpeg()
      .toBuffer();

    const fetchFn = vi.fn(async () => {
      return new Response(new Uint8Array(source4x3), {
        status: 200,
        headers: { "content-type": "image/jpeg" },
      });
    });

    const artworkService = createArtworkService({ fetchFn });
    const result = await artworkService.getSquareArtwork(
      "https://i.ytimg.com/vi/sharpTest11/sddefault.jpg",
      512
    );

    expect(result).not.toBeNull();
    expect(result!.contentType).toBe("image/jpeg");
    const meta = await sharp(result!.buffer).metadata();
    expect(meta.format).toBe("jpeg");
    expect(meta.width).toBe(512);
    expect(meta.height).toBe(512);
  });
});
