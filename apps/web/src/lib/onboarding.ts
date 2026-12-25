import type { ExploreRegion, OnboardingStatus } from "@musound/shared";

export const ONBOARDING_REGION_OPTIONS: readonly { code: ExploreRegion; label: string }[] = [
  { code: "VN", label: "Việt Nam (VN)" },
  { code: "US", label: "US-UK (US)" },
  { code: "KR", label: "Hàn Quốc (KR)" },
  { code: "JP", label: "Nhật Bản (JP)" },
  { code: "GB", label: "Anh Quốc (GB)" },
];

const REGION_NAMES: Record<ExploreRegion, string> = {
  VN: "Việt Nam",
  US: "US-UK",
  KR: "Hàn Quốc",
  JP: "Nhật Bản",
  GB: "Anh Quốc",
};

export function formatExploreRegionLabel(code: ExploreRegion): string {
  return ONBOARDING_REGION_OPTIONS.find((item) => item.code === code)?.label ?? code;
}

export function formatExploreRegionName(code: ExploreRegion): string {
  return REGION_NAMES[code] ?? code;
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

export interface SkippedBannerVisibilityInput {
  onboardingStatus: OnboardingStatus;
  activityScore: number;
  dismissed: boolean;
}

export function shouldShowSkippedBanner(input: SkippedBannerVisibilityInput): boolean {
  return input.onboardingStatus === "skipped" && input.activityScore === 0 && !input.dismissed;
}

export function handleSkippedBannerAction(
  action: "dismiss" | "open_wizard",
  handlers: { onDismiss?: () => void; onOpenWizard?: () => void }
): void {
  if (action === "dismiss") {
    handlers.onDismiss?.();
    return;
  }
  handlers.onOpenWizard?.();
}

export interface ColdStartErrorFallbackInput {
  hasAnyContent: boolean;
  allLoaded: boolean;
  homeFeedLoading: boolean;
  hasColdStartShelves: boolean;
  failedHomeFeed: boolean;
  homeFeedEmpty: boolean;
}

export function shouldShowColdStartErrorFallback(input: ColdStartErrorFallbackInput): boolean {
  return (
    !input.hasAnyContent &&
    input.allLoaded &&
    !input.homeFeedLoading &&
    !input.hasColdStartShelves &&
    (input.failedHomeFeed || input.homeFeedEmpty)
  );
}
