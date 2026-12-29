// Insights opens one outcome per change of a station's config, whatever order its runs end in.
//
//   runs a a b, ending b a a   // → one outcome, a → b, from the first run on b
import {
  ConfigChangeOutcomeLocksInMemory,
  configChangeOutcomesOf,
} from '@insights/config-change-outcomes.fake-spec';
import { PersonAction } from '@insights/domain/value-objects/person-action.vo';
import { endedRecord, TEAM, WORKSPACE } from '@insights/runs.fake-spec';
import { itemAt } from '@shared-kernel/domain/item-at';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { SourceCommit } from '@shared-kernel/domain/value-objects/source-commit.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import {
  differs,
  type GeneratedHistories,
  oracleProperty,
  pass,
  type Verdict,
} from '@tanstack/oracles';
import fc from 'fast-check';

import { noting, saying, seen } from './histories';

const START = new Date('2026-11-01T09:00:00.000Z').getTime();
const MINUTE_MS = 60_000;
const NOW = new Date('2026-11-02T09:00:00.000Z');
const CONFIGS = ['a', 'b', 'c'].map((each) => each.repeat(64));

// Two runs begin in the same minute.
const startOf = (run: Run): Date =>
  new Date(START + Math.ceil(run.at / 2) * MINUTE_MS);
const PULL_REQUEST = PullRequestUrl.of('https://github.com/acme/config/pull/7');
// The one config that a pull request proposed.
const PROPOSED = CONFIGS[1] ?? '';

const STATES = [
  'a first run on a config ends before the run before it',
  'a config comes back',
  'a run ends while another is being recorded',
] as const;

interface History {
  // Every run is known before the first one ends.
  readonly known: boolean;
  // How many runs each config had, and how far along the configs the next one is.
  readonly segments: readonly {
    readonly runs: number;
    readonly step: number;
  }[];
  // Which run ends next, and how many turns of the event loop pass before the one after.
  readonly endings: readonly { readonly rank: number; readonly wait: number }[];
}

interface Run {
  readonly id: string;
  readonly at: number;
  readonly config: string;
}

interface Plan {
  readonly known: boolean;
  readonly runs: readonly Run[];
  readonly arrival: readonly { readonly run: Run; readonly wait: number }[];
}

const resolve = ({ known, segments, endings }: History): Plan => {
  const runs: Run[] = [];
  let config = 0;

  for (const segment of segments) {
    config = (config + segment.step) % CONFIGS.length;

    for (let each = 0; each < segment.runs; each++) {
      const at = runs.length + 1;
      runs.push({
        id: `run_${String(at).padStart(2, '0')}`,
        at,
        config: CONFIGS[config] ?? '',
      });
    }
  }

  const arrival = runs
    .map((run, index) => ({
      run,
      rank: endings[index]?.rank ?? 0,
      wait: endings[index]?.wait ?? 0,
    }))
    .sort((one, other) => one.rank - other.rank || one.run.at - other.run.at)
    .map(({ run, wait }) => ({ run, wait }));

  return { known, runs, arrival };
};

const changesIn = (runs: readonly Run[]) =>
  runs.flatMap((run, index) => {
    const before = itemAt(runs, index - 1);

    return before && before.config !== run.config
      ? [
          {
            firstRunId: run.id,
            before: before.config,
            after: run.config,
            since: startOf(before),
            tookEffectAt: startOf(run),
          },
        ]
      : [];
  });

const runsOn = (runs: readonly Run[], firstRunId: string): readonly Run[] => {
  const later = runs.slice(runs.findIndex((each) => each.id === firstRunId));
  const next = later.findIndex((each) => each.config !== later[0]?.config);

  return next < 0 ? later : later.slice(0, next);
};

const inOrder = ({ arrival }: Plan): boolean =>
  arrival.every(
    ({ run }, index) =>
      index === 0 || (arrival[index - 1]?.run.at ?? 0) < run.at,
  );

