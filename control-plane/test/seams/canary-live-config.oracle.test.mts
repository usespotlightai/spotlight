// A canary compares a config with the live config as it is now, whenever that one changes.
//
//   the live config changes while the canary starts          // → it stops
//   it changes while the canary's runs are read              // → it stops, and neither passes nor fails
//   it changes after the pass, before Spotlight merges       // → it stays passed, and nothing merges
//   the line's event meets a timed read, or a person's stop  // → it is stopped once, by one of them
import { StopCanaryHandler } from '@replays/application/commands/handlers/stop-canary.handler';
import { StopCanaryCommand } from '@replays/application/commands/stop-canary.command';
import type {
  CanarySettings,
  CanaryStationsPort,
} from '@replays/application/ports/canary-stations.port';
import { judgesReading } from '@replays/application/ports/judges.fake-spec';
import type { StationSettings } from '@replays/application/ports/lines.port';
import {
  InMemoryCanaries,
  NEW_LIVE,
  OLD_LIVE,
  PROPOSED,
} from '@replays/application/services/canaries.fake-spec';
import { ConcludeCanaries } from '@replays/application/services/conclude-canaries.service';
import { ReadCanaries } from '@replays/application/services/read-canaries.service';
import type { ReplaysAccess } from '@replays/application/services/replays-access.service';
import {
  InMemoryConfigPullRequests,
  TRANSACTION,
} from '@replays/application/services/replays.fake-spec';
import { StartCanary } from '@replays/application/services/start-canary.service';
import type { LiveConfig } from '@replays/application/services/station-configs.service';
import type { TeamAccess } from '@replays/application/services/team-access';
import type { Candidate } from '@replays/domain/aggregates/candidate.aggregate';
import { ConfigPullRequest } from '@replays/domain/aggregates/config-pull-request.aggregate';
import { CanaryEnded } from '@replays/domain/events/canary-ended.event';
import { CanaryStarted } from '@replays/domain/events/canary-started.event';
import { BY, STATION } from '@replays/domain/replays.fake-spec';
import { monthCeilingsOf } from '@replays/domain/services/search-month';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import { CommitSha } from '@replays/domain/value-objects/commit-sha.vo';
import { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { SearchPolicy } from '@replays/domain/value-objects/search-policy.vo';
import { StationBlock } from '@replays/domain/value-objects/station-block.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import type { Actor } from '@shared-kernel/domain/value-objects/actor.vo';
import type { Principal } from '@shared-kernel/domain/value-objects/principal.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, type Observe, saying, seen } from './histories';

type Starting = ConstructorParameters<typeof StartCanary>;
type Reading = ConstructorParameters<typeof ReadCanaries>;
type Concluding = ConstructorParameters<typeof ConcludeCanaries>;

// Spotlight starts a canary, hears of the start, reads it to a pass, hears of its end and merges. Each step is one call of a port, and something else can happen before each.
const STEPS = 17;

interface History {
  // The step before which the live config changes.
  readonly change: number;
  // When Spotlight takes up the line's event of it, and when it goes on to save.
  readonly heard: readonly [number, number];
  // When a person asks for a stop, and when that goes on to save.
  readonly stop: readonly [number, number] | null;
}

const steps = (from: number): readonly number[] =>
  Array.from({ length: STEPS - from + 1 }, (_, at) => from + at);

const HISTORIES: readonly History[] = steps(1).flatMap((change) => [
  ...steps(change).flatMap((heard) =>
    steps(heard).map((saved) => ({
      change,
      heard: [heard, saved] as const,
      stop: null,
    })),
  ),
  ...steps(1).flatMap((asked) =>
    steps(asked).map((saved) => ({
      change,
      heard: [change, change] as const,
      stop: [asked, saved] as const,
    })),
  ),
]);

const AT = new Date('2026-12-16T12:00:00Z');
const CLOCK = { now: () => AT, sleep: async () => undefined };
const PULL_REQUEST = ConfigPullRequestId.of('pr_1');
const CANARY = 'canary_1';

const POLICY = SearchPolicy.of({
  enabled: true,
  monthlyCeiling: 50,
  canaryMonthlyCeiling: 20,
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

const NOTHING_SPENT = {
  search: Money.none('USD'),
  canary: Money.none('USD'),
};

const MONTH = {
  ceilings: monthCeilingsOf(POLICY, Money.none('USD')),
  tally: NOTHING_SPENT,
  onceJudged: NOTHING_SPENT,
};

const SETTINGS: CanarySettings = {
  enabled: true,
  share: 0.5,
  windowMilliseconds: 14 * 24 * 60 * 60_000,
  margin: 0.05,
  harmMargin: 0.05,
  onPass: 'merge',
};

const RUNS = Array.from({ length: 3_000 }, (_, at) => ({
  runId: `run_${at}`,
  taskId: `task_${at}`,
  arm: at % 2 === 0 ? ('variant' as const) : ('live' as const),
}));

const SETTLED = new Map(
  RUNS.map(({ runId }) => [
    runId,
    {
      settled: true,
      sentBackOrHeld: false,
      checkFailed: false,
      cost: { amount: 1, currency: 'USD' },
    },
  ]),
);

const pullRequestOpened = (): ConfigPullRequest => {
  const repository = Repository.of('acme/platform');

  return ConfigPullRequest.pick({
    id: PULL_REQUEST,
    searchId: SearchId.of('search_1'),
    candidateId: CandidateId.of('candidate_1'),
    station: STATION,
    stationKey: 'build',
    candidateName: CandidateName.rehydrate('terse'),
    lineKey: 'delivery',
    source: { repository, path: 'teams/core/delivery.tf' },
    at: AT,
    by: BY,
  })
    .commit(CommitSha.of('a'.repeat(40)), AT)
    .open(
      {
        url: PullRequestUrl.of('https://github.com/acme/platform/pull/7'),
        number: 7,
        hostId: 707,
        repository,
        basedOn: OLD_LIVE,
        proposing: PROPOSED,
      },
      AT,
    );
};

// Something that waits before its first save until it is told to go on.
const pausing = (work: (beforeSave: () => Promise<void>) => Promise<void>) => {
  const reached = Promise.withResolvers<undefined>();
  const resumed = Promise.withResolvers<undefined>();
  let done: Promise<void> | null = null;

  return {
    begin: async (): Promise<void> => {
      done = work(async () => {
        reached.resolve(undefined);
        await resumed.promise;
      });
      await Promise.race([done, reached.promise]);
    },
    finish: async (): Promise<void> => {
      resumed.resolve(undefined);
      await done;
    },
  };
};

const run = async (
  { change, heard, stop }: History,
  observe: Observe,
): Promise<void> => {
  const canaries = new InMemoryCanaries();
  const pullRequests = new InMemoryConfigPullRequests();
  const block = StationBlock.of({ key: 'build', name: 'Build', kind: 'work' });
  let live = OLD_LIVE;
  let comparedOn: string | null = null;
  let mergedOn: string | null = null;
  let stopped: string | null = null;
  let step = 0;
  let liveBefore = live;

  pullRequests.stored.set(PULL_REQUEST.value, pullRequestOpened());

  const liveNow = async () =>
    partial<LiveConfig>({ fingerprint: live, search: POLICY });
  const settingsOf = async () => SETTINGS;
  const canariesOf = (before: {
    each?: () => Promise<void>;
    save?: () => Promise<void>;
  }): InMemoryCanaries => {
    const seenBy = Object.create(canaries) as InMemoryCanaries;
    const { each = async () => undefined, save = async () => undefined } =
      before;

    seenBy.find = async (id) => (await each(), canaries.find(id));
    seenBy.running = async () => (await each(), canaries.running());
    seenBy.runningAt = async (id) => (await each(), canaries.runningAt(id));
    seenBy.ofPullRequest = async (id) => canaries.ofPullRequest(id);
    seenBy.add = async (added) => (await each(), canaries.add(added));
    seenBy.save = async (saved) => (
      await each(),
      await save(),
      canaries.save(saved)
    );
    return seenBy;
  };
  const readerOn = (
    on: InMemoryCanaries,
    before: () => Promise<void>,
  ): ReadCanaries =>
    new ReadCanaries(
      on,
      pullRequests,
      partial<Reading[2]>({ settingsOf }),
      partial<Reading[3]>({ live: async () => (await before(), liveNow()) }),
      partial<Reading[4]>({
        of: async () => {
          await before();
          comparedOn = live.value;
          return RUNS;
        },
      }),
      { of: async () => SETTLED },
      partial<Reading[6]>({ find: async () => null }),
      partial<Reading[7]>({ read: async () => null }),
      CLOCK,
      partial<Reading[9]>({
        warn: (fields) => {
          throw new Error(`logged ${JSON.stringify(fields)}`);
        },
      }),
    );

  const hearing = pausing((save) =>
    readerOn(canariesOf({ save }), async () => undefined).lineChanged(
      STATION.lineId,
    ),
  );
  const stopping = pausing(async (save) => {
    try {
      await new StopCanaryHandler(
        partial<ReplaysAccess>({
          forTeam: async () =>
            partial<TeamAccess>({ mayPlan: true, sees: () => true }),
        }),
        canariesOf({ save }),
        CLOCK,
      ).execute(
        new StopCanaryCommand(
          STATION.teamId.value,
          CANARY,
          partial<Actor>({
            principal: partial<Principal>({ userId: UserId.of('user_1') }),
          }),
        ),
      );
      stopped = 'stopped';
    } catch (refused) {
      stopped = String(refused);
    }
  });
  const happenings: readonly (readonly [number, () => Promise<void>])[] = [
    [
      change,
      async () => {
        live = NEW_LIVE;
      },
    ],
    [heard[0], hearing.begin],
    [heard[1], hearing.finish],
    ...(stop
      ? ([
          [stop[0], stopping.begin],
          [stop[1], stopping.finish],
        ] as const)
      : []),
  ];
  const happen = async (at: (when: number) => boolean): Promise<void> => {
    for (const [when, what] of happenings) {
      if (at(when)) {
        await what();
      }
    }
  };
  const before = async (): Promise<void> => {
    step += 1;
    liveBefore = live;
    await happen((when) => when === step);
  };

  const own = canariesOf({ each: before });
  const stations: CanaryStationsPort = {
    settingsOf,
    open: async () => (await before(), { outcome: 'opened' }),
    close: before,
  };
  const configs = partial<Starting[4]>({
    live: async () => (await before(), liveNow()),
  });
  const starting = new StartCanary(
    own,
    pullRequests,
    partial<Starting[2]>({
      find: async () => partial<Candidate>({ fingerprint: PROPOSED, block }),
    }),
    { find: async () => null },
    configs,
    partial<Starting[5]>({
      stationSettings: async () => partial<StationSettings>({ search: POLICY }),
    }),
    stations,
    partial<Starting[7]>({
      of: async () => ({
        runsPerDay: 400,
        runs: 5_600,
        sentBackOrHeld: { count: 280, of: 5_600 },
        checkFailed: { count: 280, of: 5_600 },
        pattern: null,
      }),
    }),
    partial<Starting[8]>({
      of: async () => MONTH,
      locked: async () => MONTH,
    }),
    { generate: () => CANARY },
    CLOCK,
    partial<Starting[11]>({}),
    judgesReading(),
    TRANSACTION,
  );
  const reading = readerOn(own, before);
  const concluding = new ConcludeCanaries(
    own,
    pullRequests,
    stations,
    partial<Concluding[3]>({
      statusOf: async () => (await before(), { state: 'open', closedAt: null }),
      merged: async () => {
        await before();
        // A change in the last moment before GitHub merges is one no check can see.
        mergedOn = liveBefore.value;
      },
    }),
    { notify: async () => undefined },
    starting,
    {
      // The change is in a field the pull request leaves alone, so it stays open.
      liveComparison: async () => (
        await before(),
        { fingerprint: live, status: { kind: 'pending' } }
      ),
      check: async () => undefined,
    },
    TRANSACTION,
    CLOCK,
    partial<Concluding[9]>({}),
  );
  const ended: string[] = [];
  let told = 0;
  const deliver = async (): Promise<void> => {
    for (; told < canaries.events.length; told += 1) {
      const event = canaries.events[told];

      if (event instanceof CanaryStarted) {
        await concluding.started(event);
        await reading.started(event.canaryId);
      }
      if (event instanceof CanaryEnded) {
        ended.push(event.because);
        await concluding.ended(event);
      }
    }
  };

  await starting.start(PULL_REQUEST, { by: 'review', login: 'octocat' });
  await deliver();

  // Once Spotlight has taken up the start and the line's event, nothing is left for the next timed read to stop.
  const leftToRead =
    live === NEW_LIVE && heard[1] <= step
      ? (await canaries.running()).length
      : 0;

  await reading.processDue();
  await deliver();

  const taken = step;

  await happen((when) => when > taken);
  await deliver();

  observe('steps', step);
  observe('endings', ended);
  observe('left to the timed read', leftToRead);
  observe('still running', (await canaries.running()).length);
  observe(
    'passed against',
    ended.includes('no-worse') ? comparedOn : OLD_LIVE.value,
  );
  observe('merged on', mergedOn ?? OLD_LIVE.value);
  observe(
    'the person',
    stopped === 'stopped'
      ? ended.includes('stopped-by-person')
        ? 'was right'
        : 'was told it stopped, and it did not'
      : stopped === null ||
          stopped.endsWith(`Canary ${CANARY} has already ended.`) ||
          stopped.includes('not found')
        ? 'was right'
        : stopped,
  );
};

oracleProperty({
  id: 'canary-live-config',
  law: {
    statement:
      'A canary compares a config with the live config as it is now. Whenever the live config changes, and whenever Spotlight hears of it, no canary goes on running on the one before until its next timed read, none passes on runs read after the change, and Spotlight merges nothing by itself on a pass whose live config is no longer live. A canary ends at most once, and a person who stops it is told what became of it.',
    authority:
      "read-canaries.service.ts, at lineChanged: 'a live change it was not proved on stops it at once, not at its next read' (R11-P2-95). conclude-canaries.service.ts: 'A canary only runs on the live config it was proved on'. stop-canary.handler.ts: 'One that ended meanwhile is refused, as one that had ended before'.",
    limits:
      'One canary, one timed read that passes, one live change to a field the pull request leaves alone, and one hearing of its event. A change in the last moment, between the check of the live config and the merge on GitHub, is not seen. What the notices say is in conclude-canaries.service.spec.ts.',
  },
  owns: [
    'src/contexts/replays/application/services/read-canaries.service.ts#ReadCanaries.lineChanged',
    'src/contexts/replays/application/services/read-canaries.service.ts#ReadCanaries.started',
    'src/contexts/replays/application/services/read-canaries.service.ts#ReadCanaries.read',
    'src/contexts/replays/application/services/conclude-canaries.service.ts#ConcludeCanaries.ended',
    'src/contexts/replays/application/commands/handlers/stop-canary.handler.ts#StopCanaryHandler.execute',
  ],
  histories: HISTORIES,
  label: ({ change, heard, stop }) =>
    `the live config changes before step ${change}, heard at ${heard.join(' to ')}${stop ? `, a person stops it at ${stop.join(' to ')}` : ''}`,
  resolve: (history) => history,
  model: () => OLD_LIVE.value,
  driver: noting(run),
  check: (_history, observations, old): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'left to the timed read',
      'it stops at once, not at its next read',
      seen(observations, 'left to the timed read'),
      0,
    ) ??
    differs(
      'still running',
      'no canary runs on a live config from before',
      seen(observations, 'still running'),
      0,
    ) ??
    differs(
      'passed against',
      'a pass compared with the live config of its time',
      seen(observations, 'passed against'),
      old,
    ) ??
    differs(
      'merged on',
      'nothing merges once the live config changed',
      seen(observations, 'merged on'),
      old,
    ) ??
    differs(
      'the person',
      'a person is told what became of it',
      seen(observations, 'the person'),
      'was right',
    ) ??
    differs(
      'endings',
      'it ends at most once',
      (seen(observations, 'endings') as readonly string[]).length <= 1,
      true,
    ) ??
    differs(
      'steps',
      'every step has something happen before it',
      (seen(observations, 'steps') as number) <= STEPS,
      true,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 1 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'only its next read stops it',
      law: 'it stops at once, not at its next read',
      history: { enumerated: 1 },
      corrupt: saying('left to the timed read', 1),
    },
    {
      name: 'it goes on running',
      law: 'no canary runs on a live config from before',
      history: { enumerated: 1 },
      corrupt: saying('still running', 1),
    },
    {
      name: 'it passes on runs read after the change',
      law: 'a pass compared with the live config of its time',
      history: { enumerated: 1 },
      corrupt: saying('passed against', NEW_LIVE.value),
    },
    {
      name: 'it merges after the change',
      law: 'nothing merges once the live config changed',
      history: { enumerated: 1 },
      corrupt: saying('merged on', NEW_LIVE.value),
    },
    {
      name: 'the person gets a conflict',
      law: 'a person is told what became of it',
      history: { enumerated: 1 },
      corrupt: saying('the person', 'changed while it was being saved'),
    },
    {
      name: 'it ends twice',
      law: 'it ends at most once',
      history: { enumerated: 1 },
      corrupt: saying('endings', ['live-changed', 'stopped-by-person']),
    },
    {
      name: 'there are more steps than histories try',
      law: 'every step has something happen before it',
      history: { enumerated: 1 },
      corrupt: saying('steps', STEPS + 1),
    },
  ],
});
