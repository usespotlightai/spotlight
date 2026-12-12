import {
  handOffBounceFindings,
  handOffBounceSettling,
  handOffBounces,
  handOffDetectionWindow,
  handOffSettleWindow,
} from '@maintenance/domain/services/usage-detectors/hand-off-bounce';
import type { ProseParagraph } from '@maintenance/domain/value-objects/finding-prose';
import type {
  HandOffRun,
  SendBackReason,
} from '@maintenance/domain/value-objects/hand-off-run';
import type { RunTrigger } from '@maintenance/domain/value-objects/run-trigger';
import { USAGE_DETECTOR_RULES } from '@maintenance/domain/value-objects/usage-detector';
import { itemAt } from '@shared-kernel/domain/item-at';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-11-29T12:00:00.000Z');

const HOUR_MS = 60 * 60 * 1000;

const DAY_MS = 24 * HOUR_MS;

const BUILD = { id: StationId.of('station_build'), name: 'Implementation' };

const REVIEW = { id: StationId.of('station_review'), name: 'Review' };

const DOCS = { id: StationId.of('station_docs'), name: 'Docs' };

const COMPLETED = StationId.of('station_completed');

const STATIONS = [BUILD, REVIEW, DOCS];

const PAIR = { from: BUILD, to: REVIEW };

let made = 0;

const runAt = (
  task: string,
  station: StationId,
  at: number,
  change: Partial<HandOffRun> = {},
): HandOffRun => {
  made += 1;
  return {
    runId: RunId.of(`run_${String(made).padStart(4, '0')}`),
    taskId: TaskId.of(task),
    stationId: station,
    beganAt: new Date(at),
    passed: null,
    sentBackAt: null,
    // Insights' station-success rule finds the handed-on work came back.
    cameBack: true,
    ...change,
  };
};

const bounceOn = (
  task: string,
  at: number,
  next: StationId = BUILD.id,
): HandOffRun[] => [
  runAt(task, BUILD.id, at, {
    passed: { to: REVIEW.id, at: new Date(at + HOUR_MS) },
  }),
  runAt(task, REVIEW.id, at + 2 * HOUR_MS, {
    sentBackAt: new Date(at + 3 * HOUR_MS),
  }),
  runAt(task, next, at + 4 * HOUR_MS),
];

const passedBackOn = (task: string, at: number): HandOffRun[] => [
  runAt(task, BUILD.id, at, {
    passed: { to: REVIEW.id, at: new Date(at + HOUR_MS) },
  }),
  runAt(task, REVIEW.id, at + 2 * HOUR_MS, {
    passed: { to: BUILD.id, at: new Date(at + 3 * HOUR_MS) },
  }),
];

const relayedOn = (task: string, at: number): HandOffRun[] => [
  runAt(task, BUILD.id, at, {
    passed: { to: REVIEW.id, at: new Date(at + HOUR_MS) },
  }),
  runAt(task, REVIEW.id, at + 2 * HOUR_MS),
  runAt(task, REVIEW.id, at + 4 * HOUR_MS, {
    passed: { to: BUILD.id, at: new Date(at + 5 * HOUR_MS) },
  }),
];

const orderedOn = (runs: readonly HandOffRun[]): Map<string, RunTrigger> => {
  const triggers = new Map<string, RunTrigger>();
  const inOrder = [...runs].sort(
    (a, b) => a.beganAt.getTime() - b.beganAt.getTime(),
  );

  for (const [index, run] of inOrder.entries()) {
    const earlier = inOrder
      .slice(0, index)
      .filter((each) => each.taskId.equals(run.taskId));
    const before = itemAt(earlier, earlier.length - 1);

    triggers.set(
      run.runId.value,
      before?.passed?.to.equals(run.stationId)
        ? {
            kind: 'hand-over',
            runId: before.runId,
            stationId: before.stationId,
          }
        : { kind: 'request' },
    );
  }

  return triggers;
};

const bouncesIn = (runs: readonly HandOffRun[]) =>
  handOffBounces(runs, orderedOn(runs));

const hoursAgo = (hours: number): number => NOW.getTime() - hours * HOUR_MS;

const bouncesOn = (tasks: number, at = hoursAgo(48)): HandOffRun[] =>
  Array.from({ length: tasks }, (_, index) =>
    bounceOn(`task_${index}`, at - index * HOUR_MS),
  ).flat();

