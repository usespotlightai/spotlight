// A station searches by itself once its period or an alert calls for it, and a start that came to nothing leaves its timetable as it was.
//
//   it starts, the line changes, the start fails   // → it starts again at once, not a week later
//   an alert, a change rejected                    // → it starts when three days passed since the rejection
import {
  FakeSuppliers,
  InMemoryReplays,
  QUIET,
  stepsFor,
  TRANSACTION,
} from '@replays/application/services/replays.fake-spec';
import { SearchSchedules } from '@replays/application/services/search-schedules.service';
import type { StationConfigs } from '@replays/application/services/station-configs.service';
import {
  type SearchStepKey,
  StationSearchSchedule,
} from '@replays/domain/aggregates/station-search-schedule.aggregate';
import { ConfigPullRequestClosed } from '@replays/domain/events/config-pull-request-closed.event';
import {
  FINGERPRINT,
  LIVE_FINGERPRINT,
  NOW,
  STATION,
} from '@replays/domain/replays.fake-spec';
import { dueVerdict } from '@replays/domain/services/search-schedule';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { SearchPolicy } from '@replays/domain/value-objects/search-policy.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

const EVENTS = [
  'an alert fires',
  'the line changes',
  'searches are turned off',
  'searches are turned on',
  'a person rejects a change',
  'a person asks for a search',
  'the last start comes to nothing',
  'a minute passes',
  'two days pass',
  'five days pass',
] as const;

type Event = (typeof EVENTS)[number];

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

const PERIOD = 7 * DAY;
const COOLDOWN = 3 * DAY;

const PASSING: Partial<Record<Event, number>> = {
  'a minute passes': MINUTE,
  'two days pass': 2 * DAY,
  'five days pass': 5 * DAY,
};

const policyOf = (enabled: boolean): SearchPolicy =>
  SearchPolicy.of({
    enabled,
    monthlyCeiling: 50,
    currency: 'USD',
    ceiling: 10,
    periodMilliseconds: PERIOD,
    onAlert: true,
    cooldownMilliseconds: COOLDOWN,
    agent: null,
    iterations: 1,
    repeats: null,
    objective: null,
    requestsPerDay: 9,
  });

// The minutes since the first look at which the station started a search by itself.
type Starts = readonly number[];

