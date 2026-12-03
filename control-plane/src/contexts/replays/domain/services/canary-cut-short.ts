import type { CanaryEnding } from '@replays/domain/value-objects/canary-state';
import type { ConfigPullRequestState } from '@replays/domain/value-objects/config-pull-request-state';

export interface CanaryCircumstances {
  readonly pullRequest: ConfigPullRequestState | null;
  readonly canaryOn: boolean;
  // The station still runs the live config the canary is compared with.
  readonly liveUnchanged: boolean;
}

// Why a running canary can no longer run, or null while it can: its pull request, its line or its station's live config moved on.
export const canaryCutShortBy = ({
  pullRequest,
  canaryOn,
  liveUnchanged,
}: CanaryCircumstances): CanaryEnding | null => {
  if (pullRequest === 'merged') {
    return 'pull-request-merged';
  }
  if (pullRequest !== 'opened') {
    return 'pull-request-closed';
  }
  if (!canaryOn) {
    return 'canary-off';
  }

  return liveUnchanged ? null : 'live-changed';
};
