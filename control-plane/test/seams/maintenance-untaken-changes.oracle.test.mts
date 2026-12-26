import type { LinesPort } from '@maintenance/application/ports/lines.port';
// What becomes of a pattern whose merged config change its station takes late or never, over the sweeps that look at it.
//
//   never taken, looked at on days 28 and 32, first run on day 30     // → judged on day 28, back with the team to apply it on day 32
//   the same, taken on day 36, looked at on day 38                    // → with the team, which no longer has to apply it
//   the same, a person reverted it on day 40, looked at on day 42     // → with the team, which knows that
import type { PullRequestMergesPort } from '@maintenance/application/ports/pull-request-merges.port';
import type { RoutesPort } from '@maintenance/application/ports/routes.port';
import type { RunCountsPort } from '@maintenance/application/ports/run-counts.port';
import { FollowThrough } from '@maintenance/application/services/follow-through.service';
import { aSearchedPattern } from '@maintenance/domain/aggregates/pattern.fake-spec';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import { entriesApart } from '@shared-kernel/application/services/entries-apart.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

const DAY_MS = 24 * 60 * 60_000;
const START = Date.parse('2026-09-01T10:00:00.000Z');
const day = (days: number): Date => new Date(START + days * DAY_MS);
const dayOf = (at: Date): number => (at.getTime() - START) / DAY_MS;

const CHANGE = PullRequestUrl.of('https://github.com/acme/config/pull/1');
const REVERT = PullRequestUrl.of('https://github.com/acme/config/pull/2');

// The change merged on day 0.
const WINDOW_DAYS = 28;
const QUIET_DAYS = 30;

const RAN = [null, 10, 20, 30, 35, 45, 60] as const;
const TAKEN = [null, 0, 14, 28, 30, 36, 50, 60] as const;
const REVERTED = [null, 31, 40, 65] as const;
const LOOKED = [27, 28, 32, 38, 42, 52, 70] as const;

interface History {
  // The day of the first run at the station since the merge.
  readonly ran: number | null;
  readonly taken: number | null;
  readonly reverted: number | null;
  readonly looked: readonly number[];
}

// Three or four of the days, in order.
const LOOKS: readonly (readonly number[])[] = LOOKED.reduce<
  readonly (readonly number[])[]
>(
  (found, each) => [...found, ...found.map((looks) => [...looks, each])],
  [[]],
).filter(({ length }) => length === 3 || length === 4);

const HISTORIES: readonly History[] = RAN.flatMap((ran) =>
  TAKEN.flatMap((taken) =>
    REVERTED.flatMap((reverted) =>
      LOOKS.map((looked) => ({ ran, taken, reverted, looked })),
    ),
  ),
);

const by = (on: number | null, now: number): boolean =>
  on !== null && on <= now;

const on = (days: number | null): string =>
  days === null ? 'never' : `on day ${days}`;

