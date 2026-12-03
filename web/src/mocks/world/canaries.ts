import type { CanaryResponseDto } from '@/lib/api';
import { DELIVERY_ID, PLATFORM_ID, perWorld } from '@/mocks/world';

type TeamCanary = { readonly teamId: string; canary: CanaryResponseDto };

const DAY_MS = 24 * 60 * 60_000;

const daysFromNow = (days: number): string =>
  new Date(Date.now() + days * DAY_MS).toISOString();

const RUNNING: CanaryResponseDto = {
  canaryId: 'canary_implementation',
  lineId: DELIVERY_ID,
  stationId: 'station_implementation',
  pullRequestId: 'pull_request_config_42',
  pullRequest: {
    url: 'https://github.com/acme/spotlight-config/pull/42',
    number: 42,
  },
  searchId: 'search_implementation',
  state: 'running',
  aim: 'no-worse',
  share: 0.3,
  margin: 0.05,
  harmMargin: 0.08,
  alpha: 0.05,
  decidableBy: daysFromNow(8),
  onPass: 'suggest',
  ceiling: 10,
  currency: 'USD',
  approvedBy: 'review:maya',
  startedAt: daysFromNow(-4),
  endsAt: daysFromNow(10),
  endedAt: null,
  ending: null,
  readAt: null,
  live: { runs: 70, settled: 62, costed: 62, spent: 58.4 },
  variant: { runs: 30, settled: 26, costed: 26, spent: 27.1 },
  extraCost: 2.06,
  extraCostAtLeast: 0.84,
  guards: [
    {
      guard: 'sent-back-or-held',
      live: { count: 9, of: 62 },
      variant: { count: 3, of: 26 },
      difference: -0.03,
      lower: -0.19,
      upper: 0.13,
      upperAtEnd: 0.09,
    },
    {
      guard: 'check-failed',
      live: { count: 12, of: 62 },
      variant: { count: 2, of: 26 },
      difference: -0.117,
      lower: -0.26,
      upper: 0.031,
      upperAtEnd: -0.01,
    },
    {
      guard: 'pattern',
      live: { count: 7, of: 62 },
      variant: { count: 4, of: 26 },
      difference: 0.041,
      lower: -0.12,
      upper: 0.21,
      upperAtEnd: 0.15,
    },
  ],
  patternFrom: 'signal',
  decision: 'continue',
  confidence: null,
};

const COSTLIER: CanaryResponseDto = {
  ...RUNNING,
  state: 'failed',
  endsAt: daysFromNow(-1),
  endedAt: daysFromNow(-1),
  ending: 'costlier',
  extraCost: 11.2,
  extraCostAtLeast: 10.6,
  decision: 'fail',
  confidence: 'high',
};

export const CANARIES = { running: RUNNING, costlier: COSTLIER } as const;

const store = perWorld<TeamCanary[]>(() => []);

export const canariesOf = (teamId: string): CanaryResponseDto[] =>
  store()
    .filter((each) => each.teamId === teamId)
    .map((each) => each.canary);

export const runCanary = (canary: CanaryResponseDto): void => {
  store().push({ teamId: PLATFORM_ID, canary: structuredClone(canary) });
};

export const stopCanary = (teamId: string, canaryId: string): boolean => {
  const found = store().find(
    (each) =>
      each.teamId === teamId &&
      each.canary.canaryId === canaryId &&
      each.canary.state === 'running',
  );
  if (!found) {
    return false;
  }
  found.canary = {
    ...found.canary,
    state: 'stopped',
    ending: 'stopped-by-person',
    endedAt: new Date().toISOString(),
    decision: null,
  };

  return true;
};
