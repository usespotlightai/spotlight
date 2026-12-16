import type {
  CanaryPatternRequest,
  CanaryPatternsPort,
} from '@replays/application/ports/canary-patterns.port';
import type {
  CanaryRunRef,
  CanaryRunsPort,
} from '@replays/application/ports/canary-runs.port';
import type {
  CanarySettings,
  CanaryStationsPort,
} from '@replays/application/ports/canary-stations.port';
import type {
  RunSettlement,
  RunSettlementsPort,
} from '@replays/application/ports/run-settlements.port';
import { ReadCanaries } from '@replays/application/services/read-canaries.service';
import type {
  LiveConfig,
  StationConfigs,
} from '@replays/application/services/station-configs.service';
import type {
  Canary,
  CanaryPlan,
} from '@replays/domain/aggregates/canary.aggregate';
import type { ConfigPullRequest } from '@replays/domain/aggregates/config-pull-request.aggregate';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import type { CanaryRepository } from '@replays/domain/repositories/canary.repository';
import type { ConfigPullRequestRepository } from '@replays/domain/repositories/config-pull-request.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import { CanaryId } from '@replays/domain/value-objects/canary-id.vo';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import type { SearchAsk } from '@replays/domain/value-objects/search-ask.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-16T12:00:00Z');

const refs: readonly CanaryRunRef[] = [
  { runId: 'live_1', taskId: 'task_1', arm: 'live' },
  { runId: 'live_2', taskId: 'task_2', arm: 'live' },
  { runId: 'live_unsettled', taskId: 'task_3', arm: 'live' },
  { runId: 'variant_1', taskId: 'task_4', arm: 'variant' },
  { runId: 'variant_2', taskId: 'task_5', arm: 'variant' },
];

const settlement = (settled: boolean): RunSettlement => ({
  settled,
  sentBackOrHeld: false,
  checkFailed: false,
  cost: { amount: 1, currency: 'USD' },
});

const readPatternsOf = async (): Promise<CanaryPatternRequest | undefined> => {
  let asked: CanaryPatternRequest | undefined;
  const fingerprint = StationFingerprint.of('c'.repeat(64));
  const canary: Canary = partial<Canary>({
    id: CanaryId.of('canary_1'),
    searchId: SearchId.of('search_1'),
    pullRequestId: ConfigPullRequestId.of('pr_1'),
    basedOn: fingerprint,
    station: {
      lineId: LineId.of('line_1'),
      stationId: StationId.of('station_1'),
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of('team_1'),
    },
    plan: partial<CanaryPlan>({
      aim: 'pattern',
      margin: 0.05,
      harmMargin: 0.1,
      alpha: 0.05,
      ceiling: 100,
      currency: 'USD',
      endsAt: new Date(NOW.getTime() + 60_000),
    }),
    windowEndedBy: () => false,
    read: (): Canary => canary,
  });
  const patterns: CanaryPatternsPort = {
    read: async (request) => {
      asked = request;
      return null;
    },
  };

  await new ReadCanaries(
    partial<CanaryRepository>({ save: async () => undefined }),
    partial<ConfigPullRequestRepository>({
      find: async () => partial<ConfigPullRequest>({ current: 'opened' }),
    }),
    partial<CanaryStationsPort>({
      settingsOf: async () => partial<CanarySettings>({ enabled: true }),
    }),
    partial<StationConfigs>({
      live: async () => partial<LiveConfig>({ fingerprint }),
    }),
    partial<CanaryRunsPort>({ of: async () => refs }),
    partial<RunSettlementsPort>({
      of: async () =>
        new Map(
          refs.map((each) => [
            each.runId,
            settlement(each.runId !== 'live_unsettled'),
          ]),
        ),
    }),
    partial<SearchRepository>({
      find: async () =>
        partial<Search>({
          asks: [partial<SearchAsk>({ name: CandidateName.rehydrate('p') })],
        }),
    }),
    patterns,
    partial<ClockPort>({ now: () => NOW }),
    partial<LoggerPort>({ warn: () => undefined }),
  ).read(canary);

  return asked;
};

describe('ReadCanaries', () => {
  it('holds each variant run to the live arm’s settled runs, and a live run to none (R11-P2-71)', async () => {
    const asked = await readPatternsOf();

    expect(asked?.runs).toEqual([
      { runId: 'live_1', taskId: 'task_1' },
      { runId: 'live_2', taskId: 'task_2' },
      { runId: 'live_unsettled', taskId: 'task_3' },
      { runId: 'variant_1', taskId: 'task_4', against: ['live_1', 'live_2'] },
      { runId: 'variant_2', taskId: 'task_5', against: ['live_1', 'live_2'] },
    ]);
  });
});
