import {
  bestCaseOf,
  differenceInterval,
  INEFFECTIVE_MEMORY_WINDOW_RUNS,
  ineffectiveMemoryFinding,
  ineffectiveMemorySettling,
  MIN_EFFECT,
  memoriesBriefingRuns,
  memoryHoldOf,
  wilsonInterval,
} from '@maintenance/domain/services/usage-detectors/ineffective-memory';
import type { UsageFinding } from '@maintenance/domain/value-objects/usage-finding.vo';
import type {
  MemoryReview,
  UsageMemory,
  UsageRun,
} from '@maintenance/domain/value-objects/usage-run';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-11-29T12:00:00.000Z');

const STATION = { id: StationId.of('station_build'), name: 'Implementation' };

const MEMORY: UsageMemory = {
  id: 'memory_pnpm',
  handle: 'M-12',
  body: 'Use pnpm, not npm, in the web folder.\nThe lockfile is pnpm-lock.yaml.',
  active: true,
  activeSince: new Date(NOW.getTime() - 30 * 24 * 60 * 60 * 1000),
};

let made = 0;

interface Described {
  readonly accepted: boolean;
  readonly via?: 'briefed' | 'during-run' | null;
  readonly task?: string;
  readonly at?: Date;
}

const run = (described: Described): UsageRun => {
  made += 1;
  const via = described.via ?? null;

  return {
    runId: RunId.of(`run_${String(made).padStart(4, '0')}`),
    taskId: TaskId.of(described.task ?? `task_${made % 4}`),
    beganAt: described.at ?? new Date(NOW.getTime() - (1000 - made) * 60_000),
    accepted: described.accepted,
    cost: null,
    tokens: { input: null, output: null, cacheRead: null, cacheWrite: null },
    context: null,
    model: null,
    effort: null,
    agentFingerprint: null,
    skills: [],
    skillsRead: [],
    tools: [],
    toolsUsed: [],
    memories: {
      briefed: via === 'briefed' ? [MEMORY.id, 'memory_other'] : [],
      duringRun: via === 'during-run' ? [MEMORY.id] : [],
    },
  };
};

const runs = (
  count: number,
  accepted: number,
  via: Described['via'],
): UsageRun[] =>
  Array.from({ length: count }, (_, index) =>
    run({ accepted: index < accepted, via }),
  );

const window = (input: {
  withIt: number;
  acceptedWith: number;
  without: number;
  acceptedWithout: number;
}): UsageRun[] => [
  ...runs(input.withIt, input.acceptedWith, 'briefed'),
  ...runs(input.without, input.acceptedWithout, null),
];

const found = (all: readonly UsageRun[], memory = MEMORY) =>
  ineffectiveMemoryFinding({ station: STATION, memory, runs: all });

const ineffective = (): UsageFinding => {
  const finding = found(
    window({ withIt: 20, acceptedWith: 4, without: 40, acceptedWithout: 30 }),
  );

  if (!finding) {
    throw new Error('the memory helps');
  }

  return finding;
};

describe('the accepted share interval', () => {
  it('gives the Wilson score interval of one share', () => {
    const interval = wilsonInterval({ accepted: 81, runs: 263 });

    expect(interval.lower).toBeCloseTo(0.2553, 4);
    expect(interval.upper).toBeCloseTo(0.3662, 4);
  });

  it('gives Newcombe’s hybrid score interval of the difference of two shares', () => {
    const interval = differenceInterval(
      { accepted: 56, runs: 70 },
      { accepted: 48, runs: 80 },
    );

    expect(interval.lower).toBeCloseTo(0.0524, 4);
    expect(interval.upper).toBeCloseTo(0.3339, 4);

    const small = differenceInterval(
      { accepted: 9, runs: 10 },
      { accepted: 3, runs: 10 },
    );

    expect(small.lower).toBeCloseTo(0.1705, 4);
    expect(small.upper).toBeCloseTo(0.809, 4);
  });
});