const reasonsOf = (runs: readonly HandOffRun[], text: string) =>
  runs
    .filter((each) => each.sentBackAt !== null)
    .map((each): SendBackReason => ({ runId: each.runId, text }));

const readAt = (runs: readonly HandOffRun[]) =>
  STATIONS.map((each) => ({
    kind: 'read' as const,
    to: each.id,
    runs,
    triggers: orderedOn(runs),
  }));

const found = (
  runs: readonly HandOffRun[],
  reasons: readonly SendBackReason[] = [],
  now = NOW,
) =>
  handOffBounceFindings({
    stations: STATIONS,
    reads: readAt(runs),
    reasons,
    now,
  }).findings;

const proseText = (paragraph: ProseParagraph | null | undefined): string =>
  (paragraph ?? [])
    .map((each) => (each.kind === 'station' ? each.name : each.text))
    .join('');

describe('a hand-off bounce', () => {
  it('is a hand-off from one station to the next, sent back, with the next run back at the first', () => {
    const runs = bounceOn('task_1', hoursAgo(10));

    expect(bouncesIn(runs)).toEqual([
      {
        from: BUILD.id,
        to: REVIEW.id,
        taskId: TaskId.of('task_1'),
        runId: runs[1].runId,
        beganAt: runs[1].beganAt,
        passedAt: runs[0].passed?.at,
        sentBackAt: runs[1].sentBackAt,
        sentBackBy: 'person',
        relayed: false,
      },
    ]);
  });

  it('is not a send-back whose work Insights finds did not come back, as when the base moved under it', () => {
    const [handedOn, ...rest] = bounceOn('task_1', hoursAgo(10));
    const excused = [{ ...handedOn, cameBack: false }, ...rest];

    expect(bouncesIn(excused)).toEqual([]);
    expect(bouncesIn(passedBackOn('task_2', hoursAgo(10)))).toHaveLength(1);
    expect(
      bouncesIn(
        passedBackOn('task_2', hoursAgo(10)).map((each, index) =>
          index === 0 ? { ...each, cameBack: false } : each,
        ),
      ),
    ).toEqual([]);
  });

  it('is not a send-back that runs the same station again', () => {
    expect(bouncesIn(bounceOn('task_1', hoursAgo(10), REVIEW.id))).toEqual([]);
  });

  it('is not a send-back that moves the work to a third station', () => {
    expect(bouncesIn(bounceOn('task_1', hoursAgo(10), DOCS.id))).toEqual([]);
  });

  it('is not a send-back with no run after it yet', () => {
    expect(
      handOffBounces(bounceOn('task_1', hoursAgo(10)).slice(0, 2)),
    ).toEqual([]);
  });

  it('is not a send-back of work that another station handed on', () => {
    const at = hoursAgo(10);
    const runs = [
      runAt('task_1', BUILD.id, at, {
        passed: { to: REVIEW.id, at: new Date(at + HOUR_MS) },
      }),
      runAt('task_1', DOCS.id, at + 2 * HOUR_MS),
      runAt('task_1', REVIEW.id, at + 3 * HOUR_MS, {
        sentBackAt: new Date(at + 4 * HOUR_MS),
      }),
      runAt('task_1', BUILD.id, at + 5 * HOUR_MS),
    ];

    expect(bouncesIn(runs)).toEqual([]);
  });

  it('counts each hand-off of one task that comes back', () => {
    const runs = [
      ...bounceOn('task_1', hoursAgo(20)),
      ...bounceOn('task_1', hoursAgo(10)),
    ];

    expect(bouncesIn(runs)).toHaveLength(2);
  });

  it('is a reopen to the first station of work the next station had not decided on', () => {
    const at = hoursAgo(10);
    const runs = [
      runAt('task_1', BUILD.id, at, {
        passed: { to: REVIEW.id, at: new Date(at + HOUR_MS) },
      }),
      runAt('task_1', REVIEW.id, at + 2 * HOUR_MS, {
        sentBackAt: new Date(at + 5 * HOUR_MS),
      }),
      runAt('task_1', BUILD.id, at + 6 * HOUR_MS),
    ];

    expect(bouncesIn(runs)).toHaveLength(1);
  });

  it('is not a reopen to the first station after the next station passed the work on', () => {
    const at = hoursAgo(10);
    const runs = [
      runAt('task_1', BUILD.id, at, {
        passed: { to: REVIEW.id, at: new Date(at + HOUR_MS) },
      }),
      runAt('task_1', REVIEW.id, at + 2 * HOUR_MS, {
        passed: { to: COMPLETED, at: new Date(at + 3 * HOUR_MS) },
      }),
      runAt('task_1', BUILD.id, at + 6 * HOUR_MS),
    ];

    expect(bouncesIn(runs)).toEqual([]);
  });

  it('is a run of the next station that passes the work back to the first itself', () => {
    const runs = passedBackOn('task_1', hoursAgo(10));

    expect(bouncesIn(runs)).toEqual([
      {
        from: BUILD.id,
        to: REVIEW.id,
        taskId: TaskId.of('task_1'),
        runId: runs[1].runId,
        beganAt: runs[1].beganAt,
        passedAt: runs[0].passed?.at,
        sentBackAt: runs[1].passed?.at,
        sentBackBy: 'run',
        relayed: false,
      },
    ]);
  });

  it('is not a pass on to a third station', () => {
    const at = hoursAgo(10);
    const runs = [
      runAt('task_1', BUILD.id, at, {
        passed: { to: REVIEW.id, at: new Date(at + HOUR_MS) },
      }),
      runAt('task_1', REVIEW.id, at + 2 * HOUR_MS, {
        passed: { to: DOCS.id, at: new Date(at + 3 * HOUR_MS) },
      }),
      runAt('task_1', DOCS.id, at + 4 * HOUR_MS, {
        passed: { to: COMPLETED, at: new Date(at + 5 * HOUR_MS) },
      }),
    ];

    expect(bouncesIn(runs)).toEqual([]);
  });

  it('is not the first station passing work on again after it came back', () => {
    const at = hoursAgo(10);
    const runs = [
      ...passedBackOn('task_1', at),
      runAt('task_1', BUILD.id, at + 4 * HOUR_MS, {
        passed: { to: REVIEW.id, at: new Date(at + 5 * HOUR_MS) },
      }),
      runAt('task_1', REVIEW.id, at + 6 * HOUR_MS, {
        passed: { to: COMPLETED, at: new Date(at + 7 * HOUR_MS) },
      }),
    ];

    expect(bouncesIn(runs).map((each) => each.runId)).toEqual([runs[1].runId]);
  });

  it('counts each pass back of one task', () => {
    const at = hoursAgo(10);
    const runs = [
      ...passedBackOn('task_1', at),
      runAt('task_1', BUILD.id, at + 4 * HOUR_MS, {
        passed: { to: REVIEW.id, at: new Date(at + 5 * HOUR_MS) },
      }),
      runAt('task_1', REVIEW.id, at + 6 * HOUR_MS, {
        passed: { to: BUILD.id, at: new Date(at + 7 * HOUR_MS) },
      }),
    ];

    expect(bouncesIn(runs).map((each) => each.runId)).toEqual([
      runs[1].runId,
      runs[3].runId,
    ]);
  });

  it('counts a run once when a person also sent it back', () => {
    const at = hoursAgo(10);
    const runs = [
      runAt('task_1', BUILD.id, at, {
        passed: { to: REVIEW.id, at: new Date(at + HOUR_MS) },
      }),
      runAt('task_1', REVIEW.id, at + 2 * HOUR_MS, {
        passed: { to: BUILD.id, at: new Date(at + 3 * HOUR_MS) },
        sentBackAt: new Date(at + 3 * HOUR_MS),
      }),
      runAt('task_1', BUILD.id, at + 4 * HOUR_MS),
    ];

    expect(bouncesIn(runs)).toMatchObject([{ sentBackBy: 'person' }]);
  });

  it('is sent back by a person after the next station passed the work on', () => {
    const at = hoursAgo(10);
    const runs = [
      runAt('task_1', BUILD.id, at, {
        passed: { to: REVIEW.id, at: new Date(at + HOUR_MS) },
      }),
      runAt('task_1', REVIEW.id, at + 2 * HOUR_MS, {
        passed: { to: COMPLETED, at: new Date(at + 3 * HOUR_MS) },
        sentBackAt: new Date(at + 5 * HOUR_MS),
      }),
      runAt('task_1', BUILD.id, at + 6 * HOUR_MS),
    ];

    expect(bouncesIn(runs)).toMatchObject([
      { runId: runs[1].runId, sentBackBy: 'person' },
    ]);
  });

  it('is relayed when the run that passes the work back follows a run at its own station', () => {
    const runs = relayedOn('task_1', hoursAgo(10));

    expect(bouncesIn(runs)).toMatchObject([
      { runId: runs[2].runId, sentBackBy: 'run', relayed: true },
    ]);
  });

  it('is relayed when the run that passes the work back was ordered on a request, whatever ran before it', () => {
    const runs = passedBackOn('task_1', hoursAgo(10));
    const [, review] = runs;

    expect(
      handOffBounces(
        runs,
        new Map([[review.runId.value, { kind: 'request' } as const]]),
      ),
    ).toMatchObject([{ sentBackBy: 'run', relayed: true }]);
  });

  it('is not relayed when nothing says what the run that passes the work back was ordered on', () => {
    expect(
      handOffBounces(passedBackOn('task_1', hoursAgo(10)), new Map()),
    ).toMatchObject([{ sentBackBy: 'run', relayed: false }]);
  });

  it('is not relayed when the run that passes the work back follows the work it reviews', () => {
    expect(bouncesIn(passedBackOn('task_1', hoursAgo(10)))).toMatchObject([
      { relayed: false },
    ]);
  });

  it('is never relayed when a person sends the run back', () => {
    const at = hoursAgo(10);
    const runs = [
      runAt('task_1', BUILD.id, at, {
        passed: { to: REVIEW.id, at: new Date(at + HOUR_MS) },
      }),
      runAt('task_1', REVIEW.id, at + 2 * HOUR_MS),
      runAt('task_1', REVIEW.id, at + 3 * HOUR_MS, {
        sentBackAt: new Date(at + 4 * HOUR_MS),
      }),
      runAt('task_1', BUILD.id, at + 5 * HOUR_MS),
    ];

    expect(bouncesIn(runs)).toMatchObject([
      { sentBackBy: 'person', relayed: false },
    ]);
  });

  it('reads the runs in start order, whatever order they come in', () => {
    const runs = bounceOn('task_1', hoursAgo(10));

    expect(bouncesIn([...runs].reverse())).toHaveLength(1);
  });
});

