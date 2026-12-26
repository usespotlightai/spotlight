import type {
  LinesPort,
  MaintainedLine,
} from '@maintenance/application/ports/lines.port';
// Which station search a pattern follows, while its corrections move between two stations.
//
//   asked at A; most mistakes move to B; the search at A merges its change         // → being fixed, judged on the runs of A
//   asked at A, ended there; asked at B, refused; the search at A looks again      // → searched at A
//   asked at A; its corrections turn out to be about B; the search at A merges     // → with the team
import type { PullRequestMergesPort } from '@maintenance/application/ports/pull-request-merges.port';
import type {
  RoutesPort,
  SearchProgress,
} from '@maintenance/application/ports/routes.port';
import type { RunCountsPort } from '@maintenance/application/ports/run-counts.port';
import type { StationRunsPort } from '@maintenance/application/ports/station-runs.port';
import { FollowThrough } from '@maintenance/application/services/follow-through.service';
import { PatternFiling } from '@maintenance/application/services/pattern-filing.service';
import { StationConfigChecks } from '@maintenance/application/services/station-config-checks.service';
import {
  Pattern,
  type PatternMember,
} from '@maintenance/domain/aggregates/pattern.aggregate';
import { memberOf } from '@maintenance/domain/aggregates/pattern.fake-spec';
import { SearchRefusedError } from '@maintenance/domain/exceptions/search-refused.error';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { entriesApart } from '@shared-kernel/application/services/entries-apart.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;
const FOUND_AT = new Date('2026-11-01T10:00:00.000Z');
const WORKSPACE = WorkspaceId.of('ws_1');
const LINE = LineId.of('line_1');
const CHANGE = PullRequestUrl.of('https://github.com/acme/config/pull/1');

type Station = 'A' | 'B';

const STATIONS = {
  A: StationId.of('station_a'),
  B: StationId.of('station_b'),
} as const;
const STATION_NAMES = ['A', 'B'] as const satisfies readonly Station[];
// Told apart by how much they run.
const RUNS_A_DAY = { A: 10, B: 3 } as const;

const other = (station: Station): Station => (station === 'A' ? 'B' : 'A');
const stationOf = (id: StationId): Station =>
  id.equals(STATIONS.A) ? 'A' : 'B';

type Status =
  | 'searching'
  | 'ended'
  | 'waiting'
  | 'open'
  | 'closed'
  | 'merged'
  | 'reverted';

// What the last search asked for can come to, and from where.
const SEARCH = {
  'it finds nothing': { from: ['searching', 'waiting'], to: 'ended' },
  'it looks again': { from: ['ended'], to: 'waiting' },
  'it proposes a change': { from: ['searching', 'waiting'], to: 'open' },
  'its change is closed': { from: ['open'], to: 'closed' },
  'its change merges': { from: ['searching', 'waiting', 'open'], to: 'merged' },
  'its change is reverted': { from: ['merged'], to: 'reverted' },
} as const satisfies Record<
  string,
  { readonly from: readonly Status[]; readonly to: Status }
>;
const SEARCH_STEPS = [
  'it finds nothing',
  'it looks again',
  'it proposes a change',
  'its change is closed',
  'its change merges',
  'its change is reverted',
] as const satisfies readonly (keyof typeof SEARCH)[];

const ASKED = {
  asked: { taken: true, moves: false },
  'asked, and most mistakes move meanwhile': { taken: true, moves: true },
  'asked and refused': { taken: false, moves: false },
  'asked and refused, and most mistakes move meanwhile': {
    taken: false,
    moves: true,
  },
} as const;
const ASKED_STEPS = [
  'asked',
  'asked, and most mistakes move meanwhile',
  'asked and refused',
  'asked and refused, and most mistakes move meanwhile',
] as const satisfies readonly (keyof typeof ASKED)[];

type SearchStep = (typeof SEARCH_STEPS)[number];
type AskedStep = (typeof ASKED_STEPS)[number];
type Step =
  | SearchStep
  | AskedStep
  | 'most mistakes move'
  | 'its corrections turn out to be about the other station'
  | 'its fix does not hold'
  | 'heard';