describe('the ineffective memory detector', () => {
  it('reads the last 60 runs and reports at most a 10 point effect', () => {
    expect(INEFFECTIVE_MEMORY_WINDOW_RUNS).toBe(60);
    expect(MIN_EFFECT).toBe(0.1);
  });

  it('finds a memory whose runs, at best, end accepted less than 10 points more often than the runs without it', () => {
    const finding = ineffective();

    expect(finding.key).toBe(
      'usage:ineffective-memory:station_build:memory_pnpm',
    );
    expect(finding.subject).toBe('memory_pnpm');
    expect(finding.summary).toBe('M-12 does not help runs at Implementation');
    expect(finding.measure).toEqual({
      value: 20,
      threshold: 10,
      unit: 'runs briefed',
      currency: null,
    });
    expect(finding).toMatchObject({
      runs: 20,
      tasks: 4,
      agentFingerprint: null,
    });
  });

  it('quotes the memory, both accepted shares, the difference, its best case, and how it reached the runs', () => {
    const all = [
      ...window({
        withIt: 20,
        acceptedWith: 4,
        without: 38,
        acceptedWithout: 28,
      }),
      ...runs(2, 0, 'during-run'),
    ];

    expect(found(all)?.facts).toEqual([
      {
        label: 'Memory',
        value: 'M-12: Use pnpm, not npm, in the web folder.',
      },
      { label: 'Accepted when briefed with it', value: '4 of 20 runs (20%)' },
      {
        label: 'Accepted without it',
        value: '28 of 38 runs since it was approved (74%)',
      },
      { label: 'Difference', value: '54 points lower' },
      { label: 'At best', value: '26.9 points lower, with 95% confidence' },
      { label: 'Briefed', value: 'In 20 of the last 60 runs' },
      { label: 'Read during the run', value: 'In 2 of the last 60 runs' },
    ]);
  });

  it('shows up to 3 runs that had it, the ones not accepted first and the newest first, with when they began', () => {
    const all = window({
      withIt: 20,
      acceptedWith: 4,
      without: 40,
      acceptedWithout: 30,
    });
    const notAccepted = all.slice(4, 20).reverse().slice(0, 3);

    expect(
      found(all)?.examples.map((each) => [each.runId, each.beganAt, each.note]),
    ).toEqual(
      notAccepted.map((each) => [
        each.runId,
        each.beganAt,
        'Not accepted, briefed with it',
      ]),
    );
  });

  it('reports nothing while the runs with it end as often accepted as the runs without it, since it could still help', () => {
    expect(
      found(
        window({
          withIt: 20,
          acceptedWith: 10,
          without: 40,
          acceptedWithout: 20,
        }),
      ),
    ).toBeNull();
  });

  it('needs 3 runs without the memory that were not accepted, so it had room to help', () => {
    expect(
      found(
        window({
          withIt: 20,
          acceptedWith: 0,
          without: 40,
          acceptedWithout: 38,
        }),
      ),
    ).toBeNull();
    expect(
      found(
        window({
          withIt: 20,
          acceptedWith: 0,
          without: 40,
          acceptedWithout: 37,
        }),
      ),
    ).not.toBeNull();
  });

  it('counts as with it only the runs briefed with it, and a run that only read it during the run in neither group', () => {
    const readOnly = [
      ...window({
        withIt: 9,
        acceptedWith: 0,
        without: 40,
        acceptedWithout: 30,
      }),
      ...runs(11, 0, 'during-run'),
    ];

    expect(found(readOnly)).toBeNull();

    const briefed = window({
      withIt: 20,
      acceptedWith: 4,
      without: 37,
      acceptedWithout: 28,
    });

    expect(found([...briefed, ...runs(3, 0, 'during-run')])?.facts[2]).toEqual({
      label: 'Accepted without it',
      value: '28 of 37 runs since it was approved (76%)',
    });
  });

  it('counts as without it only the runs that began once the memory was approved', () => {
    const before = runs(30, 0, null);
    const after = window({
      withIt: 20,
      acceptedWith: 0,
      without: 10,
      acceptedWithout: 10,
    });
    const all = [...before, ...after];

    expect(found(all, { ...MEMORY, activeSince: after[0].beganAt })).toBeNull();
    expect(
      found(all, { ...MEMORY, activeSince: before[0].beganAt }),
    ).not.toBeNull();
  });

  it('needs the memory in 10 runs on more than one task', () => {
    expect(
      found(
        window({
          withIt: 9,
          acceptedWith: 0,
          without: 51,
          acceptedWithout: 40,
        }),
      ),
    ).toBeNull();

    const oneTask = [
      ...Array.from({ length: 20 }, () =>
        run({ accepted: false, via: 'briefed', task: 'task_only' }),
      ),
      ...runs(40, 30, null),
    ];

    expect(found(oneTask)).toBeNull();
  });

  it('reads only the station’s last 60 runs', () => {
    const older = runs(20, 0, 'briefed');
    const latest = window({
      withIt: 5,
      acceptedWith: 0,
      without: 55,
      acceptedWithout: 45,
    });

    expect(found([...older, ...latest])).toBeNull();
  });

  it('finds nothing for a memory that is no longer active', () => {
    expect(
      found(
        window({
          withIt: 20,
          acceptedWith: 4,
          without: 40,
          acceptedWithout: 30,
        }),
        { ...MEMORY, active: false },
      ),
    ).toBeNull();
  });

  it('names the memories briefed in at least 10 of the last 60 runs', () => {
    const all = window({
      withIt: 12,
      acceptedWith: 0,
      without: 48,
      acceptedWithout: 0,
    });

    expect(memoriesBriefingRuns(all)).toEqual(['memory_other', 'memory_pnpm']);
    expect(memoriesBriefingRuns(all.slice(3))).toEqual([]);
    expect(memoriesBriefingRuns(runs(12, 0, 'during-run'))).toEqual([]);
  });

  const runOf = fc.record({
    accepted: fc.boolean(),
    via: fc.constantFrom('briefed' as const, 'during-run' as const, null),
    task: fc.constantFrom('a', 'b', 'c'),
    minutesAgo: fc.integer({ min: 0, max: 10_000 }),
  });

  type RunOf = typeof runOf extends fc.Arbitrary<infer T> ? T : never;

  const described = (each: RunOf): UsageRun =>
    run({
      accepted: each.accepted,
      via: each.via,
      task: each.task,
      at: new Date(NOW.getTime() - each.minutesAgo * 60_000),
    });

  it('reports no memory when every run is accepted', () => {
    fc.assert(
      fc.property(fc.array(runOf, { maxLength: 90 }), (all) => {
        expect(
          found(all.map((each) => described({ ...each, accepted: true }))),
        ).toBeNull();
      }),
    );
  });

  it('reports no memory while the best case of its effect reaches 10 points, whatever the runs', () => {
    fc.assert(
      fc.property(fc.array(runOf, { maxLength: 90 }), (input) => {
        const all = input.map(described);
        const finding = found(all);
        const last = [...all]
          .sort(
            (a, b) =>
              a.beganAt.getTime() - b.beganAt.getTime() ||
              a.runId.value.localeCompare(b.runId.value),
          )
          .slice(-60);
        const briefed = (each: UsageRun) =>
          each.memories.briefed.includes(MEMORY.id);
        const readOnly = (each: UsageRun) =>
          !briefed(each) && each.memories.duringRun.includes(MEMORY.id);
        const share = (of: readonly UsageRun[]) => ({
          accepted: of.filter((each) => each.accepted).length,
          runs: of.length,
        });
        const withIt = share(last.filter(briefed));
        const without = share(
          last.filter((each) => !briefed(each) && !readOnly(each)),
        );
        const reportable =
          withIt.runs >= 10 &&
          new Set(last.filter(briefed).map((each) => each.taskId.value)).size >=
            2 &&
          without.runs - without.accepted >= 3 &&
          differenceInterval(withIt, without).upper < MIN_EFFECT;

        expect(finding !== null).toBe(reportable);
        expect(found([...all].reverse())?.key ?? null).toBe(
          finding?.key ?? null,
        );
      }),
    );
  });
});

