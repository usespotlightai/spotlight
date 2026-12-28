import type { CanaryStart } from '@replays/application/services/start-canary.service';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

type CanaryRefusal = Extract<CanaryStart, { outcome: 'refused' }>;

const WHY: Readonly<Record<CanaryRefusal['reason'], string>> = {
  'pull-request-not-open': 'the pull request is no longer open',
  'judging-held': 'judging is held',
  'canary-off': 'the line no longer runs canaries',
  'live-changed': 'the station’s live config changed since the search',
  'station-has-canary':
    'this station already tries another config on a share of its tasks, and is free again when that ends',
  'candidate-gone': 'the proposed config is gone',
  'no-ceiling': 'the station has no spending ceiling for a canary',
  'canary-month-spent': 'the line’s canary month has no room left for it',
  undecidable: 'no canary could decide at this station’s volume',
  'longer-than-window': 'the canary asked for is longer than the line’s window',
  'variant-refused': 'the station refused the canary’s variant',
  'judge-claims':
    'the pull request changes only the judge’s claims, which runs of the station do not show',
};

// What Spotlight says on a config pull request when it could not do what the body said it would.
export const ProposedCanaryComments = {
  notStarted(refusal: CanaryRefusal): string {
    return `Spotlight did not start the canary this pull request describes: ${WHY[refusal.reason]}${nonEmpty(refusal.detail) ? ` (${refusal.detail})` : ''}. Approve the pull request to start one once that changes, or judge the change yourself and merge or close it.`;
  },

  // The canary would run the config Spotlight wrote, not what merges.
  otherCommit(): string {
    return 'Spotlight did not start the canary this pull request describes: its latest commit is not the one Spotlight wrote, so the canary would not test what you merge. Judge the change yourself and merge it, or close it.';
  },

  mergeUnanswered(): string {
    return 'Spotlight asked GitHub to merge this pull request and could not tell whether it did. If it is still open, Spotlight tries again every few hours; merge it yourself sooner, or close it.';
  },

  mergeNotTried(): string {
    return 'Spotlight could not read how this pull request or the live config stands, so it did not try to merge it when it opened. Spotlight tries again every few hours while it stays open; merge it yourself sooner, or close it.';
  },

  // Spotlight merges only the commit it opened the pull request with, so trying again cannot succeed.
  newerCommit(): string {
    return 'Spotlight did not merge this pull request: it has a newer commit than the one Spotlight opened it with, and Spotlight merges only that one. Merge it yourself if you trust that commit, or close it.';
  },

  notMerged(): string {
    return 'Spotlight could not merge this pull request when it opened: the live config moved on, or GitHub refused the merge, for example while required checks run. Spotlight tries again every few hours while it stays open; merge it yourself sooner, or close it.';
  },
};
