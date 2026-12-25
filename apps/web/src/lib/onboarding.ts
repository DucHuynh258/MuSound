import type { ExploreRegion, OnboardingStatus } from "@musound/shared";

export const ONBOARDING_REGION_OPTIONS: readonly { code: ExploreRegion; label: string }[] = [
  { code: "VN", label: "Việt Nam (VN)" },
  { code: "US", label: "US-UK (US)" },
  { code: "KR", label: "Hàn Quốc (KR)" },
  { code: "JP", label: "Nhật Bản (JP)" },
  { code: "GB", label: "Anh Quốc (GB)" },
];

export function formatExploreRegionLabel(code: ExploreRegion): string {
  return ONBOARDING_REGION_OPTIONS.find((item) => item.code === code)?.label ?? code;
}

export interface OnboardingTriggerInput {
  hydrated: boolean;
  authStatus: string;
  hasUser: boolean;
  offlineActive: boolean;
  prefsHydrated: boolean;
  likesLoaded: boolean;
  historyLoaded: boolean;
  playlistsLoaded: boolean;
  onboardingStatus: OnboardingStatus;
  historyCount: number;
  likesCount: number;
  playlistsCount: number;
}

export function shouldShowOnboardingWizard(input: OnboardingTriggerInput): boolean {
  return (
    input.hydrated &&
    input.authStatus === "authenticated" &&
    input.hasUser &&
    !input.offlineActive &&
    input.prefsHydrated &&
    input.likesLoaded &&
    input.historyLoaded &&
    input.playlistsLoaded &&
    input.onboardingStatus === "pending" &&
    input.historyCount === 0 &&
    input.likesCount === 0 &&
    input.playlistsCount === 0
  );
}
