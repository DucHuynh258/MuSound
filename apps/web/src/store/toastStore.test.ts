import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_TOAST_DURATION_MS, useToastStore } from "./toastStore";

describe("toastStore seam", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useToastStore.getState().reset();
  });

  afterEach(() => {
    useToastStore.getState().reset();
    vi.useRealTimers();
  });

  it("shows a micro-toast with defaults and auto-dismisses after default duration", () => {
    const id = useToastStore.getState().showToast("Đã thêm vào Yêu thích");

    expect(id).toBeGreaterThan(0);
    expect(useToastStore.getState().toast).toEqual({
      id,
      message: "Đã thêm vào Yêu thích",
      tone: "default",
      durationMs: DEFAULT_TOAST_DURATION_MS,
    });

    vi.advanceTimersByTime(DEFAULT_TOAST_DURATION_MS - 1);
    expect(useToastStore.getState().toast?.id).toBe(id);

    vi.advanceTimersByTime(1);
    expect(useToastStore.getState().toast).toBeNull();
  });

  it("supports custom tone and durationMs", () => {
    const id = useToastStore.getState().showToast("Lưu offline thất bại", {
      tone: "error",
      durationMs: 3200,
    });

    expect(useToastStore.getState().toast).toEqual({
      id,
      message: "Lưu offline thất bại",
      tone: "error",
      durationMs: 3200,
    });

    vi.advanceTimersByTime(2400);
    expect(useToastStore.getState().toast?.id).toBe(id);

    vi.advanceTimersByTime(800);
    expect(useToastStore.getState().toast).toBeNull();
  });

  it("replaces an active toast and cancels the previous auto-dismiss timer", () => {
    const firstId = useToastStore.getState().showToast("Đã thêm vào Yêu thích", {
      tone: "success",
      durationMs: 2400,
    });

    vi.advanceTimersByTime(2000);

    const secondId = useToastStore.getState().showToast("Đã xóa khỏi Yêu thích", {
      tone: "default",
      durationMs: 2400,
    });

    expect(secondId).not.toBe(firstId);
    expect(useToastStore.getState().toast?.message).toBe("Đã xóa khỏi Yêu thích");

    // Prior toast's remaining 400ms must NOT dismiss the new toast
    vi.advanceTimersByTime(1000);
    expect(useToastStore.getState().toast?.id).toBe(secondId);

    // Full new duration elapses -> dismissed
    vi.advanceTimersByTime(1400);
    expect(useToastStore.getState().toast).toBeNull();
  });

  it("dismisses manually and ignores stale toast ids", () => {
    const firstId = useToastStore.getState().showToast("Đầu tiên");
    const secondId = useToastStore.getState().showToast("Thứ hai");

    useToastStore.getState().dismissToast(firstId);
    expect(useToastStore.getState().toast?.id).toBe(secondId);

    useToastStore.getState().dismissToast(secondId);
    expect(useToastStore.getState().toast).toBeNull();

    const thirdId = useToastStore.getState().showToast("Thứ ba");
    expect(useToastStore.getState().toast?.id).toBe(thirdId);
    useToastStore.getState().dismissToast();
    expect(useToastStore.getState().toast).toBeNull();
  });

  it("clears state and cancels timers on reset", () => {
    useToastStore.getState().showToast("Đang tải offline", { durationMs: 2400 });
    useToastStore.getState().reset();

    expect(useToastStore.getState().toast).toBeNull();

    // Ensure advancing past original timer produces no errors or stray changes
    vi.advanceTimersByTime(5000);
    expect(useToastStore.getState().toast).toBeNull();
  });

  it("ignores empty or whitespace-only messages", () => {
    const id = useToastStore.getState().showToast("Đã lưu");
    const ignored = useToastStore.getState().showToast("   ");

    expect(ignored).toBe(0);
    expect(useToastStore.getState().toast?.id).toBe(id);
  });
});
