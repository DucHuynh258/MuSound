import { EXPLORE_REGION_LABELS, type ExploreRegion, type OnboardingStatus } from "@musound/shared";

export const ONBOARDING_REGION_OPTIONS: readonly { code: ExploreRegion; label: string }[] = [
  { code: "VN", label: `${EXPLORE_REGION_LABELS.VN} (VN)` },
  { code: "US", label: `${EXPLORE_REGION_LABELS.US} (US)` },
  { code: "KR", label: `${EXPLORE_REGION_LABELS.KR} (KR)` },
  { code: "JP", label: `${EXPLORE_REGION_LABELS.JP} (JP)` },
  { code: "GB", label: `${EXPLORE_REGION_LABELS.GB} (GB)` },
];

export function formatExploreRegionLabel(code: ExploreRegion): string {
  return ONBOARDING_REGION_OPTIONS.find((item) => item.code === code)?.label ?? code;
}

export function formatExploreRegionName(code: ExploreRegion): string {
  return EXPLORE_REGION_LABELS[code] ?? code;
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
}

export function shouldShowColdStartErrorFallback(input: ColdStartErrorFallbackInput): boolean {
  return (
    !input.hasAnyContent &&
    input.allLoaded &&
    !input.homeFeedLoading &&
    !input.hasColdStartShelves &&
    input.failedHomeFeed
  );
}
