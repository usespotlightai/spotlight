import type {
  CanarySettings,
  CanaryStationsPort,
  CanaryVariantOpened,
} from '@replays/application/ports/canary-stations.port';
import { judgesReading } from '@replays/application/ports/judges.fake-spec';
import type {
  LinesPort,
  StationSettings,
} from '@replays/application/ports/lines.port';
import type { CanaryBaselines } from '@replays/application/services/canary-baselines.service';
import { TRANSACTION } from '@replays/application/services/replays.fake-spec';
import type { SearchMonths } from '@replays/application/services/search-months.service';
import { StartCanary } from '@replays/application/services/start-canary.service';
import type {
  LiveConfig,
  StationConfigs,
} from '@replays/application/services/station-configs.service';
import type { Canary } from '@replays/domain/aggregates/canary.aggregate';
import type { Candidate } from '@replays/domain/aggregates/candidate.aggregate';
import type { ConfigPullRequest } from '@replays/domain/aggregates/config-pull-request.aggregate';
import { CanaryRunningError } from '@replays/domain/exceptions/canary-running.error';
import { STATION } from '@replays/domain/replays.fake-spec';
import type { CanaryRepository } from '@replays/domain/repositories/canary.repository';
import type { CandidateRepository } from '@replays/domain/repositories/candidate.repository';
import type { ConfigPullRequestRepository } from '@replays/domain/repositories/config-pull-request.repository';
import { monthCeilingsOf } from '@replays/domain/services/search-month';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { SearchPolicy } from '@replays/domain/value-objects/search-policy.vo';
import { StationBlock } from '@replays/domain/value-objects/station-block.vo';
import { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import type { JudgeReading } from '@replays/domain/value-objects/team-judge.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { describe, expect, it } from 'vitest';

const LIVE = StationFingerprint.of('a'.repeat(64));

const PROPOSED = StationFingerprint.of('b'.repeat(64));

const policyOf = (
  monthlyCeiling: number | null,
  canaryMonthlyCeiling: number | null,
) =>
  SearchPolicy.of({
    enabled: true,
    monthlyCeiling,
    canaryMonthlyCeiling,
    currency: 'USD',
    ceiling: 10,
    periodMilliseconds: 1_000,
    onAlert: true,
    cooldownMilliseconds: 1_000,
    agent: null,
    iterations: 1,
    repeats: null,
    objective: null,
    requestsPerDay: 3,
  });

const POLICY = policyOf(50, 20);

const starting = (
  canaryCommitted: number,
  policy = POLICY,
  reading?: () => JudgeReading,
  live = LIVE,
  meanwhile: readonly Canary[] = [],
) =>
  new StartCanary(
    partial<CanaryRepository>({
      runningAt: async () => null,
      ofPullRequest: async () => meanwhile,
    }),
    partial<ConfigPullRequestRepository>({
      find: async () =>
        partial<ConfigPullRequest>({
          current: 'opened',
          searchId: SearchId.of('search_1'),
          candidateId: CandidateId.of('candidate_1'),
          basedOn: LIVE,
          proposing: PROPOSED,
          station: STATION,
        }),
    }),
    partial<CandidateRepository>({
      find: async () => partial<Candidate>({ fingerprint: PROPOSED }),
    }),
    { find: async () => null },
    partial<StationConfigs>({
      live: async () =>
        partial<LiveConfig>({ fingerprint: live, search: policy }),
    }),
    partial<LinesPort>({
      stationSettings: async () => partial<StationSettings>({ search: policy }),
    }),
    partial<CanaryStationsPort>({
      settingsOf: async () => partial<CanarySettings>({ enabled: true }),
    }),
    partial<CanaryBaselines>({}),
    partial<SearchMonths>({
      of: async () => ({
        ceilings: monthCeilingsOf(policy, Money.none('USD')),
        tally: {
          search: Money.none('USD'),
          canary: Money.of(canaryCommitted, 'USD'),
        },
        onceJudged: {
          search: Money.none('USD'),
          canary: Money.of(canaryCommitted, 'USD'),
        },
      }),
    }),
    partial<IdGeneratorPort>({}),
    partial<ClockPort>({ now: () => new Date('2026-12-03T18:00:00.000Z') }),
    partial<LoggerPort>({}),
    judgesReading(reading),
    TRANSACTION,
  );

// An approved pull request whose canary fits the month as it is asked for, with what the station's variant and the canaries saw, and what a transaction left once it ended.
const approved = (
  lockedCommitted: number,
  failing: {
    readonly adding?: Error;
    readonly locking?: Error;
    readonly opening?: Exclude<CanaryVariantOpened, { outcome: 'opened' }>;
    // A server that died closes nothing.
    readonly closing?: Error;
    // What the pull request already has once the start asks again.
    readonly meanwhile?: Canary;
  } = {},
) => {
  const opened: string[] = [];
  const closed: string[] = [];
  const kept: Canary[] = [];
  const steps: string[] = [];
  let variant: string | null = null;
  const transaction = {
    inTransaction: async <T>(work: () => Promise<T>): Promise<T> => {
      const before = variant;

      steps.push('begin');
      try {
        return await work();
      } catch (error) {
        variant = before;
        throw error;
      } finally {
        steps.push('end');
      }
    },
  };
  const monthOf = (committed: number) => {
    const tally = {
      search: Money.none('USD'),
      canary: Money.of(committed, 'USD'),
    };

    return {
      ceilings: monthCeilingsOf(POLICY, Money.none('USD')),
      tally,
      onceJudged: tally,
    };
  };
  const start = new StartCanary(
    partial<CanaryRepository>({
      runningAt: async () => null,
      ofPullRequest: async () =>
        steps.includes('end') && failing.meanwhile ? [failing.meanwhile] : [],
      add: async (canary) => {
        if (failing.adding) {
          throw failing.adding;
        }
        steps.push('add');
        kept.push(canary);
      },
    }),
    partial<ConfigPullRequestRepository>({
      find: async () =>
        partial<ConfigPullRequest>({
          current: 'opened',
          searchId: SearchId.of('search_1'),
          candidateId: CandidateId.of('candidate_1'),
          basedOn: LIVE,
          proposing: PROPOSED,
          station: STATION,
          workspaceId: STATION.workspaceId,
          lastCommit: null,
        }),
    }),
    partial<CandidateRepository>({
      find: async () =>
        partial<Candidate>({
          fingerprint: PROPOSED,
          block: StationBlock.of({ key: 'build', name: 'Build', kind: 'work' }),
        }),
    }),
    { find: async () => null },
    partial<StationConfigs>({
      live: async () =>
        partial<LiveConfig>({ fingerprint: LIVE, search: POLICY }),
    }),
    partial<LinesPort>({
      stationSettings: async () => partial<StationSettings>({ search: POLICY }),
    }),
    partial<CanaryStationsPort>({
      settingsOf: async () => ({
        enabled: true,
        share: 0.5,
        windowMilliseconds: 14 * 24 * 60 * 60_000,
        margin: 0.05,
        harmMargin: 0.2,
        onPass: 'suggest',
      }),
      open: async ({ canaryId }) => {
        if (failing.opening !== undefined) {
          return failing.opening;
        }
        steps.push('open');
        opened.push(canaryId.value);
        variant = canaryId.value;

        return { outcome: 'opened' };
      },
      close: async (_station, canary) => {
        if (failing.closing) {
          throw failing.closing;
        }
        closed.push(canary.value);
        variant = null;
      },
    }),
    partial<CanaryBaselines>({
      of: async () => ({
        runsPerDay: 100,
        runs: 700,
        sentBackOrHeld: { count: 70, of: 700 },
        checkFailed: { count: 35, of: 700 },
        pattern: { count: 210, of: 700 },
      }),
    }),
    partial<SearchMonths>({
      of: async () => monthOf(0),
      locked: async () => {
        if (failing.locking) {
          throw failing.locking;
        }
        steps.push('lock');

        return monthOf(lockedCommitted);
      },
    }),
    { generate: () => 'canary_1' },
    partial<ClockPort>({ now: () => new Date('2026-12-03T18:00:00.000Z') }),
    partial<LoggerPort>({ info: () => undefined, warn: () => undefined }),
    judgesReading(),
    transaction,
  );

  return { start, opened, closed, kept, steps, variant: () => variant };
};

describe('StartCanary', () => {
  it('refuses to start on a live config its pull request was not proved on, though a change to fields it leaves alone kept the pull request open (R11-P2-95)', async () => {
    expect(
      await starting(
        0,
        POLICY,
        undefined,
        StationFingerprint.of('c'.repeat(64)),
      ).start(ConfigPullRequestId.of('pr_1'), { by: 'spotlight' }),
    ).toEqual({ outcome: 'refused', reason: 'live-changed', detail: null });
  });

  it('refuses to start a canary while judging is held, so nothing is spent that cannot be judged', async () => {
    expect(
      await starting(0, POLICY, () => ({ status: 'unset' })).start(
        ConfigPullRequestId.of('pr_1'),
        { by: 'spotlight' },
      ),
    ).toEqual({
      outcome: 'refused',
      reason: 'judging-held',
      detail: "Set the team's judge in Terraform.",
    });
  });

  it('refuses to start a canary whose ceiling no longer fits the line’s canary month, and says how to raise it', async () => {
    expect(
      await starting(12).start(ConfigPullRequestId.of('pr_1'), {
        by: 'spotlight',
      }),
    ).toEqual({
      outcome: 'refused',
      reason: 'canary-month-spent',
      detail:
        "the line's canary proposals and canaries committed 12.00 USD of this month's canary ceiling, 20.00 USD, and a canary holds up to 10.00 USD. To allow it, raise canary_monthly_ceiling in the search block of the line in Terraform to at least 22.00 USD",
    });
  });

  it('keeps a canary the month still holds once its variant opened', async () => {
    const { start, opened, closed, kept } = approved(10);
    const { outcome } = await start.start(ConfigPullRequestId.of('pr_1'), {
      by: 'spotlight',
    });

    expect(outcome).toBe('started');
    expect(opened).toEqual(['canary_1']);
    expect(closed).toEqual([]);
    expect(kept).toHaveLength(1);
  });

  it('closes the variant again, and keeps no canary, when something else took the room of the month while it opened', async () => {
    const { start, opened, closed, kept } = approved(12);

    expect(
      await start.start(ConfigPullRequestId.of('pr_1'), { by: 'spotlight' }),
    ).toMatchObject({ outcome: 'refused', reason: 'canary-month-spent' });
    expect(opened).toEqual(['canary_1']);
    expect(closed).toEqual(['canary_1']);
    expect(kept).toEqual([]);
  });

  it('opens the variant and keeps the canary in one transaction, and locks the month only once the variant opened', async () => {
    const { start, steps } = approved(10);

    await start.start(ConfigPullRequestId.of('pr_1'), { by: 'spotlight' });

    expect(steps).toEqual(['begin', 'open', 'lock', 'add', 'end']);
  });

  it.each(['locking', 'adding'] as const)(
    'leaves no variant when it dies while %s, and passes the error on',
    async (step) => {
      const { start, opened, kept, variant } = approved(10, {
        [step]: new Error('the server died'),
        closing: new Error('the server died'),
      });

      await expect(
        start.start(ConfigPullRequestId.of('pr_1'), { by: 'spotlight' }),
      ).rejects.toThrow('the server died');
      expect(opened).toEqual(['canary_1']);
      expect(variant()).toBeNull();
      expect(kept).toEqual([]);
    },
  );

  it('leaves no variant when another canary took the station meanwhile', async () => {
    const { start, variant } = approved(10, {
      adding: new CanaryRunningError('station_1'),
      closing: new Error('the server died'),
    });

    expect(
      await start.start(ConfigPullRequestId.of('pr_1'), { by: 'spotlight' }),
    ).toEqual({
      outcome: 'refused',
      reason: 'station-has-canary',
      detail: null,
    });
    expect(variant()).toBeNull();
  });

  it('keeps no canary, and asks for no month, when the station refuses its variant', async () => {
    const { start, kept, steps } = approved(10, {
      opening: { outcome: 'refused', reason: 'no-station' },
    });

    expect(
      await start.start(ConfigPullRequestId.of('pr_1'), { by: 'spotlight' }),
    ).toEqual({
      outcome: 'refused',
      reason: 'variant-refused',
      detail: 'no-station',
    });
    expect(kept).toEqual([]);
    expect(steps).toEqual(['begin', 'end']);
  });

  it('says that the station has a canary when it already runs a variant', async () => {
    const { start, kept } = approved(10, { opening: { outcome: 'taken' } });

    expect(
      await start.start(ConfigPullRequestId.of('pr_1'), { by: 'spotlight' }),
    ).toEqual({
      outcome: 'refused',
      reason: 'station-has-canary',
      detail: null,
    });
    expect(kept).toEqual([]);
  });

  it.each([
    [
      'the station already runs its variant',
      10,
      { opening: { outcome: 'taken' } },
    ],
    ['it was saved first', 10, { adding: new CanaryRunningError('station_1') }],
    ['it took the last room of the month', 12, {}],
  ] as const)(
    'gives the canary that the same pull request started meanwhile, when %s',
    async (_case, lockedCommitted, failing) => {
      const meanwhile = partial<Canary>({ isRunning: true, end: null });
      const { start, kept } = approved(lockedCommitted, {
        ...failing,
        meanwhile,
      });
      const started = await start.start(ConfigPullRequestId.of('pr_1'), {
        by: 'spotlight',
      });

      expect(started.outcome === 'started' && started.canary).toBe(meanwhile);
      expect(kept).toEqual([]);
    },
  );

  it('gives the canary that the same pull request started meanwhile, when it left no room before the station’s variant opened', async () => {
    const meanwhile = partial<Canary>({ isRunning: true });
    const started = await starting(12, POLICY, undefined, LIVE, [
      meanwhile,
    ]).start(ConfigPullRequestId.of('pr_1'), { by: 'spotlight' });

    expect(started.outcome === 'started' && started.canary).toBe(meanwhile);
  });

  it('gives no canary of the same pull request that ended, once the month is spent', async () => {
    expect(
      await starting(12, POLICY, undefined, LIVE, [
        partial<Canary>({ isRunning: false }),
      ]).start(ConfigPullRequestId.of('pr_1'), { by: 'spotlight' }),
    ).toMatchObject({ outcome: 'refused', reason: 'canary-month-spent' });
  });

  it('names monthly_ceiling when Spotlight sizes the canary month, and says to set it when the line leaves that out too (R11 F19)', async () => {
    const detailOf = async (policy: SearchPolicy) => {
      const started = await starting(145, policy).start(
        ConfigPullRequestId.of('pr_1'),
        { by: 'spotlight' },
      );

      return started.outcome === 'refused' ? started.detail : null;
    };

    expect(await detailOf(policyOf(150, null))).toContain(
      'To allow it, raise monthly_ceiling, which caps the canary month Spotlight sizes, in the search block of the line in Terraform to at least 155.00 USD',
    );
    expect(await detailOf(policyOf(null, null))).toContain(
      'To allow it, set monthly_ceiling, which caps the canary month Spotlight sizes, in the search block',
    );
  });
});
