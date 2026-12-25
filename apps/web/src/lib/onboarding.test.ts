import { describe, expect, it, vi } from "vitest";
import {
  type OnboardingTriggerInput,
  formatExploreRegionName,
  handleSkippedBannerAction,
  shouldShowColdStartErrorFallback,
  shouldShowOnboardingWizard,
  shouldShowSkippedBanner,
} from "./onboarding";

const baseInput: OnboardingTriggerInput = {
  hydrated: true,
  authStatus: "authenticated",
  hasUser: true,
  offlineActive: false,
  prefsHydrated: true,
  likesLoaded: true,
  historyLoaded: true,
  playlistsLoaded: true,
  onboardingStatus: "pending",
  historyCount: 0,
  likesCount: 0,
  playlistsCount: 0,
};

describe("shouldShowOnboardingWizard", () => {
  it("returns true for an authenticated online user with all stores loaded, pending status, and empty library", () => {
    expect(shouldShowOnboardingWizard(baseInput)).toBe(true);
  });

  it("returns false when not authenticated, not hydrated, or missing user", () => {
    expect(shouldShowOnboardingWizard({ ...baseInput, hydrated: false })).toBe(false);
    expect(shouldShowOnboardingWizard({ ...baseInput, authStatus: "unauthenticated" })).toBe(false);
    expect(shouldShowOnboardingWizard({ ...baseInput, hasUser: false })).toBe(false);
  });

  it("returns false in Desktop offline mode", () => {
    expect(shouldShowOnboardingWizard({ ...baseInput, offlineActive: true })).toBe(false);
  });

  it("returns false until all stores have finished loading", () => {
    expect(shouldShowOnboardingWizard({ ...baseInput, prefsHydrated: false })).toBe(false);
    expect(shouldShowOnboardingWizard({ ...baseInput, likesLoaded: false })).toBe(false);
    expect(shouldShowOnboardingWizard({ ...baseInput, historyLoaded: false })).toBe(false);
    expect(shouldShowOnboardingWizard({ ...baseInput, playlistsLoaded: false })).toBe(false);
  });

  it("returns false when onboarding is already completed or skipped", () => {
    expect(shouldShowOnboardingWizard({ ...baseInput, onboardingStatus: "completed" })).toBe(false);
    expect(shouldShowOnboardingWizard({ ...baseInput, onboardingStatus: "skipped" })).toBe(false);
  });

  it("returns false for existing users with any history, likes, or playlists", () => {
    expect(shouldShowOnboardingWizard({ ...baseInput, historyCount: 1 })).toBe(false);
    expect(shouldShowOnboardingWizard({ ...baseInput, likesCount: 2 })).toBe(false);
    expect(shouldShowOnboardingWizard({ ...baseInput, playlistsCount: 1 })).toBe(false);
  });
});

describe("formatExploreRegionName", () => {
  it("returns localized Vietnamese region names without code suffix", () => {
    expect(formatExploreRegionName("VN")).toBe("Việt Nam");
    expect(formatExploreRegionName("US")).toBe("US-UK");
    expect(formatExploreRegionName("KR")).toBe("Hàn Quốc");
    expect(formatExploreRegionName("JP")).toBe("Nhật Bản");
    expect(formatExploreRegionName("GB")).toBe("Anh Quốc");
  });
});

describe("shouldShowSkippedBanner", () => {
  it("returns true only when onboardingStatus is skipped, activityScore is 0, and banner is not dismissed", () => {
    expect(
      shouldShowSkippedBanner({ onboardingStatus: "skipped", activityScore: 0, dismissed: false })
    ).toBe(true);
    expect(
      shouldShowSkippedBanner({ onboardingStatus: "skipped", activityScore: 0, dismissed: true })
    ).toBe(false);
    expect(
      shouldShowSkippedBanner({ onboardingStatus: "skipped", activityScore: 1, dismissed: false })
    ).toBe(false);
    expect(
      shouldShowSkippedBanner({ onboardingStatus: "pending", activityScore: 0, dismissed: false })
    ).toBe(false);
    expect(
      shouldShowSkippedBanner({
        onboardingStatus: "completed",
        activityScore: 0,
        dismissed: false,
      })
    ).toBe(false);
  });

  it("handles banner dismiss and open-wizard callbacks cleanly", () => {
    const onOpenWizard = vi.fn();
    let dismissed = false;
    handleSkippedBannerAction("open_wizard", {
      onDismiss: () => {
        dismissed = true;
      },
      onOpenWizard,
    });
    expect(onOpenWizard).toHaveBeenCalledTimes(1);
    expect(dismissed).toBe(false);

    handleSkippedBannerAction("dismiss", {
      onDismiss: () => {
        dismissed = true;
      },
      onOpenWizard,
    });
    expect(dismissed).toBe(true);
    expect(
      shouldShowSkippedBanner({ onboardingStatus: "skipped", activityScore: 0, dismissed })
    ).toBe(false);
  });
});

describe("shouldShowColdStartErrorFallback", () => {
  const baseFallback = {
    hasAnyContent: false,
    allLoaded: true,
    homeFeedLoading: false,
    hasColdStartShelves: false,
    failedHomeFeed: false,
    homeFeedEmpty: false,
  };

  it("shows fallback on upstream failure or completely empty resolved feed when no content or shelves exist", () => {
    expect(shouldShowColdStartErrorFallback({ ...baseFallback, failedHomeFeed: true })).toBe(true);
    expect(shouldShowColdStartErrorFallback({ ...baseFallback, homeFeedEmpty: true })).toBe(true);
  });

  it("hides fallback while loading, before stores load, or when shelves/content are present", () => {
    expect(
      shouldShowColdStartErrorFallback({
        ...baseFallback,
        failedHomeFeed: true,
        homeFeedLoading: true,
      })
    ).toBe(false);
    expect(
      shouldShowColdStartErrorFallback({
        ...baseFallback,
        failedHomeFeed: true,
        allLoaded: false,
      })
    ).toBe(false);
    expect(
      shouldShowColdStartErrorFallback({
        ...baseFallback,
        failedHomeFeed: true,
        hasColdStartShelves: true,
      })
    ).toBe(false);
    expect(
      shouldShowColdStartErrorFallback({
        ...baseFallback,
        homeFeedEmpty: true,
        hasAnyContent: true,
      })
    ).toBe(false);
    expect(shouldShowColdStartErrorFallback(baseFallback)).toBe(false);
  });
});
