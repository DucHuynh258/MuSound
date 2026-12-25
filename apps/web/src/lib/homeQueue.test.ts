import { describe, expect, it } from "vitest";
import { capHomeContextQueue } from "./homeQueue";

function makeTracks(count: number) {
  return Array.from({ length: count }, (_, idx) => ({ id: `t-${idx}` }));
}

describe("capHomeContextQueue", () => {
  it("keeps the selected track plus at most 8 upcoming tracks when starting at index 0", () => {
    const tracks = makeTracks(23);
    const result = capHomeContextQueue(tracks[0]!, tracks, 8);
    expect(result).toHaveLength(9);
    expect(result.map((t) => t.id)).toEqual(tracks.slice(0, 9).map((t) => t.id));
  });

  it("slices from the selected track in the middle and caps upcoming tracks to 8", () => {
    const tracks = makeTracks(23);
    const result = capHomeContextQueue(tracks[5]!, tracks, 8);
    expect(result).toHaveLength(9);
    expect(result.map((t) => t.id)).toEqual(tracks.slice(5, 14).map((t) => t.id));
  });

  it("returns only the remaining tracks without padding when fewer than 8 remain", () => {
    const tracks = makeTracks(10);
    const result = capHomeContextQueue(tracks[7]!, tracks, 8);
    expect(result).toHaveLength(3);
    expect(result.map((t) => t.id)).toEqual(["t-7", "t-8", "t-9"]);
  });

  it("prepends the track and takes the first 8 items when the track is not in the list", () => {
    const tracks = makeTracks(23);
    const external = { id: "external-1" };
    const result = capHomeContextQueue(external, tracks, 8);
    expect(result).toHaveLength(9);
    expect(result[0]).toBe(external);
    expect(result.slice(1).map((t) => t.id)).toEqual(tracks.slice(0, 8).map((t) => t.id));
  });

  it("returns only the selected track when maxUpcoming is 0", () => {
    const tracks = makeTracks(5);
    const result = capHomeContextQueue(tracks[2]!, tracks, 0);
    expect(result).toEqual([tracks[2]!]);
  });
});