const isSearch = (step: Step): step is SearchStep => step in SEARCH;
const isAsked = (step: Step): step is AskedStep => step in ASKED;

// The last search at each station, and where the last one of all was asked for.
interface Searches {
  readonly at: Readonly<Partial<Record<Station, Status>>>;
  readonly last: Station | null;
}

const NO_SEARCH: Searches = { at: {}, last: null };

const stepsOn = (searches: Searches, step: SearchStep): Searches => {
  const { last } = searches;
  const status = last && searches.at[last];
  const from: readonly Status[] = SEARCH[step].from;

  return last && status && from.includes(status)
    ? { ...searches, at: { ...searches.at, [last]: SEARCH[step].to } }
    : searches;
};

const takenAt = (searches: Searches, station: Station): Searches => ({
  at: { ...searches.at, [station]: 'searching' },
  last: station,
});

// Every history of up to that many steps more, without a search step or a second hearing that can do nothing.
const grown = (
  steps: readonly Step[],
  status: Status,
  most: number,
): readonly (readonly Step[])[] => {
  const before = steps[steps.length - 1];
  const next = (step: Step, to = status) =>
    grown([...steps, step], to, most - 1);

  return most === 0
    ? [steps]
    : [
        steps,
        ...SEARCH_STEPS.flatMap((step) => {
          const from: readonly Status[] = SEARCH[step].from;

          return from.includes(status) ? next(step, SEARCH[step].to) : [];
        }),
        ...(before === 'heard' ||
        before === 'its fix does not hold' ||
        before === 'its corrections turn out to be about the other station'
          ? ASKED_STEPS.flatMap((step) =>
              next(step, ASKED[step].taken ? 'searching' : status),
            )
          : []),
        ...(before === 'heard' && status === 'merged'
          ? next('its fix does not hold')
          : []),
        ...(before === 'heard' ? [] : next('heard')),
        ...(before === 'most mistakes move' ? [] : next('most mistakes move')),
        ...next('its corrections turn out to be about the other station'),
      ];
};

const HISTORIES: readonly (readonly Step[])[] = [
  'asked' as const,
  'asked, and most mistakes move meanwhile' as const,
].flatMap((first) => grown([first], 'searching', 5));

const progressOf = (
  status: Status | undefined,
  mergedAt: Date,
): SearchProgress => {
  switch (status) {
    case undefined:
      return { state: 'gone' };
    case 'searching':
      return { state: 'searching' };
    case 'waiting':
      return { state: 'waiting', reason: 'Waiting for more tasks' };
    case 'ended':
      return {
        state: 'ended',
        reason: 'No change was better',
        waitsFor: 'team',
        comparedOn: null,
        handOver: null,
      };
    case 'open':
      return { state: 'proposed', pullRequest: { state: 'open', url: CHANGE } };
    case 'closed':
      return {
        state: 'proposed',
        pullRequest: { state: 'closed', reason: 'A person closed it' },
      };
    case 'merged':
    case 'reverted':
      return {
        state: 'proposed',
        pullRequest: {
          state: 'merged',
          url: CHANGE,
          repository: 'acme/config',
          path: 'line/prompt.md',
          mergedAt,
          basedOn: null,
          fingerprint: 'config_fix',
          appliedAt: mergedAt,
          revert:
            status === 'reverted'
              ? { at: mergedAt, by: null, reason: 'It broke' }
              : null,
        },
      };
  }
};

const mistakesAt = (
  station: Station,
  count: number,
  name: string,
  on: Date,
): readonly PatternMember[] =>
  Array.from({ length: count }, (_, nth) => ({
    ...memberOf(`${name}_${nth}`, `task_${name}_${nth}`, on),
    stationId: STATIONS[station],
  }));

const withMistakes = (
  pattern: Pattern,
  members: readonly PatternMember[],
): Pattern =>
  members.reduce((found, each) => found.joined(each, true), pattern);

const found = (): Pattern =>
  withMistakes(
    Pattern.ofCorrection({
      id: PatternId.of('pattern_1'),
      workspaceId: WORKSPACE,
      teamId: TeamId.of('team_1'),
      lineId: LINE,
      key: 'null-checks',
      summary: 'Agents leave out the null checks',
      type: 'station',
      member: {
        ...memberOf('first', 'task_first', FOUND_AT),
        stationId: STATIONS.A,
      },
      surfaces: true,
    }),
    mistakesAt('A', 2, 'next', FOUND_AT),
  );

