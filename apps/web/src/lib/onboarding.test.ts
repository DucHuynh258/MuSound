import { describe, expect, it } from "vitest";
import { type OnboardingTriggerInput, shouldShowOnboardingWizard } from "./onboarding";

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