describe('finding hand-off bounces', () => {
  it('finds a pair that bounces on 3 tasks within 14 days', () => {
    const runs = bouncesOn(3);
    const [finding] = found(runs, reasonsOf(runs, 'The tests do not pass.'));

    expect(finding).toMatchObject({
      detector: 'hand-off-bounce',
      key: 'usage:hand-off-bounce:station_build:station_review',
      stationId: BUILD.id,
      subject: 'station_review',
      summary:
        'Review sent work from Implementation back on 3 tasks in the last 14 days',
      proposal:
        'Agree on what work from Implementation must have before Review takes it',
      measure: {
        value: 3,
        threshold: 3,
        unit: 'tasks sent back',
        currency: null,
      },
      runs: 3,
      tasks: 3,
      agentFingerprint: null,
    });
    expect(finding.facts).toEqual([
      { label: 'Passed on by', value: 'Implementation' },
      { label: 'Sent back by', value: 'Review' },
      { label: 'Tasks sent back', value: '3 in the last 14 days' },
      { label: 'Runs sent back', value: '3' },
      { label: 'Reasons given', value: '3 of 3' },
    ]);
    expect(finding.examples.map((each) => each.note)).toEqual([
      '“The tests do not pass.”',
      '“The tests do not pass.”',
      '“The tests do not pass.”',
    ]);
  });

  it('finds a pair whose next station passes work back on 3 tasks, quoting its hand-over notes', () => {
    const runs = [0, 1, 2].flatMap((index) =>
      passedBackOn(`task_${index}`, hoursAgo(48 - index * 5)),
    );
    const passedBack = runs.filter((each) => each.stationId.equals(REVIEW.id));
    const [finding] = found(runs, [
      { runId: passedBack[0].runId, text: 'The migration test times out.' },
    ]);

    expect(finding).toMatchObject({
      key: 'usage:hand-off-bounce:station_build:station_review',
      summary:
        'Review sent work from Implementation back on 3 tasks in the last 14 days',
      runs: 3,
      tasks: 3,
    });
    expect(finding.examples.map((each) => each.note)).toEqual([
      '“The migration test times out.”',
      'Sent back with no reason given',
      'Sent back with no reason given',
    ]);
  });

  it('counts work passed back on a person’s request, says how much, and quotes the station’s own findings first', () => {
    const own = passedBackOn('task_own', hoursAgo(100));
    const relayed = [
      ...relayedOn('task_r1', hoursAgo(20)),
      ...relayedOn('task_r2', hoursAgo(10)),
    ];
    const [finding] = found(
      [...own, ...relayed],
      [
        { runId: relayed[2].runId, text: 'The PR comment asks for a change.' },
        { runId: relayed[5].runId, text: 'The PR comment asks for a test.' },
      ],
    );

    expect(finding).toMatchObject({ runs: 3, tasks: 3 });
    expect(finding.facts).toContainEqual({
      label: 'Passed back on a person’s request',
      value: '2 of 3',
    });
    expect(finding.examples.map((each) => each.runId)).toEqual([
      own[1].runId,
      relayed[5].runId,
      relayed[2].runId,
    ]);
  });

  it('says nothing of a person’s request when no work came back on one', () => {
    const runs = bouncesOn(3);

    expect(found(runs)[0].facts.map((each) => each.label)).not.toContain(
      'Passed back on a person’s request',
    );
  });

  it('is the process type the rule gives, with an evidence minimum of 3 tasks', () => {
    expect(USAGE_DETECTOR_RULES['hand-off-bounce']).toMatchObject({
      type: 'process',
      evidence: { tasks: 3 },
      settle: { kind: 'time', withinMs: 14 * DAY_MS },
    });
  });

  it('finds nothing on 2 tasks, however often they bounce', () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 0, max: 1 }), {
          minLength: 1,
          maxLength: 12,
        }),
        (tasks) => {
          const runs = tasks.flatMap((task, index) =>
            bounceOn(`task_${task}`, hoursAgo(200 - index * 10)),
          );

          expect(found(runs)).toEqual([]);
        },
      ),
    );
  });

  it('counts tasks, not runs, against the threshold', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 3, max: 8 }),
        fc.integer({ min: 1, max: 3 }),
        (tasks, times) => {
          const runs = Array.from({ length: times }, (_, round) =>
            bouncesOn(tasks, hoursAgo(300 - round * 20)),
          ).flat();
          const [finding] = found(runs);

          expect(finding.tasks).toBe(tasks);
          expect(finding.measure.value).toBe(tasks);
          expect(finding.runs).toBe(tasks * times);
        },
      ),
    );
  });

  it('counts only send-backs within the last 14 days', () => {
    const old = bouncesOn(2, hoursAgo(15 * 24));
    const recent = bounceOn('task_9', hoursAgo(24));

    expect(found([...old, ...recent])).toEqual([]);
  });

  it('keeps each direction of a pair apart', () => {
    const at = hoursAgo(48);
    const back = (task: string) => [
      runAt(task, REVIEW.id, at, {
        passed: { to: BUILD.id, at: new Date(at + HOUR_MS) },
      }),
      runAt(task, BUILD.id, at + 2 * HOUR_MS, {
        sentBackAt: new Date(at + 3 * HOUR_MS),
      }),
      runAt(task, REVIEW.id, at + 4 * HOUR_MS),
    ];
    const runs = [
      ...bouncesOn(3),
      ...back('task_a'),
      ...back('task_b'),
      ...back('task_c'),
    ];

    expect(
      found(runs)
        .map((each) => each.key)
        .sort(),
    ).toEqual([
      'usage:hand-off-bounce:station_build:station_review',
      'usage:hand-off-bounce:station_review:station_build',
    ]);
  });

  it('finds nothing for a station that is no longer on the line', () => {
    expect(
      handOffBounceFindings({
        stations: [BUILD],
        reads: readAt(bouncesOn(3)),
        reasons: [],
        now: NOW,
      }),
    ).toEqual({ findings: [], unmeasured: [] });
  });

  it('measures every other pair when the read of one station was cut short', () => {
    const at = hoursAgo(48);
    const toDocs = (task: string) => [
      runAt(task, BUILD.id, at, {
        passed: { to: DOCS.id, at: new Date(at + HOUR_MS) },
      }),
      runAt(task, DOCS.id, at + 2 * HOUR_MS, {
        sentBackAt: new Date(at + 3 * HOUR_MS),
      }),
      runAt(task, BUILD.id, at + 4 * HOUR_MS),
    ];
    const runs = [
      ...bouncesOn(3),
      ...toDocs('task_a'),
      ...toDocs('task_b'),
      ...toDocs('task_c'),
    ];

    const result = handOffBounceFindings({
      stations: STATIONS,
      reads: [
        { kind: 'read', to: REVIEW.id, runs, triggers: orderedOn(runs) },
        { kind: 'cut', to: DOCS.id },
      ],
      reasons: [],
      now: NOW,
    });

    expect(result.findings.map((each) => each.key)).toEqual([
      'usage:hand-off-bounce:station_build:station_review',
    ]);
    expect(result.unmeasured).toEqual([DOCS.id]);
  });

  it('counts a bounce only in the read of the station that sent it back', () => {
    expect(
      handOffBounceFindings({
        stations: STATIONS,
        reads: [
          {
            kind: 'read',
            to: DOCS.id,
            runs: bouncesOn(3),
            triggers: orderedOn(bouncesOn(3)),
          },
        ],
        reasons: [],
        now: NOW,
      }).findings,
    ).toEqual([]);
  });

  it('reads the last 14 days for new patterns, and the 14 days after its fix for a fixed one', () => {
    const fixingSince = new Date(NOW.getTime() - 20 * DAY_MS);

    expect(handOffDetectionWindow(NOW)).toEqual({
      from: new Date(NOW.getTime() - 14 * DAY_MS),
      until: NOW,
    });
    expect(handOffSettleWindow({ fixingSince, now: NOW })).toEqual({
      from: fixingSince,
      until: new Date(fixingSince.getTime() + 14 * DAY_MS),
    });
    expect(
      handOffSettleWindow({
        fixingSince: new Date(NOW.getTime() - DAY_MS),
        now: NOW,
      }).until,
    ).toEqual(NOW);
  });

  it('quotes at most 3 reasons, cut short, and shows the bounces with a reason first', () => {
    const runs = bouncesOn(5);
    const sent = runs.filter((each) => each.sentBackAt !== null);
    const long = `${'The migration is missing and the tests do not run '.repeat(5)}end`;
    const [finding] = found(runs, [{ runId: sent[4].runId, text: long }]);

    expect(finding.examples).toHaveLength(3);
    expect(finding.examples[0].runId).toEqual(sent[4].runId);
    expect(finding.examples[0].note.length).toBeLessThanOrEqual(163);
    expect(finding.examples[0].note).toMatch(/^“The migration.*…”$/);
    expect(finding.examples[1].note).toBe('Sent back with no reason given');
    expect(finding.facts).toContainEqual({
      label: 'Reasons given',
      value: '1 of 5',
    });
  });

  it('quotes only the reason given for the run that was sent back', () => {
    const runs = bouncesOn(3);
    const [finding] = found(runs, [
      { runId: runs[0].runId, text: 'Not a send-back' },
    ]);

    expect(finding.examples.map((each) => each.note)).not.toContain(
      '“Not a send-back”',
    );
  });

  it('gives the same finding for the same runs', () => {
    const runs = bouncesOn(4);

    expect(found(runs)[0].equals(found([...runs].reverse())[0])).toBe(true);
  });

  it('reads as the next station sending work back, with the limit and the latest reason', () => {
    const runs = bouncesOn(3);
    const [finding] = found(runs, reasonsOf(runs, 'The tests do not pass'));

    expect(finding.prose?.headline).toBe(
      'Review sends work from Implementation back',
    );
    expect(proseText(finding.prose?.paragraphs[0])).toBe(
      'Review sent work from Implementation back on 3 tasks in the last 14 days. It sent back 3 runs in all. The limit is 3 tasks.',
    );
    expect(proseText(finding.prose?.paragraphs[1])).toBe(
      '3 of 3 runs give a reason. The latest reason is “The tests do not pass”.',
    );
    expect(proseText(finding.prose?.proposal)).toBe(
      'Agree on what work from Implementation must have before Review takes it.',
    );
    expect(finding.prose?.examplesLead).toBe('Runs sent back');
  });
});