const countAt = (pattern: Pattern, station: Station): number =>
  pattern.members.filter((each) => each.stationId.equals(STATIONS[station]))
    .length;

// New corrections, until the station that had fewer has the most.
const moved = (pattern: Pattern, name: string, now: Date): Pattern => {
  const [a, b] = [countAt(pattern, 'A'), countAt(pattern, 'B')];

  return withMistakes(
    pattern,
    a > b
      ? mistakesAt('B', a - b + 1, name, now)
      : mistakesAt('A', b - a + 1, name, now),
  );
};

// As many of the corrections as it takes turn out to be about the station that had fewer.
const reattributed = (pattern: Pattern, now: Date): Pattern => {
  const [a, b] = [countAt(pattern, 'A'), countAt(pattern, 'B')];
  const from = STATIONS[a > b ? 'A' : 'B'];

  return pattern.reattributed(
    new Map(
      pattern.members
        .filter((each) => each.stationId.equals(from))
        .slice(0, Math.floor(Math.abs(a - b) / 2) + 1)
        .map((each) => [each.correctionId.value, STATIONS[a > b ? 'B' : 'A']]),
    ),
    (each) => stationOf(each),
    now,
  );
};

oracleProperty({
  id: 'maintenance-searched-station',
  law: {
    statement:
      'A pattern asks its search at the station that made most of its mistakes then, and follows it there until that search’s own end, wherever most of its corrections move meanwhile. It is being fixed once the search’s change merged: the config is then checked, and the verdict counts runs, at that station. It is back with the team once the search ended without a change, or its change was closed or reverted, and with the search again when that one looks again, also after a station refused another search for it. Only when corrections made before turn out to be about the other station, and that moves most of them away from its search, does it leave a search whose change has not merged yet: it then follows no search but one it asked for earlier at that other station, and not for a change that merged there before it left. A pattern whose fix did not hold is back with the team, and is not fixed by that change again.',
    authority:
      "pattern.aggregate.spec.ts: 'moves its corrections to the station that made the mistake, and leaves a search at the station they no longer point to (R8-22)', 'takes a change that merged at or before a search ended for one it knew, and follows only a later one' and 'keeps the station its search was asked for at, wherever its corrections move, until it leaves that search'. follow-through.service.spec.ts: 'follows it again there when it looks again'. Pattern.claimReleased: 'the station of its search before this claim, which its end and its change still belong to'.",
    limits:
      'One pattern of corrections, which asks for its own searches when a person files it: one that goes with another’s search, or is left out of it as its corrections moved, is in the unit tests of filing. The verdict is looked at only once, four weeks after the merge, on a change the station took as it merged; which verdict it is does not matter here. A search asked for again at a station replaces the one before there, and only the last one asked for of all goes on, so none of a station the pattern left does; one left is not withdrawn here. A change that merged at the other station before the pattern left its search, but that Spotlight had not heard of, is passed over too. How a fix does not hold is a verdict given to the pattern. A pattern from before Spotlight kept the station is in unit tests: when its corrections’ station does not know the search, Spotlight asks its other ones. It does not for an ended search that does not say what it compared on, as the pattern may have left that one, so such a search that looks again at another station stays unfollowed. A filing cut off by a crash is not here: until the pattern is filed again it has the station of that filing, and its change waits for a verdict; when that next filing is refused, Spotlight asks its stations again for the search that proposed the change, or for one whose end says what it compared on.',
  },
  owns: [
    'src/contexts/maintenance/application/services/follow-through.service.ts#FollowThrough.searchFollowed',
    'src/contexts/maintenance/application/services/follow-through.service.ts#FollowThrough.searchLookedAgain',
    'src/contexts/maintenance/application/services/follow-through.service.ts#FollowThrough.pullRequestFollowed',
    'src/contexts/maintenance/application/services/follow-through.service.ts#FollowThrough.changeJudged',
    'src/contexts/maintenance/application/services/pattern-filing.service.ts#PatternFiling.filedToSearch',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.claimedForSearch',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.claimReleased',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.filedToSearch',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.searchResumed',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.reattributed',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.fixedStation',
  ],
  histories: HISTORIES,
  label: (steps) => steps.join('; '),
  resolve: (steps: readonly Step[]) => steps,
  model: (steps) => {
    let searches = NO_SEARCH;
    let main: Station = 'A';
    let state = 'with the team';
    // The station of the search it follows, also once that ended.
    let follows: Station | null = null;
    // When it left a search, until it goes to one again, and when the last change merged at each station.
    let leftOn: number | null = null;
    const mergedOn: Partial<Record<Station, number>> = {};
    const askedAt: Station[] = [];

    const heard = () => {
      const status = follows && searches.at[follows];
      const change =
        follows && (status === 'merged' || status === 'reverted')
          ? (mergedOn[follows] ?? null)
          : null;

      if (leftOn !== null && change !== null && change <= leftOn) {
        return;
      }
      if (status === 'reverted') {
        state = 'with the team';
        follows = null;
      } else if (status === 'merged') {
        state = 'being fixed';
      } else if (status === 'open' || status === 'waiting') {
        state = 'searched';
      } else if (status === 'ended' || status === 'closed') {
        state = 'with the team';
      }
    };

    for (const [on, step] of steps.entries()) {
      if (isSearch(step)) {
        const before = searches;

        searches = stepsOn(before, step);

        // A change merges once.
        if (
          step === 'its change merges' &&
          searches !== before &&
          searches.last
        ) {
          mergedOn[searches.last] = on;
        }
      } else if (isAsked(step)) {
        if (state === 'with the team') {
          const station: Station = main;

          askedAt.push(station);
          main = ASKED[step].moves ? other(main) : main;

          if (ASKED[step].taken) {
            searches = takenAt(searches, station);
            state = 'searched';
            follows = station;
            leftOn = null;
          }
        }
      } else if (step === 'most mistakes move') {
        main = other(main);
      } else if (step === 'heard') {
        heard();
      } else if (step === 'its fix does not hold') {
        if (state === 'being fixed') {
          state = 'with the team';
          follows = null;
        }
      } else if (state !== 'being fixed') {
        main = other(main);

        if (state === 'searched' && main !== follows) {
          state = 'with the team';
          follows = main;
          leftOn = on;
        }
      }
    }

    heard();

    return {
      state,
      askedAt: askedAt.join(', '),
      configChecked: state === 'being fixed' ? follows : null,
      judgedOnRunsOf: state === 'being fixed' ? follows : null,
    };
  },
  driver: noting(async (steps, observe) => {
    let now = FOUND_AT;
    let pattern = found();
    let searches = NO_SEARCH;
    let asking: AskedStep = 'asked';
    const askedAt: Station[] = [];
    const configsReadAt = new Set<Station>();
    const merges: { readonly at: Date; readonly station: Station }[] = [];
    const clock = { now: () => now, sleep: async () => {} };
    const transaction = {
      inTransaction: <T,>(work: () => Promise<T>) => work(),
    };
    const lines = partial<LinesPort>({
      line: async () => partial<MaintainedLine>({ id: LINE, source: null }),
      all: async () => [],
    });
    const patterns = partial<PatternRepository>({
      find: async () => pattern,
      ofLineLocked: async () => [pattern],
      fixing: async () => (pattern.state === 'fixing' ? [pattern] : []),
      resolvedBySearch: async () =>
        pattern.state === 'resolved' ? [pattern] : [],
      afterEndedSearches: async () =>
        pattern.state === 'surfaced' && pattern.searchEnd !== null
          ? [pattern]
          : [],
      awaitingChangeVerdict: async () =>
        pattern.searchFix?.verdict === null ? [pattern] : [],
      filedToTasks: async () => [],
      resolvedThoughReverted: async () => [],
      waitingAfterReverts: async () => [],
      closedInTasks: async () => [],
      save: async (saved) => {
        pattern = saved;
      },
    });
    const corrections = partial<CorrectionRepository>({ find: async () => [] });
    const routes = partial<RoutesPort>({
      progress: async (ask) => {
        const station = stationOf(ask.stationId);
        const there = merges.filter((each) => each.station === station);

        return progressOf(
          searches.at[station],
          there[there.length - 1]?.at ?? now,
        );
      },
      search: async (route) => {
        const station = stationOf(route.stationId);

        askedAt.push(station);
        pattern = ASKED[asking].moves
          ? moved(pattern, `asked_${askedAt.length}`, now)
          : pattern;

        if (!ASKED[asking].taken) {
          return { outcome: 'refused', reason: 'Not now', retryAt: now };
        }

        searches = takenAt(searches, station);
        configsReadAt.clear();

        return { outcome: 'requested' };
      },
      withdraw: async () => {},
    });
    const filing = new PatternFiling(
      patterns,
      corrections,
      lines,
      partial({}),
      routes,
      partial({}),
      partial({}),
      clock,
      transaction,
    );
    const following = new FollowThrough(
      patterns,
      corrections,
      partial({}),
      partial({}),
      routes,
      new StationConfigChecks(
        lines,
        partial({}),
        partial<StationRunsPort>({
          between: async ({ stationId }) => {
            configsReadAt.add(stationOf(stationId));

            return [];
          },
        }),
        partial({}),
        partial({}),
        partial<LoggerPort>({ info: () => {} }),
      ),
      lines,
      partial({}),
      partial<RunCountsPort>({
        atStation: async (stationId, windows) =>
          windows.map(
            ({ from, to }) =>
              (Math.max(0, to.getTime() - from.getTime()) / DAY_MS) *
              RUNS_A_DAY[stationOf(stationId)],
          ),
      }),
      partial({}),
      partial({}),
      clock,
      transaction,
      partial({}),
      entriesApart(() => new Date()).apart,
      partial<PullRequestMergesPort>({ mergedAt: async () => new Map() }),
    );

    for (const step of steps) {
      now = new Date(now.getTime() + HOUR_MS);

      if (isSearch(step)) {
        const before = searches;

        searches = stepsOn(before, step);

        if (
          step === 'its change merges' &&
          searches !== before &&
          searches.last
        ) {
          merges.push({ at: now, station: searches.last });
        }
      } else if (isAsked(step)) {
        asking = step;

        if (pattern.state === 'surfaced') {
          await filing
            .file(pattern.id, UserId.of('user_1'))
            .catch((error: unknown) => {
              if (!(error instanceof SearchRefusedError)) {
                throw error;
              }
            });
        }
      } else if (step === 'most mistakes move') {
        pattern = moved(pattern, `at_${now.getTime()}`, now);
      } else if (step === 'heard') {
        await following.processDue();
      } else if (step === 'its fix does not hold') {
        pattern = pattern.changeJudged({
          kind: 'no-effect',
          confidence: 'medium',
          before: null,
          after: null,
          pValue: null,
          at: now,
        });
      } else {
        pattern = reattributed(pattern, now);
      }
    }

    now = new Date(now.getTime() + HOUR_MS);
    await following.processDue();

    const { state, awaitsConfigChange } = pattern;

    now = new Date(now.getTime() + 28 * DAY_MS);
    await following.processDue();

    const runs = pattern.searchFix?.verdict?.after?.runs ?? null;

    observe('pattern', {
      state:
        state === 'fixing'
          ? awaitsConfigChange
            ? 'searched'
            : 'being fixed'
          : state === 'surfaced'
            ? 'with the team'
            : state,
      askedAt: askedAt.join(', '),
      configChecked:
        state === 'fixing' && !awaitsConfigChange
          ? [...configsReadAt].join(', ')
          : null,
      judgedOnRunsOf:
        STATION_NAMES.find((each) => runs === RUNS_A_DAY[each] * 28) ?? runs,
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'pattern',
      'where its own search is',
      seen(observations, 'pattern'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'it lost its search',
      law: 'where its own search is',
      history: { enumerated: 0 },
      corrupt: saying('pattern', {
        state: 'with the team',
        askedAt: 'A',
        configChecked: null,
        judgedOnRunsOf: null,
      }),
    },
  ],
});