oracleProperty({
  id: 'search-timetable',
  law: {
    statement:
      'With its searches on, a station starts one by itself as soon as it may, and never earlier: a period after its last, or for an alert that fired since, and in either case only once the cooldown since its last search and since the last change a person rejected is over. A start that came to nothing counts for none of this: the station starts again at once if it may, whatever happened meanwhile. A search a person asks for moves nothing. While searches are off, none starts.',
    authority:
      "station-search-schedule.aggregate.spec.ts: 'restores what a start replaced while nothing else changed it', 'keeps an alert and a skip that came after a start it withdraws', 'refuses a start inside the cooldown of the last one', 'restarts the cooldown when a config is rejected, and remembers each rejected config once', 'keeps the first alert and looks at once when one fires' and 'leaves the automatic schedule as it is for a requested start, but counts its searched tasks'. search-schedule.spec.ts: 'waits until the period ends after the last start' and 'waits a day at a station whose policy is off or missing, with no skip'. That a start that came to nothing never delays the next one past its time is the code’s own rule, at stepWithdrawn, read for every order of events.",
    limits:
      'One station that takes alerts, with a period of a week and a cooldown of three days, which never change. Its set, its judge, its month and open pull requests never hold a search back, and a search ends as soon as it runs. A start that is not known to have come to nothing when days pass became a search, so no two starts are unsettled at once. The look is taken whenever the schedule is due, with the steps of AutoSearches.',
  },
  owns: [
    'src/contexts/replays/domain/aggregates/station-search-schedule.aggregate.ts#StationSearchSchedule.started',
    'src/contexts/replays/domain/aggregates/station-search-schedule.aggregate.ts#StationSearchSchedule.stepConfirmed',
    'src/contexts/replays/domain/aggregates/station-search-schedule.aggregate.ts#StationSearchSchedule.stepWithdrawn',
    'src/contexts/replays/domain/aggregates/station-search-schedule.aggregate.ts#StationSearchSchedule.alerted',
    'src/contexts/replays/domain/aggregates/station-search-schedule.aggregate.ts#StationSearchSchedule.configRejected',
    'src/contexts/replays/domain/services/search-schedule.ts#dueVerdict',
    'src/contexts/replays/application/services/search-schedules.service.ts#SearchSchedules.alerted',
    'src/contexts/replays/application/services/search-schedules.service.ts#SearchSchedules.lineChanged',
    'src/contexts/replays/application/services/search-schedules.service.ts#SearchSchedules.rejected',
    'src/contexts/replays/application/services/pending-search-steps.service.ts#PendingSearchSteps.abandoned',
    'src/contexts/replays/application/services/pending-search-steps.service.ts#PendingSearchSteps.confirmed',
  ],
  histories: sequences(EVENTS, 4),
  label: (history) => history.join(', then ') || 'nothing happens',
  model: (history): Starts => {
    const starts: number[] = [];
    let now = 0;
    let on = true;
    let last: number | null = null;
    let rejected: number | null = null;
    let alert = false;
    // What the last start took, while it may still come to nothing.
    let unsettled: readonly {
      readonly last: number | null;
      readonly alert: boolean;
    }[] = [];

    const startsUpTo = (end: number): void => {
      while (on) {
        const cooled = Math.max(last ?? -COOLDOWN, rejected ?? -COOLDOWN);
        const called = alert || last === null ? 0 : last + PERIOD;
        const next = Math.max(now, called, cooled + COOLDOWN);

        if (next > end) {
          break;
        }

        now = next;
        starts.push(now / MINUTE);
        unsettled = [{ last, alert }];
        last = now;
        alert = false;
      }
      now = end;
    };

    startsUpTo(0);

    for (const event of history) {
      const passing = PASSING[event];

      if (passing !== undefined) {
        startsUpTo(now + passing);
        if (passing > MINUTE) {
          unsettled = [];
        }
        continue;
      }

      if (event === 'an alert fires') {
        alert = true;
      } else if (event === 'searches are turned off') {
        on = false;
      } else if (event === 'searches are turned on') {
        on = true;
      } else if (event === 'a person rejects a change') {
        rejected = now;
      } else if (event === 'the last start comes to nothing') {
        for (const before of unsettled) {
          last = before.last;
          alert = alert || before.alert;
        }
        unsettled = [];
      }
      startsUpTo(now);
    }

    return starts;
  },
  driver: noting(async (history: readonly Event[], observe) => {
    const memory = new InMemoryReplays();
    const { stationId, lineId } = STATION;
    const starts: number[] = [];
    let now = NOW;
    let policy = policyOf(true);
    let searches = 0;
    // Unsettled starts, of which there is one at most.
    const unsettled: SearchStepKey[] = [];

    const clock = { now: () => now, sleep: async () => {} };
    const steps = stepsFor(memory, new FakeSuppliers(), clock);
    const schedules = new SearchSchedules(
      memory.scheduleRepository,
      memory.searchRepository,
      partial<StationConfigs>({ live: async () => null }),
      TRANSACTION,
      clock,
      QUIET,
    );
    const schedule = (): StationSearchSchedule => {
      const found = memory.schedules.get(stationId.value);

      if (!found) {
        throw new Error('The schedule is gone');
      }

      return found;
    };

    const started = async (
      request: CandidateId | null,
    ): Promise<SearchStepKey> => {
      searches += 1;

      const searchId = SearchId.of(`search_${searches}`);
      const task = TaskId.of('task_1');

      await memory.scheduleRepository.save(
        schedule().started({
          searchId,
          request,
          candidates: [],
          searched: [task],
          inSet: [task],
          at: now,
          cooldownMilliseconds: COOLDOWN,
          requestsPerDay: policy.requestsPerDay,
        }),
      );

      return { kind: 'start', searchId, request: null };
    };

    const settled = async (): Promise<void> => {
      for (const each of unsettled.splice(0)) {
        await steps.confirmed(stationId, each);
      }
    };

    const looked = async (): Promise<void> => {
      while (schedule().isDue(now)) {
        const due = schedule();
        const verdict = dueVerdict({
          policy,
          lastStartedAt: due.lastStartedAt,
          cooldownFrom: due.cooldownFrom,
          alertPendingSince: due.alertPendingSince,
          now,
          busy: false,
          crowded: false,
          pullRequestOpen: false,
        });

        if (verdict.kind === 'wait') {
          await memory.scheduleRepository.save(
            due.postponed(verdict.checkAfter),
          );
        } else if (verdict.kind === 'skip') {
          await memory.scheduleRepository.save(
            due.skipped(verdict.reason, now, verdict.checkAfter),
          );
        } else {
          starts.push((now.getTime() - NOW.getTime()) / MINUTE);
          await settled();
          unsettled.push(await started(null));
        }
      }
    };

    const passed = async (time: number): Promise<void> => {
      const end = new Date(now.getTime() + time);

      while (schedule().checkAfter <= end) {
        const { checkAfter } = schedule();

        now = checkAfter > now ? checkAfter : now;
        await looked();
      }
      now = end;
    };

    await memory.scheduleRepository.add(
      StationSearchSchedule.create({
        station: STATION,
        setId: ReplaySetId.of('set_1'),
        at: NOW,
      }),
    );
    await looked();

    for (const event of history) {
      switch (event) {
        case 'an alert fires':
          await schedules.alerted(stationId);
          break;
        case 'searches are turned off':
        case 'searches are turned on':
          policy = policyOf(event === 'searches are turned on');
          await schedules.lineChanged(lineId);
          break;
        case 'the line changes':
          await schedules.lineChanged(lineId);
          break;
        case 'a person rejects a change':
          await schedules.rejected(
            new ConfigPullRequestClosed(
              ConfigPullRequestId.of('pr_1'),
              STATION.workspaceId,
              STATION.teamId,
              stationId,
              'by-person',
              LIVE_FINGERPRINT,
              FINGERPRINT,
              now,
            ),
          );
          break;
        case 'a person asks for a search':
          await steps.confirmed(
            stationId,
            await started(CandidateId.of(`asked_${searches}`)),
          );
          break;
        case 'the last start comes to nothing':
          for (const each of unsettled.splice(0)) {
            await steps.abandoned(stationId, each, []);
          }
          break;
        case 'a minute passes':
          break;
        case 'two days pass':
        case 'five days pass':
          await settled();
          break;
      }

      await passed(PASSING[event] ?? 0);

      if ((PASSING[event] ?? 0) > MINUTE) {
        await settled();
      }
    }

    observe('starts', starts);
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'starts',
      'when the station started a search by itself',
      seen(observations, 'starts'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'an event fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'a station never searches',
      law: 'when the station started a search by itself',
      history: { enumerated: 0 },
      corrupt: saying('starts', []),
    },
  ],
});