describe('settling a hand-off bounce', () => {
  const fixingSince = new Date(hoursAgo(5 * 24));

  const afterFix = (tasks: number, at = fixingSince.getTime() + DAY_MS) =>
    Array.from({ length: tasks }, (_, index) =>
      bounceOn(`fix_${index}`, at + index * HOUR_MS),
    ).flat();

  const progress = { runs: 1, tasks: 1, waitingFor: 'window-end' } as const;

  const settling = (runs: readonly HandOffRun[], now = NOW) =>
    handOffBounceSettling({
      pair: PAIR,
      read: { kind: 'read', to: REVIEW.id, runs, triggers: orderedOn(runs) },
      reasons: [],
      progress,
      fixingSince,
      now,
    });

  const settlingCut = (now: Date) =>
    handOffBounceSettling({
      pair: PAIR,
      read: { kind: 'cut', to: REVIEW.id },
      reasons: [],
      progress,
      fixingSince,
      now,
    });

  it('settles 14 days after the fix', () => {
    const end = fixingSince.getTime() + 14 * DAY_MS;

    expect(settling(afterFix(0), new Date(end - 1)).kind).toBe('waiting');
    expect(settling(afterFix(0), new Date(end))).toEqual({ kind: 'under' });
  });

  it('keeps waiting where it was on a read cut short before the window ends', () => {
    expect(settlingCut(NOW)).toEqual({ kind: 'waiting', progress });
  });

  it('cannot compare on a read cut short once the window ends', () => {
    expect(settlingCut(new Date(fixingSince.getTime() + 14 * DAY_MS))).toEqual({
      kind: 'incomparable',
    });
  });

  it('waits for the window to end while the pair bounces on fewer than 3 tasks', () => {
    expect(settling(afterFix(2))).toEqual({
      kind: 'waiting',
      progress: { runs: 2, tasks: 2, waitingFor: 'window-end' },
    });
  });

  it('resolves once the window ends under 3 tasks, and never waits past it', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 2 }),
        fc.integer({ min: 14 * 24, max: 400 * 24 }),
        (tasks, hours) => {
          expect(
            settling(
              afterFix(tasks),
              new Date(fixingSince.getTime() + hours * HOUR_MS),
            ),
          ).toEqual({ kind: 'under' });
        },
      ),
    );
  });

  it('opens again on 3 tasks after the fix, with a finding of those bounces only', () => {
    const before = bouncesOn(3, fixingSince.getTime() - 10 * HOUR_MS);
    const result = settling([...before, ...afterFix(3)]);

    expect(result).toMatchObject({
      kind: 'over',
      finding: {
        tasks: 3,
        summary:
          'Review sent work from Implementation back on 3 tasks since the fix',
      },
    });
    expect(
      result.kind === 'over' ? result.finding.from.getTime() : null,
    ).toBeGreaterThan(fixingSince.getTime());
  });

  it('does not count a hand-off made before the fix that comes back after it', () => {
    const at = fixingSince.getTime() - 2 * HOUR_MS;
    const runs = [0, 1, 2].flatMap((index) => [
      runAt(`late_${index}`, BUILD.id, at, {
        passed: { to: REVIEW.id, at: new Date(at + HOUR_MS) },
      }),
      runAt(`late_${index}`, REVIEW.id, at + 3 * HOUR_MS, {
        sentBackAt: new Date(at + 4 * HOUR_MS),
      }),
      runAt(`late_${index}`, BUILD.id, at + 5 * HOUR_MS),
    ]);

    expect(settling(runs)).toEqual({
      kind: 'waiting',
      progress: { runs: 0, tasks: 0, waitingFor: 'window-end' },
    });
  });

  it('opens again on 3 tasks passed back after the fix', () => {
    const runs = [0, 1, 2].flatMap((index) =>
      passedBackOn(
        `fix_${index}`,
        fixingSince.getTime() + (index + 1) * DAY_MS,
      ),
    );

    expect(settling(runs)).toMatchObject({
      kind: 'over',
      finding: { tasks: 3, runs: 3 },
    });
  });

  it('does not count bounces after the window ends', () => {
    const late = afterFix(3, fixingSince.getTime() + 15 * DAY_MS);

    expect(
      settling(late, new Date(fixingSince.getTime() + 16 * DAY_MS)),
    ).toEqual({ kind: 'under' });
  });
});