const reached = ({
  runs,
  arrival,
}: Plan): readonly (typeof STATES)[number][] => {
  const endsAt = (id: string): number =>
    arrival.findIndex(({ run }) => run.id === id);
  const changes = changesIn(runs);
  const entered: Record<(typeof STATES)[number], boolean> = {
    'a first run on a config ends before the run before it': runs.some(
      (run, index) => {
        const before = itemAt(runs, index - 1);

        return (
          before !== undefined &&
          before.config !== run.config &&
          endsAt(run.id) < endsAt(before.id)
        );
      },
    ),
    'a config comes back': changes.some(({ after }, index) =>
      changes.slice(0, index + 1).some(({ before }) => before === after),
    ),
    'a run ends while another is being recorded': arrival
      .slice(0, -1)
      .some(({ wait }) => wait === 0),
  };

  return STATES.filter((state) => entered[state]);
};

const histories: GeneratedHistories<History> = {
  arbitrary: fc.record({
    known: fc.boolean(),
    segments: fc.array(
      fc.record({
        runs: fc.integer({ min: 1, max: 4 }),
        step: fc.integer({ min: 1, max: 2 }),
      }),
      { minLength: 2, maxLength: 4 },
    ),
    endings: fc.array(
      fc.record({ rank: fc.nat({ max: 20 }), wait: fc.nat({ max: 6 }) }),
      { maxLength: 16 },
    ),
  }),
  states: STATES,
  runs: 200,
  fixedSeeds: [20261222],
  constructed: [
    {
      name: 'every run ends in reverse, all at once, and the first config comes back',
      enters: STATES,
      build: ({ known }) => ({
        known,
        segments: [
          { runs: 2, step: 1 },
          { runs: 2, step: 1 },
          { runs: 2, step: 2 },
        ],
        endings: [6, 5, 4, 3, 2, 1].map((rank) => ({ rank, wait: 0 })),
      }),
    },
    {
      name: 'every run ends in order, one at a time',
      enters: ['a config comes back'],
      build: ({ known }) => ({
        known,
        segments: [
          { runs: 2, step: 1 },
          { runs: 3, step: 1 },
          { runs: 2, step: 2 },
          { runs: 4, step: 2 },
        ],
        endings: Array.from({ length: 11 }, (_, rank) => ({ rank, wait: 6 })),
      }),
    },
  ],
};

