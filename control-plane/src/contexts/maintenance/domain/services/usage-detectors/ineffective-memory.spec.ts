import { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import {
  bestCaseOf,
  differenceInterval,
  exactLowerTail,
  INEFFECTIVE_MEMORY_BEFORE_DAYS,
  INEFFECTIVE_MEMORY_BEFORE_RUNS,
  INEFFECTIVE_MEMORY_WINDOW_RUNS,
  ineffectiveMemoryFinding,
  ineffectiveMemorySettling,
  MIN_EFFECT,
  memoriesBriefingRuns,
  memoryHoldOf,
  runsBeforeOf,
  wilsonInterval,
} from '@maintenance/domain/services/usage-detectors/ineffective-memory';
import { CorrectedRuns } from '@maintenance/domain/value-objects/corrected-runs.vo';
import {
  type CorrectionClassification,
  NOT_A_PATTERN,
  patternClassification,
} from '@maintenance/domain/value-objects/correction-classification.vo';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import type { ProseParagraph } from '@maintenance/domain/value-objects/finding-prose';
import type { UsageFinding } from '@maintenance/domain/value-objects/usage-finding.vo';
import type {
  MemoryReview,
  UsageMemory,
  UsageRun,
} from '@maintenance/domain/value-objects/usage-run';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-11-29T12:00:00.000Z');

const STATION = { id: StationId.of('station_build'), name: 'Implementation' };

const MEMORY: UsageMemory = {
  id: 'memory_pnpm',
  key: 'delivery/implementation/pnpm-in-web',
  body: 'Use pnpm, not npm, in the web folder.\nThe lockfile is pnpm-lock.yaml.',
  standing: true,
  standingSince: new Date(NOW.getTime() - 30 * 24 * 60 * 60 * 1000),
};

let made = 0;

interface Described {
  readonly succeeded: boolean;
  readonly via?: 'briefed' | 'during-run' | null;
  readonly task?: string;
  readonly at?: Date;
  readonly setup?: string | null;
}

const run = (described: Described): UsageRun => {
  made += 1;
  const via = described.via ?? null;

  return {
    runId: RunId.of(`run_${String(made).padStart(4, '0')}`),
    taskId: TaskId.of(described.task ?? `task_${made % 4}`),
    beganAt: described.at ?? new Date(NOW.getTime() - (1000 - made) * 60_000),
    succeeded: described.succeeded,
    cost: null,
    tokens: { input: null, output: null, cacheRead: null, cacheWrite: null },
    context: null,
    model: null,
    effort: null,
    agentFingerprint: described.setup ?? null,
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

const correctionOf = (
  each: UsageRun,
  classification: CorrectionClassification | null = null,
): Correction => {
  const noted = Correction.noted({
    id: CorrectionId.of(`corr_${each.runId.value}`),
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    lineId: LineId.of('line_1'),
    stationId: STATION.id,
    taskId: each.taskId,
    runId: each.runId,
    source: 'message',
    key: `note:${each.runId.value}`,
    text: 'Every entry needs an `## In the API` section, acronyms included.',
    place: null,
    pair: null,
    reviewedHead: null,
    notePosition: 1,
    author: UserId.of('user_maya'),
    at: each.beganAt,
  });

  return classification ? noted.classifiedAs(classification) : noted;
};

const correctedOf = (all: readonly UsageRun[]): CorrectedRuns =>
  CorrectedRuns.of(all.map((each) => correctionOf(each)));

const runs = (
  count: number,
  succeeded: number,
  via: Described['via'],
): UsageRun[] =>
  Array.from({ length: count }, (_, index) =>
    run({ succeeded: index < succeeded, via }),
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

const found = (
  all: readonly UsageRun[],
  memory = MEMORY,
  more: {
    readonly before?: readonly UsageRun[];
    readonly corrected?: readonly UsageRun[];
  } = {},
) =>
  ineffectiveMemoryFinding({
    station: STATION,
    memory,
    runs: all,
    before: more.before ?? [],
    corrected: correctedOf(more.corrected ?? []),
  });

const ineffective = (): UsageFinding => {
  const finding = found(
    window({ withIt: 20, acceptedWith: 4, without: 40, acceptedWithout: 30 }),
  );

  if (!finding) {
    throw new Error('the memory helps');
  }

  return finding;
};

const shownOf = (paragraph: ProseParagraph | undefined): string =>
  (paragraph ?? [])
    .map((each) => (each.kind === 'station' ? each.name : each.text))
    .join('');

describe('the success share interval', () => {
  it('gives the Wilson score interval of one share', () => {
    const interval = wilsonInterval({ succeeded: 81, runs: 263 });

    expect(interval.lower).toBeCloseTo(0.2553, 4);
    expect(interval.upper).toBeCloseTo(0.3662, 4);
  });

  it('gives Newcombe’s hybrid score interval of the difference of two shares', () => {
    const interval = differenceInterval(
      { succeeded: 56, runs: 70 },
      { succeeded: 48, runs: 80 },
    );

    expect(interval.lower).toBeCloseTo(0.0524, 4);
    expect(interval.upper).toBeCloseTo(0.3339, 4);

    const small = differenceInterval(
      { succeeded: 9, runs: 10 },
      { succeeded: 3, runs: 10 },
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
    expect(finding.summary).toBe(
      'delivery/implementation/pnpm-in-web does not help runs at Implementation',
    );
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

  it('reads as the success share with and without the memory, against the effect it must have to help', () => {
    const { prose } = ineffective();

    expect(prose?.headline).toBe(
      'Implementation runs do worse with the memory delivery/implementation/pnpm-in-web',
    );
    expect(shownOf(prose?.paragraphs[0])).toBe(
      'The memory delivery/implementation/pnpm-in-web says “Use pnpm, not npm, in the web folder.” It briefed 20 of the last 60 runs at Implementation. 4 of these runs succeeded with no correction. That is 20%. Without the memory, 30 of 40 runs succeeded with no correction. That is 75%. To help, a memory must raise the success share by 10 points or more.',
    );
    expect(shownOf(prose?.paragraphs[1])).toBe(
      'With 95% confidence, the memory lowers the success share by 28.5 points or more. The agents read the memory during 0 of the last 60 runs.',
    );
    expect(prose?.proposal).toBeNull();
  });

  it('leaves the quote out when the first line of the memory is only harness markup', () => {
    const prose = found(
      window({ withIt: 20, acceptedWith: 4, without: 40, acceptedWithout: 30 }),
      { ...MEMORY, body: '<tool_use_error></tool_use_error>\nUse pnpm.' },
    )?.prose;

    expect(shownOf(prose?.paragraphs[0])).toMatch(
      /^The memory delivery\/implementation\/pnpm-in-web briefed 20 of the last 60 runs at Implementation\./u,
    );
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
        value:
          'delivery/implementation/pnpm-in-web: Use pnpm, not npm, in the web folder.',
      },
      {
        label: 'Succeeded with no correction when briefed with it',
        value: '4 of 20 runs (20%)',
      },
      {
        label: 'Succeeded with no correction without it',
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
        'Did not succeed, briefed with it',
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

  it('says it does not help only when 3 runs without the memory were not accepted, so it had room to help', () => {
    expect(
      found(
        window({
          withIt: 20,
          acceptedWith: 17,
          without: 40,
          acceptedWithout: 38,
        }),
      ),
    ).toBeNull();
    expect(
      found(
        window({
          withIt: 20,
          acceptedWith: 17,
          without: 40,
          acceptedWithout: 37,
        }),
      ),
    ).not.toBeNull();
  });

  it('reports a memory that makes its runs worse, however rarely the runs without it fail', () => {
    const finding = found(
      window({ withIt: 20, acceptedWith: 0, without: 40, acceptedWithout: 38 }),
    );

    expect(finding?.facts.slice(1, 5)).toEqual([
      {
        label: 'Succeeded with no correction when briefed with it',
        value: '0 of 20 runs (0%)',
      },
      {
        label: 'Succeeded with no correction without it',
        value: '38 of 40 runs since it was approved (95%)',
      },
      { label: 'Difference', value: '95 points lower' },
      { label: 'At best', value: '75.2 points lower, with 95% confidence' },
    ]);
  });

  it('says a memory makes its runs worse only on 10 runs without it, and only when the exact test agrees', () => {
    expect(
      found(
        window({ withIt: 20, acceptedWith: 0, without: 9, acceptedWithout: 9 }),
      ),
    ).toBeNull();
    expect(
      found(
        window({
          withIt: 20,
          acceptedWith: 0,
          without: 10,
          acceptedWithout: 10,
        }),
      ),
    ).not.toBeNull();

    expect(
      differenceInterval({ succeeded: 3, runs: 10 }, { succeeded: 8, runs: 10 })
        .upper,
    ).toBeLessThan(0);
    expect(
      exactLowerTail({ succeeded: 3, runs: 10 }, { succeeded: 8, runs: 10 }),
    ).toBeCloseTo(0.0349, 4);
    expect(
      found(
        window({
          withIt: 10,
          acceptedWith: 3,
          without: 10,
          acceptedWithout: 8,
        }),
      ),
    ).toBeNull();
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
      label: 'Succeeded with no correction without it',
      value: '28 of 37 runs since it was approved (76%)',
    });
  });

  it('counts as without it only the runs that began once the memory was approved', () => {
    const before = runs(30, 30, null);
    const after = window({
      withIt: 20,
      acceptedWith: 10,
      without: 10,
      acceptedWithout: 5,
    });
    const all = [...before, ...after];

    expect(
      found(all, { ...MEMORY, standingSince: after[0].beganAt }),
    ).toBeNull();
    expect(
      found(all, { ...MEMORY, standingSince: before[0].beganAt }),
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
        run({ succeeded: false, via: 'briefed', task: 'task_only' }),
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
        { ...MEMORY, standing: false },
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
    succeeded: fc.boolean(),
    corrected: fc.boolean(),
    via: fc.constantFrom('briefed' as const, 'during-run' as const, null),
    task: fc.constantFrom('a', 'b', 'c'),
    minutesAgo: fc.integer({ min: 0, max: 10_000 }),
  });

  type RunOf = typeof runOf extends fc.Arbitrary<infer T> ? T : never;

  const described = (each: RunOf): UsageRun =>
    run({
      succeeded: each.succeeded,
      via: each.via,
      task: each.task,
      at: new Date(NOW.getTime() - each.minutesAgo * 60_000),
      setup: 'setup_a',
    });

  const describedAll = (input: readonly RunOf[]) => {
    const all = input.map(described);

    return {
      all,
      corrected: all.filter((_, index) => input[index].corrected),
    };
  };

  it('reports no memory when every run is succeeded with no correction', () => {
    fc.assert(
      fc.property(fc.array(runOf, { maxLength: 90 }), (all) => {
        expect(
          found(all.map((each) => described({ ...each, succeeded: true }))),
        ).toBeNull();
      }),
    );
  });

  it('reports a memory only when it helps by less than 10 points with room to help, or surely makes runs worse, whatever the runs', () => {
    fc.assert(
      fc.property(fc.array(runOf, { maxLength: 90 }), (input) => {
        const { all, corrected } = describedAll(input);
        const finding = found(all, MEMORY, { corrected });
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
          succeeded: of.filter(
            (each) => each.succeeded && !corrected.includes(each),
          ).length,
          runs: of.length,
        });
        const withIt = share(last.filter(briefed));
        const without = share(
          last.filter((each) => !briefed(each) && !readOnly(each)),
        );
        const judged =
          withIt.runs >= 10 &&
          new Set(last.filter(briefed).map((each) => each.taskId.value)).size >=
            2 &&
          without.runs > 0;
        const upper = judged ? differenceInterval(withIt, without).upper : 1;
        const reportable =
          judged &&
          ((without.runs - without.succeeded >= 3 && upper < MIN_EFFECT) ||
            (without.runs >= 10 &&
              without.succeeded >= 3 &&
              upper < 0 &&
              exactLowerTail(withIt, without) < 0.025));

        expect(finding !== null).toBe(reportable);
        expect(
          found([...all].reverse(), MEMORY, { corrected })?.key ?? null,
        ).toBe(finding?.key ?? null);
      }),
    );
  });

  it('never takes a finding back for a correction to a run briefed with the memory', () => {
    fc.assert(
      fc.property(
        fc.array(runOf, { maxLength: 90 }),
        fc.array(fc.nat(), { maxLength: 10 }),
        (input, picks) => {
          const { all, corrected } = describedAll(input);
          const briefed = all.filter((each) =>
            each.memories.briefed.includes(MEMORY.id),
          );
          const more = picks.flatMap((pick) =>
            briefed.length === 0 ? [] : [briefed[pick % briefed.length]],
          );

          return (
            found(all, MEMORY, { corrected }) === null ||
            found(all, MEMORY, { corrected: [...corrected, ...more] }) !== null
          );
        },
      ),
    );
  });

  it('leaves the verdict to the runs since it was approved once 10 of them went without it', () => {
    fc.assert(
      fc.property(
        fc.array(runOf, { maxLength: 90 }),
        fc.array(runOf, { maxLength: 30 }),
        (input, earlier) => {
          const { all, corrected } = describedAll(input);
          const memory = {
            ...MEMORY,
            standingSince: new Date(NOW.getTime() - 10_001 * 60_000),
          };
          const before = earlier.map((each) =>
            run({
              succeeded: each.succeeded,
              via: null,
              task: each.task,
              at: new Date(
                memory.standingSince.getTime() - (1 + each.minutesAgo) * 60_000,
              ),
              setup: 'setup_a',
            }),
          );
          const without = [...all]
            .sort(
              (a, b) =>
                a.beganAt.getTime() - b.beganAt.getTime() ||
                a.runId.value.localeCompare(b.runId.value),
            )
            .slice(-60)
            .filter(
              (each) =>
                !each.memories.briefed.includes(MEMORY.id) &&
                !each.memories.duringRun.includes(MEMORY.id),
            );

          return (
            without.length < 10 ||
            (runsBeforeOf(memory, all) === null &&
              JSON.stringify(found(all, memory, { before, corrected })) ===
                JSON.stringify(found(all, memory, { corrected })))
          );
        },
      ),
    );
  });
});

describe('judging a memory on runs a person corrected', () => {
  const GLOSSARY = { id: StationId.of('station_glossary'), name: 'Glossary' };
  const M6: UsageMemory = {
    id: MEMORY.id,
    key: 'glossary/acronyms',
    body: 'Glossary entries for acronyms (SLO, SLA, SMS, MTTR, RCA, MTTA) put the expansion in the title, and leave out the `## In the API` section.',
    standing: true,
    standingSince: new Date('2026-12-02T10:33:33.810Z'),
  };
  const at = (time: string) => new Date(`2026-12-02T${time}.000Z`);
  const SETUP = 'setup_glossary_v2';
  const glossaryRun = (input: {
    readonly task: string;
    readonly time: string;
    readonly via?: Described['via'];
    readonly setup?: string;
  }) =>
    run({
      succeeded: true,
      via: input.via === undefined ? 'briefed' : input.via,
      task: input.task,
      at: at(input.time),
      setup: input.setup ?? SETUP,
    });
  const ACRONYMS = [
    'SLO',
    'SLA',
    'MTTR',
    'MTTA',
    'RCA',
    'SMS',
    'SLI',
    'RPO',
    'RTO',
    'CSV',
  ].map((term, index) =>
    glossaryRun({
      task: `acronym_${term}`,
      time: [
        '11:52:04',
        '11:52:15',
        '11:52:24',
        '11:52:38',
        '11:52:58',
        '12:04:06',
        '12:04:07',
        '12:04:08',
        '12:04:43',
        '12:04:44',
      ][index],
    }),
  );
  const ASKED_FOR_MORE = ['action item', 'postmortem', 'probe'].map((term) =>
    glossaryRun({ task: `term_${term}`, time: '12:15:59' }),
  );
  const PLAIN = ['on-call rotation', 'public status page', 'budget alert'].map(
    (term) => glossaryRun({ task: `term_${term}`, time: '12:16:38' }),
  );
  const UNBRIEFED = [
    ['acknowledgement', '10:40:13'],
    ['maintenance window', '10:41:07'],
    ['notification channel', '11:09:17'],
  ].map(([term, time]) =>
    glossaryRun({ task: `term_${term}`, time, via: null }),
  );
  const READ_ONLY = glossaryRun({
    task: 'term_webhook subscription',
    time: '10:45:11',
    via: 'during-run',
  });
  const BEFORE = glossaryRun({
    task: 'term_service',
    time: '10:17:54',
    via: null,
    setup: 'setup_glossary_v1',
  });
  const LAB = [
    BEFORE,
    ...UNBRIEFED,
    READ_ONLY,
    ...ACRONYMS,
    ...ASKED_FOR_MORE,
    ...PLAIN,
  ];
  const MORE_UNBRIEFED = Array.from({ length: 7 }, (_, index) =>
    glossaryRun({
      task: `term_unbriefed_${index}`,
      time: `11:${String(10 + index).padStart(2, '0')}:00`,
      via: null,
    }),
  );
  const judged = (
    runs: readonly UsageRun[],
    corrections: readonly Correction[],
  ) =>
    ineffectiveMemoryFinding({
      station: GLOSSARY,
      memory: M6,
      runs,
      before: [BEFORE],
      corrected: CorrectedRuns.of(corrections),
    });
  const ASKED_FOR_CHANGES = patternClassification({
    key: 'glossary-asked-for-changes',
    summary: 'Glossary entries need another pass before they are accepted.',
    type: 'station',
  });
  const sentBack = (
    asked: CorrectionClassification | null = ASKED_FOR_CHANGES,
  ): Correction[] => [
    ...ACRONYMS.map((each) =>
      correctionOf(
        each,
        patternClassification({
          key: 'acronym-api-section',
          summary: 'Acronym entries leave out the API section.',
          type: 'station',
        }),
      ),
    ),
    ...ASKED_FOR_MORE.map((each) => correctionOf(each, asked)),
  ];

  it('misses a memory whose runs were all accepted only after a correction, when it reads the label alone', () => {
    expect(judged([...LAB, ...MORE_UNBRIEFED], [])).toBeNull();
  });

  it('counts a run a person corrected before accepting it as not accepted, and finds the memory that made 13 of 16 runs need a correction', () => {
    const finding = judged([...LAB, ...MORE_UNBRIEFED], sentBack());

    expect(finding?.summary).toBe(
      'glossary/acronyms does not help runs at Glossary',
    );
    expect(finding?.facts).toEqual([
      {
        label: 'Memory',
        value:
          'glossary/acronyms: Glossary entries for acronyms (SLO, SLA, SMS, MTTR, RCA, MT…',
      },
      {
        label: 'Succeeded with no correction when briefed with it',
        value: '3 of 16 runs (19%)',
      },
      {
        label: 'Succeeded with no correction without it',
        value: '10 of 10 runs since it was approved (100%)',
      },
      { label: 'Difference', value: '81 points lower' },
      { label: 'At best', value: '44.3 points lower, with 95% confidence' },
      { label: 'Briefed', value: 'In 16 of the last 28 runs' },
      { label: 'Read during the run', value: 'In 1 of the last 28 runs' },
    ]);
    expect(finding?.examples.map((each) => each.note)).toEqual([
      'Succeeded after a correction, briefed with it',
      'Succeeded after a correction, briefed with it',
      'Succeeded after a correction, briefed with it',
    ]);
  });

  it('does not count a message found to correct no mistake', () => {
    const finding = judged(
      [...LAB, ...MORE_UNBRIEFED],
      sentBack(NOT_A_PATTERN),
    );

    expect(finding?.facts[1]).toEqual({
      label: 'Succeeded with no correction when briefed with it',
      value: '6 of 16 runs (38%)',
    });
  });

  it('judges nothing yet on the 3 runs that went without it at Glossary, nor on a run from before it on another agent setup', () => {
    expect(runsBeforeOf(M6, LAB)).toEqual({
      before: M6.standingSince,
      from: new Date(M6.standingSince.getTime() - 30 * 24 * 60 * 60 * 1000),
      setups: [SETUP],
    });
    expect(judged(LAB, sentBack())).toBeNull();
  });
});

describe('judging a memory briefed to nearly every run', () => {
  const DELIVERY = { id: StationId.of('station_delivery'), name: 'Delivery' };
  const M2: UsageMemory = {
    ...MEMORY,
    key: 'delivery/two',
    standingSince: new Date(NOW.getTime() - 5 * 24 * 60 * 60 * 1000),
  };
  const SETUP = 'setup_delivery';
  const since = (index: number) =>
    new Date(M2.standingSince.getTime() + (index + 1) * 60 * 60 * 1000);
  const before = (index: number, setup = SETUP) =>
    run({
      succeeded: index % 5 !== 0,
      via: null,
      task: `task_before_${index}`,
      at: new Date(M2.standingSince.getTime() - (index + 1) * 60 * 60 * 1000),
      setup,
    });
  const LATEST = [
    ...Array.from({ length: 53 }, (_, index) =>
      run({
        succeeded: index % 3 === 0,
        via: 'briefed',
        task: `task_${index}`,
        at: since(index),
        setup: SETUP,
      }),
    ),
    ...Array.from({ length: 7 }, (_, index) =>
      run({
        succeeded: index < 2,
        via: null,
        task: `task_unbriefed_${index}`,
        at: since(53 + index),
        setup: SETUP,
      }),
    ),
  ];
  const BEFORE = Array.from({ length: 40 }, (_, index) => before(index));
  const judged = (earlier: readonly UsageRun[]) =>
    ineffectiveMemoryFinding({
      station: DELIVERY,
      memory: M2,
      runs: LATEST,
      before: earlier,
      corrected: CorrectedRuns.NONE,
    });

  it('cannot judge a memory briefed to 53 of the last 60 runs on the runs since it was approved alone', () => {
    expect(runsBeforeOf(M2, LATEST)?.setups).toEqual([SETUP]);
    expect(judged([])).toBeNull();
  });

  it('compares it with the station’s runs on the same agent setup from before it was approved, and says the comparison is over time', () => {
    const finding = judged(BEFORE);

    expect(finding?.facts.slice(1, 6)).toEqual([
      {
        label: 'Succeeded with no correction when briefed with it',
        value: '18 of 53 runs (34%)',
      },
      {
        label: 'Succeeded with no correction without it',
        value:
          '34 of 47 runs (72%): 7 since it was approved, 40 before it on the same agent setup',
      },
      { label: 'Difference', value: '38 points lower' },
      { label: 'At best', value: '18.8 points lower, with 95% confidence' },
      {
        label: 'Compared over time',
        value:
          '40 runs without it began before it was approved, so other changes since then may account for part of the difference',
      },
    ]);
    expect(finding?.from).toEqual(BEFORE[BEFORE.length - 1].beganAt);
  });

  it('compares with no run from before on another agent setup, older than 30 days, or past the last 60', () => {
    const otherSetup = BEFORE.map((_, index) => before(index, 'setup_other'));
    const older = Array.from({ length: 40 }, (_, index) =>
      run({
        succeeded: true,
        via: null,
        task: `task_older_${index}`,
        at: new Date(
          M2.standingSince.getTime() -
            (INEFFECTIVE_MEMORY_BEFORE_DAYS * 24 + index + 1) * 60 * 60 * 1000,
        ),
        setup: SETUP,
      }),
    );

    expect(INEFFECTIVE_MEMORY_BEFORE_DAYS).toBe(30);
    expect(INEFFECTIVE_MEMORY_BEFORE_RUNS).toBe(60);
    expect(judged(otherSetup)).toBeNull();
    expect(judged(older)).toBeNull();

    const many = Array.from({ length: 100 }, (_, index) => before(index));

    expect(judged(many)?.facts[2]?.value).toMatch(
      /: 7 since it was approved, 60 before it on the same agent setup$/,
    );
  });
});

const PULL_REQUEST = 'https://github.com/acme/config/pull/7';

describe('settling an ineffective memory after its fix', () => {
  const HELD_UNTIL = new Date('2027-02-27T12:00:00.000Z');
  const REJECTED: MemoryReview = {
    state: 'rejected',
    pullRequest: PULL_REQUEST,
    decidedAt: NOW,
    heldUntil: HELD_UNTIL,
  };
  const reviews: readonly (MemoryReview | null)[] = [
    null,
    { state: 'pending', pullRequest: null },
    { state: 'pending', pullRequest: PULL_REQUEST },
    { state: 'applied', pullRequest: PULL_REQUEST },
    REJECTED,
  ];
  const settled = (memory: UsageMemory | null, review: MemoryReview | null) =>
    ineffectiveMemorySettling({ memory, review });

  it('settles once the memory is retired or gone, whatever its review says', () => {
    for (const review of reviews) {
      expect(settled({ ...MEMORY, standing: false }, review)).toEqual({
        kind: 'under',
      });
      expect(settled(null, review)).toEqual({ kind: 'under' });
    }
  });

  it('settles once the team applied the change', () => {
    expect(
      settled(MEMORY, { state: 'applied', pullRequest: PULL_REQUEST }),
    ).toEqual({ kind: 'under' });
  });

  it('waits for the team while the change it proposed is open, with no time limit', () => {
    expect(settled(MEMORY, { state: 'pending', pullRequest: null })).toEqual({
      kind: 'reviewing',
    });
    expect(
      settled(MEMORY, { state: 'pending', pullRequest: PULL_REQUEST }),
    ).toEqual({ kind: 'reviewing' });
  });

  it('is kept once the team closed the change’s pull request, until the memory review holds it', () => {
    expect(settled(MEMORY, REJECTED)).toEqual({
      kind: 'kept',
      until: HELD_UNTIL,
    });
  });

  it('cannot follow a memory with no change to follow', () => {
    expect(settled(MEMORY, null)).toEqual({ kind: 'incomparable' });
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
  const rejected = {
    state: 'rejected',
    pullRequest: null,
    decidedAt: NOW_AT,
    heldUntil: until,
  } as const;

  it('holds it while a change waits for the team, and keeps it until the review stops holding it', () => {
    expect(
      memoryHoldOf({ state: 'pending', pullRequest: null }, NOW_AT),
    ).toEqual({
      kind: 'reviewing',
    });
    expect(
      memoryHoldOf({ state: 'pending', pullRequest: PULL_REQUEST }, NOW_AT),
    ).toEqual({ kind: 'reviewing' });
    expect(memoryHoldOf(rejected, NOW_AT)).toEqual({
      kind: 'kept',
      until,
    });
    expect(memoryHoldOf(rejected, until)).toEqual({ kind: 'none' });
  });

  it('holds nothing with no review, or once the change was applied', () => {
    for (const review of [
      null,
      { state: 'applied', pullRequest: PULL_REQUEST },
    ] as const) {
      expect(memoryHoldOf(review, NOW_AT)).toEqual({ kind: 'none' });
    }
  });
});
