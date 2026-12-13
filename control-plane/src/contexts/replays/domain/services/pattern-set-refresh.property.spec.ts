import {
  REPLAY_SET_SIZE,
  type Replayable,
  ReplaySet,
} from '@replays/domain/aggregates/replay-set.aggregate';
import { NOW, STATION } from '@replays/domain/replays.fake-spec';
import type { OriginalOutcome } from '@replays/domain/services/composition';
import { withPatternTasks } from '@replays/domain/services/pattern-set-refresh';
import { refreshOf } from '@replays/domain/services/replay-set-refresh';
import { acceptedOf } from '@replays/domain/value-objects/accepted-reference.fake-spec';
import { ReplaySetEntry } from '@replays/domain/value-objects/replay-set-entry.vo';
import { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import { SetUsers } from '@replays/domain/value-objects/set-users.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

const DAY_MS = 24 * 60 * 60 * 1_000;

const OUTCOMES: readonly OriginalOutcome[] = [
  'accepted',
  'sent-back',
  'asked',
  'failed',
  'other',
];

// A change to the set asks the station's searches again at once, seconds apart: a plain one, and one for each of two patterns.
const ASKED_APART_MS = 2_000;

// Something else asks them again now and then: a search settles, a calibration is read.
const TRIGGERS = 8;

const SETTLED_AFTER = 3;

// Searches that contend for a set's room stop changing it within a pass per entry: never over and over.
const QUIET_WITHIN = REPLAY_SET_SIZE;

const MOST_PASSES = 2 * REPLAY_SET_SIZE;

const aRun = fc.record({
  outcome: fc.constantFrom(...OUTCOMES),
  // Young enough that no run ages out of the set while the searches go on.
  days: fc.integer({ min: 1, max: 50 }),
  inSet: fc.boolean(),
  // 1 and 2 are the two patterns' tasks.
  pattern: fc.integer({ min: 0, max: 5 }),
  addedMinutesAgo: fc.constantFrom(1, 10, 60 * 24 * 30),
});

describe('refreshes of a replay set for plain and pattern searches', () => {
  it('settle once asked again: no refresh undoes another over and over, and a lone pattern keeps runs of its tasks in the set (R11 replay stall)', () => {
    fc.assert(
      fc.property(
        fc.array(aRun, { minLength: 20, maxLength: 60 }),
        fc.constantFrom(ASKED_APART_MS, 10 * 60 * 1_000, DAY_MS),
        fc.boolean(),
        (drawn, triggersApartMs, rivals) => {
          const runs = drawn.map((each, at) => ({
            ...each,
            run: `run_${at}`,
            task: `task_${at}`,
            endedAt: new Date(
              NOW.getTime() - (each.days + at / 1_000) * DAY_MS,
            ),
          }));
          const originals = {
            outcomes: new Map(runs.map((each) => [each.run, each.outcome])),
            references: new Map(
              runs.map((each) => [each.run, acceptedOf(RunId.of(each.run))]),
            ),
            firstRuns: new Set(runs.map((each) => each.run)),
          };
          const newestFirst: readonly Replayable[] = [...runs]
            .sort(
              (one, other) => other.endedAt.getTime() - one.endedAt.getTime(),
            )
            .map((each) => ({
              runId: RunId.of(each.run),
              taskId: TaskId.of(each.task),
              stationId: STATION.stationId,
              unreplayableReason: null,
              reason: null,
              endedAt: each.endedAt,
            }));
          const patternTasks = (pattern: number) =>
            runs
              .filter((each) => each.pattern === pattern)
              .map((each) => TaskId.of(each.task));
          const searches = [patternTasks(1), [], rivals ? patternTasks(2) : []];
          let set = ReplaySet.rehydrate({
            id: ReplaySetId.of('set_1'),
            station: STATION,
            entries: runs
              .filter((each) => each.inSet)
              .slice(0, REPLAY_SET_SIZE)
              .map((each) =>
                ReplaySetEntry.of({
                  runId: RunId.of(each.run),
                  taskId: TaskId.of(each.task),
                  endedAt: each.endedAt,
                  addedAt: new Date(
                    NOW.getTime() - each.addedMinutesAgo * 60 * 1_000,
                  ),
                  reference: acceptedOf(RunId.of(each.run)),
                }),
              ),
            createdAt: new Date(NOW.getTime() - 60 * DAY_MS),
            refreshedAt: null,
            lastRefresh: null,
            failedRefreshes: null,
            stationGoneAt: null,
            dropped: [],
            version: 0,
          });
          const refreshed = (tasks: readonly TaskId[], at: Date) => {
            const plain = refreshOf(set, newestFirst, originals, at);
            const next = set.refresh(
              tasks.length === 0
                ? plain
                : withPatternTasks({
                    set,
                    changes: plain,
                    recent: newestFirst,
                    newestFirst,
                    tasks,
                    taskCaused: new Set(),
                    originals,
                    at,
                  }),
              at,
              SetUsers.none(),
            );

            set = next;
            return next.pullEvents().length > 0;
          };
          // How many times each trigger asked the searches over before the set stopped changing.
          const passes: number[] = [];
          let at = NOW.getTime();

          for (let trigger = 0; trigger < TRIGGERS; trigger += 1) {
            let pass = 0;
            let changed = true;

            while (changed && pass < MOST_PASSES) {
              changed = false;
              for (const tasks of searches) {
                at += ASKED_APART_MS;
                changed = refreshed(tasks, new Date(at)) || changed;
              }
              pass += 1;
            }

            passes.push(changed ? Number.POSITIVE_INFINITY : pass);
            at += triggersApartMs;
          }

          // A change asks the searches again only a few times over before the set stops changing.
          expect(Math.max(...passes)).toBeLessThanOrEqual(QUIET_WITHIN);

          const patterns = searches.filter((each) => each.length > 0);

          // A pattern alone at the station settles for good, with runs of its tasks in the set. Two may contend for room the set's balance does not give both: the runs a pattern took in lately are its own a while, and the set settles again at once.
          const lone = patterns.length === 1;

          expect(
            !lone || passes.slice(SETTLED_AFTER).every((each) => each === 1),
          ).toBe(true);
          expect(
            !lone ||
              set.entries.some((entry) =>
                patterns[0].some((task) => task.equals(entry.taskId)),
              ),
          ).toBe(true);
        },
      ),
      { numRuns: 500 },
    );
  }, 120_000);
});