describe('settling an ineffective memory after its fix', () => {
  const HELD_UNTIL = new Date('2027-02-27T12:00:00.000Z');
  const REJECTED: MemoryReview = {
    state: 'rejected',
    decidedAt: NOW,
    decidedBy: UserId.of('user_maya'),
    heldUntil: HELD_UNTIL,
  };
  const reviews: readonly (MemoryReview | null)[] = [
    null,
    { state: 'pending' },
    { state: 'approved' },
    { state: 'applied' },
    { state: 'lapsed' },
    REJECTED,
  ];
  const settled = (memory: UsageMemory | null, review: MemoryReview | null) =>
    ineffectiveMemorySettling({ memory, review });

  it('settles once the memory is retired or gone, whatever its review says', () => {
    for (const review of reviews) {
      expect(settled({ ...MEMORY, active: false }, review)).toEqual({
        kind: 'under',
      });
      expect(settled(null, review)).toEqual({ kind: 'under' });
    }
  });

  it('settles once the team applied the change', () => {
    expect(settled(MEMORY, { state: 'applied' })).toEqual({ kind: 'under' });
  });

  it('waits for the team while the change it proposed is open, with no time limit', () => {
    expect(settled(MEMORY, { state: 'pending' })).toEqual({
      kind: 'reviewing',
    });
    expect(settled(MEMORY, { state: 'approved' })).toEqual({
      kind: 'reviewing',
    });
  });

  it('is kept by the person who dismissed the change, until the memory review holds it', () => {
    expect(settled(MEMORY, REJECTED)).toEqual({
      kind: 'kept',
      by: UserId.of('user_maya'),
      until: HELD_UNTIL,
    });
  });

  it('cannot follow a memory with no change to follow', () => {
    expect(settled(MEMORY, null)).toEqual({ kind: 'incomparable' });
    expect(settled(MEMORY, { state: 'lapsed' })).toEqual({
      kind: 'incomparable',
    });
  });
});

