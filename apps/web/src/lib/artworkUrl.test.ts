import { describe, expect, it } from "vitest";
import {
  getArtworkCandidates,
  getMediaSessionArtwork,
  isYouTubePlaceholderDimensions,
} from "./artworkUrl";

describe("getArtworkCandidates", () => {
  it("returns empty array for empty, null, or undefined URLs", () => {
    expect(getArtworkCandidates(null)).toEqual([]);
    expect(getArtworkCandidates(undefined)).toEqual([]);
    expect(getArtworkCandidates("")).toEqual([]);
    expect(getArtworkCandidates("   ")).toEqual([]);
  });

  it("upgrades Google/YouTube Music w/h thumbnails and keeps original as fallback", () => {
    const lowRes = "https://lh3.googleusercontent.com/abc123=w120-h120-l90-rj";
    expect(getArtworkCandidates(lowRes, { quality: "high" })).toEqual([
      "https://lh3.googleusercontent.com/abc123=w800-h800-l90-rj",
      lowRes,
    ]);
    expect(getArtworkCandidates(lowRes, { quality: "standard" })).toEqual([
      "https://lh3.googleusercontent.com/abc123=w400-h400-l90-rj",
      lowRes,
    ]);
  });

  it("upgrades Google s-sized thumbnails only when smaller than target", () => {
    const small = "https://yt3.ggpht.com/avatar=s120-c-k-c0x00ffffff-no-rj";
    expect(getArtworkCandidates(small, { quality: "high" })).toEqual([
      "https://yt3.ggpht.com/avatar=s800",
      small,
    ]);
    expect(getArtworkCandidates(small, { quality: "standard" })).toEqual([
      "https://yt3.ggpht.com/avatar=s400",
      small,
    ]);

    const large = "https://lh3.googleusercontent.com/abc123=w1080-h1080-l90-rj";
    expect(getArtworkCandidates(large, { quality: "high" })).toEqual([large]);
  });

  it("cascades YouTube thumbnails for high quality including vi_webp and signed params", () => {
    const hq = "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg";
    expect(getArtworkCandidates(hq, { quality: "high" })).toEqual([
      "https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg",
      "https://i.ytimg.com/vi/dQw4w9WgXcQ/sddefault.jpg",
      "https://i.ytimg.com/vi/dQw4w9WgXcQ/hq720.jpg",
      hq,
    ]);

    const webpSigned =
      "https://i.ytimg.com/vi_webp/dQw4w9WgXcQ/mqdefault.webp?sqp=-oaymwEm&rs=ABC";
    expect(getArtworkCandidates(webpSigned, { quality: "high" })).toEqual([
      "https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg",
      "https://i.ytimg.com/vi/dQw4w9WgXcQ/sddefault.jpg",
      "https://i.ytimg.com/vi/dQw4w9WgXcQ/hq720.jpg",
      webpSigned,
    ]);
  });

  it("upgrades default and mqdefault YouTube thumbnails for standard quality", () => {
    const mq = "https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg";
    expect(getArtworkCandidates(mq, { quality: "standard" })).toEqual([
      "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
      mq,
    ]);

    const hq = "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg";
    expect(getArtworkCandidates(hq, { quality: "standard" })).toEqual([hq]);
  });

  it("deduplicates when original matches an upgraded YouTube candidate", () => {
    const maxres = "https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg";
    expect(getArtworkCandidates(maxres, { quality: "high" })).toEqual([
      "https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg",
      "https://i.ytimg.com/vi/dQw4w9WgXcQ/sddefault.jpg",
      "https://i.ytimg.com/vi/dQw4w9WgXcQ/hq720.jpg",
    ]);
  });

  it("leaves non-YouTube URLs unchanged", () => {
    const custom = "https://cdn.example.com/covers/album.jpg";
    expect(getArtworkCandidates(custom, { quality: "high" })).toEqual([custom]);
    expect(getArtworkCandidates("/local/cover.png", { quality: "high" })).toEqual([
      "/local/cover.png",
    ]);
  });
});

describe("isYouTubePlaceholderDimensions", () => {
  it("detects YouTube 120x90 grey placeholder dimensions", () => {
    expect(isYouTubePlaceholderDimensions(120, 90)).toBe(true);
    expect(isYouTubePlaceholderDimensions(100, 75)).toBe(true);
  });

  it("rejects zero or real high-resolution image dimensions", () => {
    expect(isYouTubePlaceholderDimensions(0, 0)).toBe(false);
    expect(isYouTubePlaceholderDimensions(480, 360)).toBe(false);
    expect(isYouTubePlaceholderDimensions(640, 480)).toBe(false);
    expect(isYouTubePlaceholderDimensions(1280, 720)).toBe(false);
  });
});

describe("getMediaSessionArtwork", () => {
  it("returns empty array for missing URLs", () => {
    expect(getMediaSessionArtwork(null, "https://api.musound.test")).toEqual([]);
    expect(getMediaSessionArtwork("", "https://api.musound.test")).toEqual([]);
  });

  it("upgrades Google/YT Music thumbnails with center-crop (-c) for square 800x800 lock screen art", () => {
    expect(
      getMediaSessionArtwork(
        "https://lh3.googleusercontent.com/abc123=w544-h306-l90-rj",
        "https://api.musound.test"
      )
    ).toEqual([
      {
        src: "https://lh3.googleusercontent.com/abc123=w800-h800-c-l90-rj",
        sizes: "800x800",
        type: "image/jpeg",
      },
    ]);

    expect(
      getMediaSessionArtwork(
        "https://yt3.ggpht.com/avatar=s120-c-k-c0x00ffffff-no-rj",
        "https://api.musound.test"
      )
    ).toEqual([
      {
        src: "https://yt3.ggpht.com/avatar=s800-c",
        sizes: "800x800",
        type: "image/jpeg",
      },
    ]);
  });

  it("routes YouTube thumbnails through the API square-crop endpoint", () => {
    const ytThumb = "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg";
    expect(getMediaSessionArtwork(ytThumb, "https://api.musound.test/")).toEqual([
      {
        src: `https://api.musound.test/api/artwork?url=${encodeURIComponent(ytThumb)}&size=800`,
        sizes: "800x800",
        type: "image/jpeg",
      },
    ]);
  });

  it("falls back to high-res YouTube candidate when no API base URL is provided", () => {
    const ytThumb = "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg";
    expect(getMediaSessionArtwork(ytThumb, "")).toEqual([
      {
        src: "https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg",
        sizes: "800x800",
        type: "image/jpeg",
      },
    ]);
  });

  it("keeps non-YouTube custom artwork URLs unchanged", () => {
    expect(
      getMediaSessionArtwork("https://example.com/lac-troi.jpg", "https://api.musound.test")
    ).toEqual([
      {
        src: "https://example.com/lac-troi.jpg",
        sizes: "512x512",
        type: "image/jpeg",
      },
    ]);
  });
});
