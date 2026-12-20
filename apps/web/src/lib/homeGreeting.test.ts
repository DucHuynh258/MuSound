import { describe, expect, it } from "vitest";
import { getHomeGreeting } from "./homeGreeting";

describe("getHomeGreeting", () => {
  it("returns morning greeting from 05:00 through 11:59", () => {
    expect(getHomeGreeting(new Date(2026, 0, 1, 5, 0))).toBe("Chào buổi sáng");
    expect(getHomeGreeting(new Date(2026, 0, 1, 9, 30))).toBe("Chào buổi sáng");
    expect(getHomeGreeting(new Date(2026, 0, 1, 11, 59))).toBe("Chào buổi sáng");
  });

  it("returns afternoon greeting from 12:00 through 17:59", () => {
    expect(getHomeGreeting(new Date(2026, 0, 1, 12, 0))).toBe("Chào buổi chiều");
    expect(getHomeGreeting(new Date(2026, 0, 1, 15, 45))).toBe("Chào buổi chiều");
    expect(getHomeGreeting(new Date(2026, 0, 1, 17, 59))).toBe("Chào buổi chiều");
  });

  it("returns evening greeting from 18:00 through 04:59", () => {
    expect(getHomeGreeting(new Date(2026, 0, 1, 18, 0))).toBe("Chào buổi tối");
    expect(getHomeGreeting(new Date(2026, 0, 1, 23, 59))).toBe("Chào buổi tối");
    expect(getHomeGreeting(new Date(2026, 0, 1, 0, 0))).toBe("Chào buổi tối");
    expect(getHomeGreeting(new Date(2026, 0, 1, 4, 59))).toBe("Chào buổi tối");
  });
});