const shownPointsOf = (text: string): number => {
  const [size, , direction] = text.split(' ');

  return text === 'No difference'
    ? 0
    : Number(size) * (direction === 'lower' ? -1 : 1);
};

describe('the best case of a memory', () => {
  it('stays under the threshold at its edge, and says which way it goes', () => {
    expect(bestCaseOf(0.0995)).toBe('9.9 points higher');
    expect(bestCaseOf(0.09999)).toBe('9.9 points higher');
    expect(bestCaseOf(0.0001)).toBe('No difference');
    expect(bestCaseOf(0)).toBe('No difference');
    expect(bestCaseOf(-0.0001)).toBe('No difference');
    expect(bestCaseOf(-0.0305)).toBe('3.0 points lower');
    expect(bestCaseOf(-0.2853)).toBe('28.5 points lower');
  });

  it('never claims more than the bound, and understates it by at most 0.1 point, on either side', () => {
    fc.assert(
      fc.property(
        fc.double({ min: -1, max: MIN_EFFECT, maxExcluded: true, noNaN: true }),
        (upper) => {
          const shown = shownPointsOf(bestCaseOf(upper));
          const bound = upper * 100;

          return (
            shown < 10 &&
            Math.abs(shown) <= Math.abs(bound) + 1e-9 &&
            Math.abs(bound) - Math.abs(shown) <= 0.1 + 1e-9 &&
            shown * bound >= 0
          );
        },
      ),
    );
  });
});

describe('holding a memory back by its latest review', () => {
  const NOW_AT = new Date('2026-11-29T12:00:00.000Z');
  const until = new Date('2027-02-27T12:00:00.000Z');
  const maya = UserId.of('user_maya');
  const rejected = {
    state: 'rejected',
    decidedAt: NOW_AT,
    decidedBy: maya,
    heldUntil: until,
  } as const;

  it('holds it while a change waits for the team, and keeps it by the same person until the review stops holding it', () => {
    expect(memoryHoldOf({ state: 'pending' }, NOW_AT)).toEqual({
      kind: 'reviewing',
    });
    expect(memoryHoldOf({ state: 'approved' }, NOW_AT)).toEqual({
      kind: 'reviewing',
    });
    expect(memoryHoldOf(rejected, NOW_AT)).toEqual({
      kind: 'kept',
      by: maya,
      until,
    });
    expect(memoryHoldOf(rejected, until)).toEqual({ kind: 'none' });
  });

  it('holds nothing with no review, or once the change was applied or lapsed', () => {
    for (const review of [
      null,
      { state: 'applied' },
      { state: 'lapsed' },
    ] as const) {
      expect(memoryHoldOf(review, NOW_AT)).toEqual({ kind: 'none' });
    }
  });
});