oracleProperty({
  id: 'config-change-outcomes',
  law: {
    statement:
      'Insights opens exactly one outcome per config change of a station, from the config just before it, whatever order its runs end in and however many end at the same time. It names the pull request that proposed the config, or else the commit applied between the last run before and the first run on it. Runs that end in order are all measured, and the outcome closes once the next change takes effect.',
    authority:
      "The generated tests this replaces, in config-change-outcomes.property.spec.ts until then: 'opens exactly one outcome per config change when the first runs end at the same time', 'opens exactly one outcome per config change, from the config just before it, when runs end in any order'. config-change-outcomes.service.spec.ts: 'closes an outcome as superseded with its partial numbers when a newer config change takes effect'.",
    limits:
      'One station, one process: the database race has its own e2e test. Not what the outcome concludes, nor, of runs that end out of order, which commit it names or how many runs it measured.',
  },
  owns: [
    'src/contexts/insights/application/services/config-change-outcomes.service.ts#ConfigChangeOutcomes.runEnded',
    'src/contexts/insights/application/services/config-change-outcomes.service.ts#ConfigChangeOutcomes.followed',
    'src/contexts/insights/application/services/config-change-outcomes.service.ts#ConfigChangeOutcomes.changed',
    'src/contexts/insights/application/services/config-change-outcomes.service.ts#ConfigChangeOutcomes.configRunBefore',
    'src/contexts/insights/application/services/config-change-outcomes.service.ts#ConfigChangeOutcomes.laterStartOf',
    'src/contexts/insights/application/services/config-change-outcomes.service.ts#ConfigChangeOutcomes.open',
  ],
  histories,
  resolve,
  model: (plan) => {
    const { known, runs } = plan;

    return changesIn(runs).map(
      ({ firstRunId, before, after, since, tookEffectAt }) => {
        const measured = runsOn(runs, firstRunId);
        const isLast =
          measured[measured.length - 1] === itemAt(runs, runs.length - 1);

        return {
          firstRunId,
          before,
          after,
          tookEffectAt: tookEffectAt.toISOString(),
          station: 'ws_1 team_1 line_1 station_1',
          pullRequest: after === PROPOSED ? PULL_REQUEST.value : null,
          commit:
            after === PROPOSED
              ? null
              : known || inOrder(plan)
                ? `${since.toISOString()} to ${tookEffectAt.toISOString()}`
                : 'some',
          measured: inOrder(plan) ? measured.length : 'some',
          window: inOrder(plan)
            ? isLast
              ? 'collecting'
              : `superseded at ${NOW.toISOString()}`
            : 'some',
        };
      },
    );
  },
  reached,
  driver: noting(async (plan, observe) => {
    const { known, runs, arrival } = plan;
    const windows: string[] = [];
    const { records, ended, outcomes, pullRequests } = configChangeOutcomesOf({
      locks: new ConfigChangeOutcomeLocksInMemory(),
      // The commit says which window it was looked for in.
      commits: {
        appliedWithin: async ({ stationId, after, upTo }) => {
          windows.push(
            stationId.value === 'station_1'
              ? `${after.toISOString()} to ${upTo.toISOString()}`
              : 'elsewhere',
          );

          return SourceCommit.of({
            repository: 'acme/config',
            sha: String(windows.length).padStart(40, '0'),
          });
        },
      },
      now: NOW,
    });
    const windowOf = (commit: SourceCommit | null): string | null =>
      commit && (windows[Number(commit.sha) - 1] ?? 'none');

    pullRequests.opened({
      configPullRequestId: 'config_pr_1',
      workspaceId: WORKSPACE,
      teamId: TEAM,
      stationId: StationId.of('station_1'),
      fingerprint: PROPOSED,
      url: PULL_REQUEST,
      openedAt: new Date(START),
    });

    const recordOf = (run: Run) => {
      const startedAt = startOf(run);
      const record = endedRecord(run.id, {
        taskId: `task_${run.id}`,
        fingerprint: run.config,
        startedAt,
        endedAt: new Date(startedAt.getTime() + 30_000),
      });

      // A run counts for its outcome once it has a verdict. Out of order they get none, as an outcome that closed
      // never moves to an earlier run.
      return inOrder(plan)
        ? record.recordAction(
            PersonAction.of(
              'accepted',
              new Date(startedAt.getTime() + 40_000),
              UserId.of('user_ada'),
            ),
          )
        : record;
    };
    const endings: Promise<void>[] = [];

    for (const run of known ? runs : []) {
      await records.add(recordOf(run));
    }

    for (const { run, wait } of arrival) {
      if (!known) {
        await records.add(recordOf(run));
      }

      endings.push(ended(recordOf(run)));

      for (let turn = 0; turn < wait; turn++) {
        await Promise.resolve();
      }
    }

    await Promise.all(endings);
    observe(
      'outcomes',
      [...outcomes.stored.values()]
        .map(({ change, station, link, collected, window, stage }) => ({
          firstRunId: change.firstRunId.value,
          before: change.before,
          after: change.after,
          tookEffectAt: change.tookEffectAt.toISOString(),
          station: [
            station.workspaceId,
            station.teamId,
            station.lineId,
            station.stationId,
          ]
            .map((each) => each.value)
            .join(' '),
          pullRequest: link.pullRequest?.value ?? null,
          commit:
            link.commit === null || known || inOrder(plan)
              ? windowOf(link.commit)
              : 'some',
          measured: inOrder(plan) ? collected : 'some',
          window: !inOrder(plan)
            ? 'some'
            : stage.kind === 'collecting'
              ? window
              : `${window} at ${stage.at.toISOString()}`,
        }))
        .sort((one, other) => (one.firstRunId < other.firstRunId ? -1 : 1)),
    );
  }),
  check: (_plan, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'outcomes',
      'one per change',
      seen(observations, 'outcomes'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: {
        constructed:
          'every run ends in reverse, all at once, and the first config comes back',
      },
      corrupt: saying('error', 'TypeError'),
    },
    {
      name: 'a change is missed',
      law: 'one per change',
      history: {
        constructed:
          'every run ends in reverse, all at once, and the first config comes back',
      },
      corrupt: saying('outcomes', []),
    },
  ],
});
