import { describe, expect, it } from "vitest";
import { paginate } from "./pagination";

describe("paginate", () => {
  const items = Array.from({ length: 45 }, (_, i) => i + 1);

  it("slices requested page and reports totalPages", () => {
    expect(paginate(items, 1, 20)).toEqual({
      pageItems: items.slice(0, 20),
      page: 1,
      totalPages: 3,
    });
    expect(paginate(items, 2, 20)).toEqual({
      pageItems: items.slice(20, 40),
      page: 2,
      totalPages: 3,
    });
    expect(paginate(items, 3, 20)).toEqual({
      pageItems: items.slice(40, 45),
      page: 3,
      totalPages: 3,
    });
  });

  it("clamps out-of-range page numbers and handles empty arrays", () => {
    expect(paginate(items, 0, 20).page).toBe(1);
    expect(paginate(items, 99, 20).page).toBe(3);
    expect(paginate([], 5, 20)).toEqual({
      pageItems: [],
      page: 1,
      totalPages: 1,
    });
  });
});