oracleProperty({
  id: 'maintenance-untaken-changes',
  law: {
    statement:
      'A pattern whose merged config change Spotlight did not see its station take within four weeks is judged so once, at the first look after them. It goes back to the team, which has to apply the change, at the first look that finds a run at the station since the merge, also when an earlier look found none; until then it stays being fixed. Once the station is seen to take the change after all, the team no longer has to apply it, and a pattern still being fixed resolves 30 days after that. Once a person reverted the change, the pattern is with the team because of that and nothing else, wherever it was. A look that finds nothing new does not save the pattern as it was.',
    authority:
      "follow-through.service.spec.ts: 'goes back to the team with that, not as opened again, when the station ran since the merge', 'stays fixing while the station ran nothing, and goes back once it runs without the change', 'is not saved again by a sweep that finds nothing new', 'no longer asks to apply the change once Spotlight sees the station take it after all', 'says that a person reverted the change, and not to apply it, once they did', 'records a take seen later without judging it, and counts quiet days and corrections from it' and 'is the same when the station took it only after the 28 days'.",
    limits:
      'Nobody corrects a run after the merge, so no verdict that compares the change opens the pattern again; that is in the oracle of fix recurrences, and what such a verdict counts in the oracle of change counts, so only whether the take was seen in time is here. The config of the change is known. No run is at the station at the very moment of a look. Nobody files or dismisses the pattern once it is with the team. Only a pattern of corrections: a change watched for harm is in unit tests.',
  },
  owns: [
    'src/contexts/maintenance/application/services/follow-through.service.ts#FollowThrough.followedThrough',
    'src/contexts/maintenance/application/services/follow-through.service.ts#FollowThrough.untakenLeft',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.changeLeftUntaken',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.configChangeTaken',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.fixReverted',
  ],
  histories: HISTORIES,
  label: ({ ran, taken, reverted, looked }) =>
    `first run ${on(ran)}, taken ${on(taken)}, reverted ${on(reverted)}, looked at on days ${looked.join(', ')}`,
  resolve: (history: History) => history,
  model: ({ ran, taken, reverted, looked }) => {
    let state = 'being fixed';
    let unseen: boolean | null = null;
    let judgedOn: number | null = null;

    for (const now of looked) {
      if (by(reverted, now)) {
        return {
          state: 'reverted',
          unseen: null,
          judgedOn: null,
          needless: 0,
        };
      }

      const known = by(taken, now);

      if (known && state === 'to apply') {
        state = 'applied since';
      }
      if (
        state === 'being fixed' &&
        known &&
        taken !== null &&
        now - taken >= QUIET_DAYS
      ) {
        state = 'resolved';
      }
      if (now >= WINDOW_DAYS) {
        judgedOn ??= now;
        unseen ??= !(known && taken !== null && taken < WINDOW_DAYS);
      }
      if (state === 'being fixed' && unseen && !known && by(ran, now)) {
        state = 'to apply';
      }
    }

    return { state, unseen, judgedOn, needless: 0 };
  },
  driver: noting(async ({ ran, taken, reverted, looked }, observe) => {
    let now = day(0);
    let needless = 0;
    let pattern = aSearchedPattern('pattern_1', day(-1))
      .configChangeMerged({
        pullRequest: CHANGE,
        files: null,
        mergedAt: day(0),
        basedOn: null,
        fingerprint: 'config_fix',
        takenAt: null,
      })
      .stationConfigRead({ before: null, since: [] }, day(0));
    const only = (found: boolean) => (found ? [pattern] : []);
    const following = new FollowThrough(
      partial<PatternRepository>({
        fixing: async () => only(pattern.state === 'fixing'),
        resolvedBySearch: async () => only(pattern.state === 'resolved'),
        afterEndedSearches: async () => only(pattern.searchEnd !== null),
        awaitingChangeVerdict: async () =>
          only(pattern.searchFix?.verdict === null),
        filedToTasks: async () => [],
        resolvedThoughReverted: async () => [],
        waitingAfterReverts: async () => [],
        closedInTasks: async () => [],
        save: async (saved) => {
          needless += saved === pattern ? 1 : 0;
          pattern = saved;
        },
      }),
      partial({}),
      partial({}),
      partial({}),
      partial<RoutesPort>({
        progress: async () => ({
          state: 'proposed',
          pullRequest: {
            state: 'merged',
            url: CHANGE,
            repository: 'acme/config',
            path: 'delivery.tf',
            mergedAt: day(0),
            basedOn: null,
            fingerprint: 'config_fix',
            appliedAt:
              taken !== null && by(taken, dayOf(now)) ? day(taken) : null,
            revert:
              reverted !== null && by(reverted, dayOf(now))
                ? { at: day(reverted), by: REVERT, reason: 'It broke' }
                : null,
          },
        }),
      }),
      partial({}),
      partial<LinesPort>({ all: async () => [] }),
      partial({}),
      partial<RunCountsPort>({
        // A run a day, up to the merge and again from the first one after it.
        atStation: async (_station, windows) =>
          windows.map(({ from, to }) =>
            Math.ceil(
              Math.max(0, Math.min(0, dayOf(to)) - dayOf(from)) +
                (ran === null
                  ? 0
                  : Math.max(0, dayOf(to) - Math.max(ran, dayOf(from)))),
            ),
          ),
      }),
      partial({}),
      partial({}),
      { now: () => now, sleep: async () => {} },
      { inTransaction: (work) => work() },
      partial({}),
      entriesApart(() => new Date()).apart,
      partial<PullRequestMergesPort>({ mergedAt: async () => new Map() }),
    );

    for (const each of looked) {
      now = day(each);
      await following.processDue();
    }

    const { state, searchEnd, fixRevert, searchFix } = pattern;
    const verdict = searchFix?.verdict ?? null;
    const waits =
      searchEnd?.waitsFor === 'apply' ? 'to apply' : 'applied since';

    observe('pattern', {
      state:
        state === 'fixing'
          ? 'being fixed'
          : state !== 'surfaced'
            ? state
            : searchEnd !== null
              ? waits
              : fixRevert === null
                ? 'with the team'
                : 'reverted',
      unseen: verdict && verdict.take === 'not-seen',
      judgedOn: verdict && dayOf(verdict.at),
      needless,
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'pattern',
      'back with the team once its station ran without the change',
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
      name: 'it goes back for nothing',
      law: 'back with the team once its station ran without the change',
      history: { enumerated: 0 },
      corrupt: saying('pattern', {
        state: 'to apply',
        unseen: true,
        judgedOn: 28,
        needless: 0,
      }),
    },
  ],
});
