import type {
  CorrectionGrouperPort,
  Grouping,
  GroupingRequest,
} from '@maintenance/application/ports/correction-grouper.port';
import type {
  GroupingHeldNotice,
  GroupingNoticesPort,
} from '@maintenance/application/ports/grouping-notices.port';
import type {
  LinesPort,
  MaintainedLine,
} from '@maintenance/application/ports/lines.port';
import type {
  CorrectedTask,
  ProducingRun,
  WorkPort,
} from '@maintenance/application/ports/work.port';
import { GroupCorrections } from '@maintenance/application/services/group-corrections.service';
import { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import {
  ESTIMATED_SESSION_USD,
  GroupingSpend,
  groupingCapOf,
  reported,
} from '@maintenance/domain/aggregates/grouping-spend.aggregate';
import { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import { TaskGrouping } from '@maintenance/domain/aggregates/task-grouping.aggregate';
import { TaskGroupingVersionConflictError } from '@maintenance/domain/exceptions/task-grouping-version-conflict.error';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { GroupingSpendRepository } from '@maintenance/domain/repositories/grouping-spend.repository';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import type { TaskGroupingRepository } from '@maintenance/domain/repositories/task-grouping.repository';
import { TWIN_REASON } from '@maintenance/domain/services/correction-twins';
import {
  type CorrectionClassification,
  NOT_A_PATTERN,
  type PatternNaming,
  patternClassification,
} from '@maintenance/domain/value-objects/correction-classification.vo';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { CorrectionPair } from '@maintenance/domain/value-objects/correction-pair.vo';
import { CorrectionPlace } from '@maintenance/domain/value-objects/correction-place.vo';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { UsageFinding } from '@maintenance/domain/value-objects/usage-finding.vo';
import { telemetryInMemory } from '@shared-kernel/application/ports/telemetry.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-10T12:00:00.000Z');
const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const WORKSPACE = WorkspaceId.of('ws_1');
const TEAM = TeamId.of('team_1');
const LINE = LineId.of('line_1');
const TASK = TaskId.of('task_1');
const BUILD = StationId.of('station_build');
const WRITER = StationId.of('station_writer');
const API = Repository.of('acme/api');
const CHARGE = reported({ amount: 0.4, currency: 'USD' });

const ago = (ms: number): Date => new Date(NOW.getTime() - ms);

const said = (
  id: string,
  over: Partial<Parameters<typeof Correction.noted>[0]> = {},
): Correction =>
  Correction.noted({
    id: CorrectionId.of(id),
    workspaceId: WORKSPACE,
    teamId: TEAM,
    lineId: LINE,
    stationId: BUILD,
    taskId: TASK,
    runId: RunId.of('run_1'),
    source: 'message',
    key: `note:${id}`,
    text: `The words of ${id}`,
    place: null,
    pair: null,
    reviewedHead: null,
    notePosition: 1,
    author: null,
    at: ago(MINUTE_MS),
    ...over,
  });

const naming = (key: string, over: Partial<PatternNaming> = {}) => ({
  key,
  summary: `Agents make the mistake ${key}`,
  type: 'codebase' as const,
  ...over,
});

const patternOf = (
  key: string,
  corrections: readonly string[],
  over: Partial<Parameters<typeof Pattern.ofCorrection>[0]> = {},
): Pattern => {
  const members = corrections.map((id, nth) => ({
    correctionId: CorrectionId.of(id),
    taskId: TaskId.of(`task_of_${id}`),
    stationId: BUILD,
    at: ago(DAY_MS - nth * MINUTE_MS),
    by: 'person' as const,
    revert: false,
  }));

  return members.slice(1).reduce(
    (pattern, member) => pattern.joined(member, true),
    Pattern.ofCorrection({
      id: PatternId.of(`pattern_${key}`),
      workspaceId: WORKSPACE,
      teamId: TEAM,
      lineId: LINE,
      ...naming(key),
      member: present(members[0]),
      surfaces: true,
      ...over,
    }),
  );
};

const answering = (
  classifications: Readonly<Record<string, CorrectionClassification>>,
  sameMistakes: Extract<Grouping, { status: 'grouped' }>['sameMistakes'] = [],
): Grouping => ({
  status: 'grouped',
  classifications: new Map(Object.entries(classifications)),
  sameMistakes,
  charge: CHARGE,
});

// A grouping as it is stored once it is saved: one version on.
const again = (
  { round, isDecided, pending, job, version }: TaskGrouping,
  over: { readonly pending?: boolean } = {},
): TaskGrouping =>
  TaskGrouping.rehydrate({
    taskId: TASK,
    workspaceId: WORKSPACE,
    teamId: TEAM,
    lineId: LINE,
    round,
    decided: isDecided,
    pending,
    job,
    version: version + 1,
    ...over,
  });

const sorting = (input: {
  corrections?: readonly Correction[];
  patterns?: readonly Pattern[];
  answer?: Grouping | Error;
  // The corrections whose cause Spotlight still reads on GitHub.
  reading?: readonly string[];
  runs?: readonly ProducingRun[];
  line?: Partial<MaintainedLine> | null;
  task?: null;
  linesOfTeam?: number;
  spend?: GroupingSpend;
  // Recorded while the round waits for the lock on the task's grouping, one each time.
  late?: readonly Correction[];
  // What happens while the grouper answers.
  meanwhile?: (grouping: TaskGrouping) => TaskGrouping;
}) => {
  const corrections = new Map(
    (input.corrections ?? []).map((each) => [each.id.value, each]),
  );
  const patterns = new Map(
    (input.patterns ?? []).map((each) => [each.id.value, each]),
  );
  const clock = { at: NOW };
  const asked: GroupingRequest[] = [];
  const notices: GroupingHeldNotice[] = [];
  const locked: LineId[] = [];
  // What touched the patterns and corrections of the line, in order.
  const touched: ('asked' | 'locked' | 'read' | 'written')[] = [];
  const store = {
    late: [...(input.late ?? [])],
    grouping: TaskGrouping.decided({
      taskId: TASK,
      workspaceId: WORKSPACE,
      teamId: TEAM,
      lineId: LINE,
    }),
    spend:
      input.spend ??
      GroupingSpend.none({ teamId: TEAM, workspaceId: WORKSPACE, at: NOW }),
  };
  let made = 0;
  const line =
    input.line === null
      ? null
      : partial<MaintainedLine>({ id: LINE, enabled: true, ...input.line });
  const keep = async (pattern: Pattern) => {
    touched.push('written');

    if (pattern.isWithdrawn) {
      patterns.delete(pattern.id.value);
    } else {
      patterns.set(pattern.id.value, pattern);
    }
  };
  const service = new GroupCorrections(
    partial<TaskGroupingRepository>({
      nextDue: async (now) =>
        store.grouping.isDue(now) ? store.grouping : null,
      ofTask: async (taskId) => (taskId.equals(TASK) ? store.grouping : null),
      ofTaskLocked: async (taskId) => {
        const late = store.late.shift();

        if (late) {
          corrections.set(late.id.value, late);
        }

        return taskId.equals(TASK) ? store.grouping : null;
      },
      // Like the real one: only over the version it was read at.
      save: async (saved) => {
        if (saved.version !== store.grouping.version) {
          throw new TaskGroupingVersionConflictError();
        }

        store.grouping = again(saved);
      },
    }),
    partial<CorrectionRepository>({
      ofTask: async (taskId) =>
        [...corrections.values()].filter((each) => each.taskId.equals(taskId)),
      find: async (ids) =>
        [...corrections.values()].filter((each) =>
          ids.some((id) => id.equals(each.id)),
        ),
      causeBeingRead: async (ids) =>
        new Set(
          ids
            .map((each) => each.value)
            .filter((id) => input.reading?.includes(id)),
        ),
      save: async (correction) => {
        touched.push('written');
        corrections.set(correction.id.value, correction);
      },
    }),
    partial<PatternRepository>({
      ofLine: async () => {
        touched.push('read');

        return [...patterns.values()];
      },
      ofLineLocked: async (lineId) => {
        locked.push(lineId);
        touched.push('locked');

        return [...patterns.values()];
      },
      lockLines: async (lineIds) => {
        locked.push(...lineIds);
        touched.push('locked');
      },
      withKey: async (lineId, source, key) => {
        touched.push('read');

        return (
          [...patterns.values()].find(
            (each) =>
              each.lineId.equals(lineId) &&
              each.source === source &&
              each.key === key,
          ) ?? null
        );
      },
      add: keep,
      save: keep,
    }),
    partial<GroupingSpendRepository>({
      month: async () => store.spend,
      holding: async (_teamId, session) =>
        store.spend.holds(session) ? store.spend : null,
      save: async (spend) => {
        store.spend = spend;
      },
    }),
    partial<CorrectionGrouperPort>({
      group: async (request) => {
        asked.push(request);
        touched.push('asked');
        store.grouping = input.meanwhile?.(store.grouping) ?? store.grouping;

        if (input.answer instanceof Error) {
          throw input.answer;
        }

        return input.answer ?? answering({});
      },
      roundOf: ({ purpose, key }) =>
        purpose === 'grouping' ? { taskId: TASK, round: Number(key) } : null,
    }),
    partial<LinesPort>({
      line: async () => line,
      countOfTeam: async () => input.linesOfTeam ?? 1,
    }),
    partial<WorkPort>({
      task: async () =>
        input.task === null
          ? null
          : partial<CorrectedTask>({ title: 'Add the settings page' }),
      producingRuns: async () => [...(input.runs ?? [])],
    }),
    partial<GroupingNoticesPort>({
      held: async (notice) => {
        notices.push(notice);
      },
    }),
    {
      generate: () => {
        made += 1;

        return `pattern_new_${made}`;
      },
    },
    { now: () => clock.at, sleep: async () => {} },
    { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
    { inTransaction: (work) => work() },
    { report: () => {} },
    telemetryInMemory(),
  );

  return {
    service,
    store,
    clock,
    asked,
    notices,
    locked,
    touched,
    corrections,
    sorted: async () => {
      await service.processDue();
      await service.idle();
    },
    // Each pattern by its key, with the corrections it holds.
    held: () =>
      [...patterns.values()].map((each) => [
        each.key,
        each.members.map((member) => member.correctionId.value),
      ]),
    pattern: (key: string) =>
      present([...patterns.values()].find((each) => each.key === key)),
    correction: (id: string) => present(corrections.get(id)),
  };
};

describe('sorting the corrections of a task into patterns', () => {
  it('starts a pattern for a new mistake, adds to a known one, leaves out what is no mistake, and keeps what the answer says nothing of for a next round', async () => {
    const at = ago(5 * MINUTE_MS);
    const sort = sorting({
      corrections: [
        said('corr_new', { at }),
        said('corr_known', { source: 'agent-review' }),
        said('corr_thanks'),
        said('corr_unanswered'),
      ],
      patterns: [patternOf('null-check', ['corr_old'])],
      answer: answering({
        corr_new: patternClassification(naming('long-names')),
        corr_known: patternClassification(naming('null-check')),
        corr_thanks: NOT_A_PATTERN,
      }),
    });

    await sort.sorted();

    expect(sort.held()).toEqual([
      ['null-check', ['corr_old', 'corr_known']],
      ['long-names', ['corr_new']],
    ]);
    expect(sort.pattern('long-names')).toMatchObject({
      id: PatternId.of('pattern_new_1'),
      workspaceId: WORKSPACE,
      teamId: TEAM,
      lineId: LINE,
      summary: 'Agents make the mistake long-names',
      type: 'codebase',
      concerns: 'change',
      members: [
        {
          correctionId: CorrectionId.of('corr_new'),
          taskId: TASK,
          stationId: BUILD,
          at,
          by: 'person',
          revert: false,
        },
      ],
    });
    expect(sort.pattern('null-check').members[1]?.by).toBe('agent');
    expect(
      ['corr_new', 'corr_known', 'corr_thanks', 'corr_unanswered'].map(
        (id) => sort.correction(id).classification?.verdict,
      ),
    ).toEqual(['pattern', 'pattern', 'none', undefined]);
    // The answer says nothing of a correction that came after its session was asked, just as of one it forgot, so neither is closed as no mistake: no session has judged it.
    expect(sort.store.grouping).toMatchObject({ pending: true, round: 2 });
  });

  it('puts one correction into each pattern it names, and into one only once', async () => {
    const sort = sorting({
      corrections: [said('corr_1')],
      patterns: [
        patternOf('no-null-check', ['corr_a']),
        patternOf('null-check', ['corr_b', 'corr_c']),
      ],
      answer: answering(
        {
          corr_1: patternClassification([
            naming('no-null-check'),
            naming('null-check'),
            naming('long-names'),
          ]),
        },
        [{ key: 'no-null-check', into: 'null-check', why: 'Both miss it' }],
      ),
    });

    await sort.sorted();

    expect(sort.held()).toEqual([
      ['null-check', ['corr_b', 'corr_c', 'corr_a', 'corr_1']],
      ['long-names', ['corr_1']],
    ]);
    expect(sort.pattern('null-check').merges).toMatchObject([
      { reason: 'Both miss it' },
    ]);
  });

  it('puts two corrections of one round that name the same new mistake into one pattern', async () => {
    const sort = sorting({
      corrections: [said('corr_1'), said('corr_2')],
      answer: answering({
        corr_1: patternClassification(naming('long-names')),
        corr_2: patternClassification(naming('long-names')),
      }),
    });

    await sort.sorted();

    expect(sort.held()).toEqual([['long-names', ['corr_1', 'corr_2']]]);
  });

  it('follows a pattern through each one that took it in, also when two name each other', async () => {
    const sort = sorting({
      corrections: [said('corr_1')],
      patterns: ['one', 'two', 'three'].map((key) =>
        patternOf(key, [`corr_${key}`]),
      ),
      answer: answering({ corr_1: patternClassification(naming('one')) }, [
        { key: 'one', into: 'two' },
        { key: 'two', into: 'three' },
        { key: 'three', into: 'one' },
        { key: 'gone', into: 'one' },
      ]),
    });

    await sort.sorted();

    expect(sort.held()).toEqual([
      ['three', ['corr_three', 'corr_two', 'corr_one', 'corr_1']],
    ]);
  });

  it('merges two patterns that the same words were sorted into, saying why', async () => {
    const text = 'Always check the optional settings for null before use';
    const sort = sorting({
      corrections: [
        said('corr_1', { text }),
        said('corr_other', { text, taskId: TaskId.of('task_other') }),
      ],
      patterns: [patternOf('null-check', ['corr_other'])],
      answer: answering({
        corr_1: patternClassification(naming('unchecked-settings')),
      }),
    });

    await sort.sorted();

    expect(sort.held()).toEqual([['null-check', ['corr_other', 'corr_1']]]);
    expect(sort.pattern('null-check').merges).toMatchObject([
      { reason: TWIN_REASON },
    ]);
  });

  it('counts a review of the pull request’s own text against the run that wrote it', async () => {
    const at = ago(MINUTE_MS);
    const writer = partial<ProducingRun>({
      runId: RunId.of('run_writer'),
      lineId: LINE,
      stationId: WRITER,
      pullRequestWrites: [{ repository: 'acme/api', at: ago(DAY_MS) }],
    });
    const sort = sorting({
      corrections: [
        said('corr_1', {
          source: 'review-comment',
          place: CorrectionPlace.of({ repository: API }),
          notePosition: null,
          at,
        }),
      ],
      runs: [writer],
      answer: answering({
        corr_1: patternClassification(
          naming('empty-description', { concerns: 'pull-request' }),
        ),
      }),
    });

    await sort.sorted();

    expect(sort.correction('corr_1')).toMatchObject({
      runId: writer.runId,
      stationId: WRITER,
    });
    expect(sort.pattern('empty-description')).toMatchObject({
      concerns: 'pull-request',
      members: [{ stationId: WRITER }],
    });
  });

  it('counts one that is about the change too where the change was made, and only its other pattern at the writer', async () => {
    const writer = partial<ProducingRun>({
      runId: RunId.of('run_writer'),
      lineId: LINE,
      stationId: WRITER,
      pullRequestWrites: [{ repository: 'acme/api', at: ago(DAY_MS) }],
    });
    const sort = sorting({
      corrections: [
        said('corr_1', {
          source: 'review-comment',
          place: CorrectionPlace.of({ repository: API }),
          notePosition: null,
        }),
      ],
      runs: [writer],
      answer: answering({
        corr_1: patternClassification([
          naming('empty-description', { concerns: 'pull-request' }),
          naming('null-check'),
        ]),
      }),
    });

    await sort.sorted();

    expect(sort.correction('corr_1').stationId).toEqual(BUILD);
    expect(
      ['empty-description', 'null-check'].map(
        (key) => sort.pattern(key).mainStation,
      ),
    ).toEqual([WRITER, BUILD]);
  });

  it('reads the patterns of the line under its lock, so that two sortings never start one pattern twice', async () => {
    const input = {
      corrections: [said('corr_1')],
      patterns: [
        patternOf('no-null-check', ['corr_a']),
        patternOf('null-check', ['corr_b', 'corr_c']),
      ],
      answer: answering(
        { corr_1: patternClassification(naming('no-null-check')) },
        [{ key: 'no-null-check', into: 'null-check' }],
      ),
    };
    const sort = sorting(input);
    const nightly = sorting(input);

    await sort.sorted();
    await nightly.service.twinsFolded(LINE);

    const answered = sort.touched.slice(sort.touched.indexOf('asked') + 1);

    // The lock comes before all that is read and written once the answer is there.
    expect(answered.indexOf('locked')).toBe(0);
    expect(answered).toEqual(expect.arrayContaining(['read', 'written']));
    expect(nightly.touched).toEqual(['locked', 'read']);
    expect(new Set(sort.locked)).toEqual(new Set([LINE]));
    expect(nightly.locked).toEqual([LINE]);
  });

  it('locks at once every line whose patterns the corrections join, also one the task left since', async () => {
    const before = LineId.of('line_0');
    const sort = sorting({
      corrections: [said('corr_1', { lineId: before }), said('corr_2')],
      answer: answering({
        corr_1: patternClassification(naming('null-check')),
        corr_2: patternClassification(naming('null-check')),
      }),
    });

    await sort.sorted();

    expect(new Set(sort.locked)).toEqual(new Set([LINE, before]));
    expect(sort.touched.filter((each) => each === 'locked')).toHaveLength(1);
  });

  it('keeps what a known pattern is about, whatever the grouper says of it this time (R11-P3-47)', async () => {
    const sort = sorting({
      corrections: [said('corr_1')],
      patterns: [patternOf('null-check', ['corr_old'])],
      answer: answering({
        corr_1: patternClassification(
          naming('null-check', { concerns: 'pull-request' }),
        ),
      }),
    });

    await sort.sorted();

    expect(sort.correction('corr_1').classification).toMatchObject({
      patterns: [{ key: 'null-check', concerns: 'change' }],
    });
  });

  it('keeps what the pattern that took a named one in is about, when both happen in one round', async () => {
    const sort = sorting({
      corrections: [said('corr_1')],
      patterns: [
        patternOf('no-null-check', ['corr_a']),
        patternOf('null-check', ['corr_b', 'corr_c']),
      ],
      answer: answering(
        {
          corr_1: patternClassification(
            naming('no-null-check', { concerns: 'pull-request' }),
          ),
        },
        [{ key: 'no-null-check', into: 'null-check' }],
      ),
    });

    await sort.sorted();

    expect(sort.correction('corr_1').classification).toMatchObject({
      patterns: [{ key: 'no-null-check', concerns: 'change' }],
    });
  });

  it('shows a pattern to the team that is large enough once it took another in, but not while the line is off', async () => {
    for (const [enabled, state] of [
      [true, 'surfaced'],
      [false, 'watching'],
    ] as const) {
      const sort = sorting({
        corrections: [said('corr_1')],
        patterns: [
          patternOf('no-null-check', ['corr_a']),
          patternOf('null-check', ['corr_b', 'corr_c']),
        ],
        line: { enabled },
        answer: answering({}, [{ key: 'no-null-check', into: 'null-check' }]),
      });

      await sort.sorted();

      expect(sort.held()).toEqual([
        ['null-check', ['corr_b', 'corr_c', 'corr_a']],
      ]);
      expect(sort.pattern('null-check').state).toBe(state);
    }
  });

  it('shows no pattern to the team while the line is off', async () => {
    const watched = () =>
      patternOf('null-check', ['corr_a', 'corr_b'], { surfaces: true });

    for (const [enabled, state] of [
      [true, 'surfaced'],
      [false, 'watching'],
    ] as const) {
      const sort = sorting({
        corrections: [said('corr_1')],
        patterns: [watched()],
        line: { enabled },
        answer: answering({
          corr_1: patternClassification(naming('null-check')),
        }),
      });

      await sort.sorted();

      expect(sort.pattern('null-check').state).toBe(state);
    }
  });
});

describe('what the grouper is asked', () => {
  it('reads the corrections not sorted yet, and each known pattern with its latest three examples', async () => {
    const long = 'x'.repeat(601);
    const old = ['corr_a', 'corr_b', 'corr_c', 'corr_d'].map((id) =>
      said(id, {
        taskId: TaskId.of(`task_of_${id}`),
        text: id === 'corr_d' ? long : `The words of ${id}`,
      }),
    );
    const sort = sorting({
      corrections: [
        ...old,
        said('corr_sorted').classifiedAs(NOT_A_PATTERN),
        said('corr_1', { runId: RunId.of('run_1') }),
        said('corr_2', {
          runId: RunId.of('run_2'),
          source: 'review-comment',
          notePosition: null,
          place: CorrectionPlace.of({
            repository: API,
            path: 'src/settings.ts',
            lines: { start: 3, end: 5 },
          }),
        }),
        said('corr_3', {
          runId: RunId.of('run_3'),
          source: 'review-comment',
          notePosition: null,
          place: CorrectionPlace.of({ repository: API }),
        }),
      ],
      patterns: [
        patternOf(
          'null-check',
          old.map((each) => each.id.value),
        ),
      ],
    });

    await sort.sorted();

    expect(sort.asked).toMatchObject([
      {
        workspaceId: WORKSPACE,
        taskId: TASK,
        round: 1,
        basedOnRun: RunId.of('run_3'),
        taskTitle: 'Add the settings page',
        corrections: [
          { id: 'corr_1', source: 'message', place: null, commits: null },
          { id: 'corr_2', place: 'acme/api/src/settings.ts:3-5' },
          { id: 'corr_3', place: 'acme/api' },
        ],
        patterns: [
          {
            key: 'null-check',
            summary: 'Agents make the mistake null-check',
            type: 'codebase',
            concerns: 'change',
            onThisTask: false,
          },
        ],
      },
    ]);
    // Newest first.
    expect(
      sort.asked[0]?.patterns[0]?.examples.map((each) => each.text),
    ).toEqual([
      `${'x'.repeat(600)} …`,
      'The words of corr_c',
      'The words of corr_b',
    ]);
  });

  it('is shown only patterns of corrections, not those found in how the runs work', async () => {
    const found = Pattern.ofFinding({
      id: PatternId.of('pattern_unused'),
      workspaceId: WORKSPACE,
      teamId: TEAM,
      lineId: LINE,
      finding: UsageFinding.found({
        detector: 'unused-skill',
        stationId: BUILD,
        subject: 'release-notes',
        summary: 'No run used the skill in 14 days',
        proposal: null,
        measure: { value: 30, threshold: 20, unit: 'runs', currency: null },
        runs: 30,
        tasks: 2,
        from: NOW,
        to: NOW,
        agentFingerprint: null,
        facts: [],
        examples: [],
        namedTasks: [{ taskId: TaskId.of('task_a'), name: 'A' }],
      }),
      now: NOW,
      surfaces: true,
    });
    const sort = sorting({
      corrections: [said('corr_1')],
      patterns: [found, patternOf('null-check', ['corr_old'])],
    });

    await sort.sorted();

    expect(sort.asked[0]?.patterns.map((each) => each.key)).toEqual([
      'null-check',
    ]);
  });

  it('says which commits a push corrected, why part of one is no mistake, and which patterns the task is in already', async () => {
    const pair = CorrectionPair.of({
      repository: API,
      before: 'a'.repeat(40),
      after: 'b'.repeat(40),
    });
    const here = patternOf('null-check', ['corr_old'], {
      member: {
        correctionId: CorrectionId.of('corr_old'),
        taskId: TASK,
        stationId: BUILD,
        at: ago(DAY_MS),
        by: 'person',
        revert: false,
      },
    });
    const sort = sorting({
      corrections: [
        said('corr_1', {
          source: 'push',
          place: CorrectionPlace.of({ repository: API }),
          pair,
          notePosition: null,
        }),
        said('corr_2', { source: 'sent-back', outside: 'base-moved' }),
      ],
      patterns: [here],
    });

    await sort.sorted();

    expect(sort.asked).toMatchObject([
      {
        corrections: [
          {
            commits: { before: 'a'.repeat(40), after: 'b'.repeat(40) },
            outside: null,
          },
          { commits: null, outside: 'base-moved' },
        ],
        patterns: [{ onThisTask: true }],
      },
    ]);
  });

  it('asks nothing when all are sorted, or the task or its line is gone', async () => {
    for (const input of [
      { corrections: [said('corr_1').classifiedAs(NOT_A_PATTERN)] },
      { corrections: [said('corr_1')], task: null },
      { corrections: [said('corr_1')], line: null },
    ]) {
      const sort = sorting(input);

      await sort.sorted();

      expect(sort.asked).toEqual([]);
      expect(sort.store.grouping.pending).toBe(false);
    }
  });

  it('closes all it asked about when the answer names none, and goes on only for one recorded meanwhile', async () => {
    const quiet = sorting({ corrections: [said('corr_1'), said('corr_2')] });
    const late = sorting({
      corrections: [said('corr_1'), said('corr_2')],
      late: [said('corr_late')],
    });

    await quiet.sorted();
    await late.sorted();

    expect(quiet.store.grouping.pending).toBe(false);
    expect(late.store.grouping).toMatchObject({ pending: true, round: 2 });
    expect(late.store.spend.sessions).toBe(1);

    for (const sort of [quiet, late]) {
      expect(
        ['corr_1', 'corr_2'].map(
          (id) => sort.correction(id).classification?.verdict,
        ),
      ).toEqual(['none', 'none']);
    }

    expect(late.correction('corr_late').classified).toBe(false);
  });

  it('looks again at once, in the same round, when one is recorded while it finds nothing to sort', async () => {
    const sort = sorting({ late: [said('corr_late')] });

    await sort.sorted();

    expect(sort.asked).toEqual([]);
    expect(sort.store.grouping).toMatchObject({ pending: true, round: 1 });

    await sort.sorted();

    expect(sort.asked).toHaveLength(1);
  });

  it('waits a minute while GitHub is read for the cause of a correction of today, and not for an older one', async () => {
    const fresh = sorting({
      corrections: [said('corr_1', { at: ago(DAY_MS - 1) })],
      reading: ['corr_1'],
    });
    const older = sorting({
      corrections: [said('corr_1', { at: ago(DAY_MS) })],
      reading: ['corr_1'],
    });

    await fresh.sorted();
    await older.sorted();

    expect(fresh.asked).toEqual([]);
    expect(fresh.store.grouping.pending).toBe(true);
    expect(fresh.store.grouping.job.nextAttemptAt).toEqual(
      new Date(NOW.getTime() + MINUTE_MS),
    );
    expect(older.asked).toHaveLength(1);
  });
});

describe('a sorting that does not get its answer', () => {
  it('looks again while the session runs, at once when it settles, and gives up after a day', async () => {
    const sort = sorting({
      corrections: [said('corr_1')],
      answer: { status: 'waiting' },
    });

    await sort.sorted();
    expect(sort.store.grouping.job.nextAttemptAt).toEqual(
      new Date(NOW.getTime() + MINUTE_MS),
    );

    sort.clock.at = new Date(NOW.getTime() + 1);
    await sort.service.settled({ purpose: 'other', key: '1' });
    await sort.service.settled({ purpose: 'grouping', key: '2' });
    await sort.sorted();
    expect(sort.asked).toHaveLength(1);

    await sort.service.settled({ purpose: 'grouping', key: '1' });
    await sort.sorted();
    expect(sort.asked).toHaveLength(2);

    sort.clock.at = new Date(NOW.getTime() + DAY_MS);
    await sort.sorted();

    expect(sort.store.grouping.pending).toBe(false);
    expect(sort.correction('corr_1').classified).toBe(false);
    expect(sort.store.spend.sessions).toBe(1);
  });

  it('leaves the corrections unsorted when the session failed, and counts what it cost', async () => {
    const sort = sorting({
      corrections: [said('corr_1')],
      answer: { status: 'failed', reason: 'no answer', charge: CHARGE },
    });

    await sort.sorted();

    expect(sort.store.grouping.pending).toBe(false);
    expect(sort.correction('corr_1').classified).toBe(false);
    expect(sort.store.spend.spentUsd).toBe(0.4);
  });

  it('sorts nothing when the task was put on again meanwhile, and leaves that to the next round', async () => {
    const sort = sorting({
      corrections: [said('corr_1')],
      answer: answering({ corr_1: patternClassification(naming('one')) }),
      meanwhile: (grouping) => again(grouping, { pending: true }),
    });

    await sort.sorted();

    expect(sort.held()).toEqual([]);
    expect(sort.correction('corr_1').classified).toBe(false);
    // Saved when it was taken up and when it was put on again, and not over that.
    expect(sort.store.grouping).toMatchObject({ pending: true, version: 2 });
  });

  it('tries again later when the grouper fails', async () => {
    const sort = sorting({
      corrections: [said('corr_1')],
      answer: new Error('no answer'),
    });

    await sort.sorted();

    expect(sort.store.grouping.pending).toBe(true);
    expect(sort.store.grouping.job.attempts).toBe(1);
  });
});

describe('the monthly cap for sorting', () => {
  const spent = (usd: number) =>
    GroupingSpend.none({ teamId: TEAM, workspaceId: WORKSPACE, at: NOW })
      .reserve('earlier', groupingCapOf(1))
      .settled('earlier', reported({ amount: usd, currency: 'USD' }));

  it('reserves each session once, also when it is asked about again, and settles it at its price', async () => {
    const sort = sorting({
      corrections: [said('corr_1')],
      answer: { status: 'waiting' },
    });

    await sort.sorted();
    sort.clock.at = new Date(NOW.getTime() + MINUTE_MS);
    await sort.sorted();

    expect(sort.asked).toHaveLength(2);
    expect(sort.store.spend.reserved).toEqual(['task_1:1']);

    const answered = sorting({ corrections: [said('corr_1')] });

    await answered.sorted();

    expect(answered.store.spend).toMatchObject({
      reservedUsd: 0,
      sessions: 1,
      spentUsd: 0.4,
    });
  });

  it('looks again at a session that filled the cap itself', async () => {
    const sort = sorting({
      corrections: [said('corr_1')],
      answer: { status: 'waiting' },
      spend: spent(groupingCapOf(1) - ESTIMATED_SESSION_USD),
    });

    await sort.sorted();
    sort.clock.at = new Date(NOW.getTime() + MINUTE_MS);
    await sort.sorted();

    expect(sort.asked).toHaveLength(2);
  });

  it('waits for next month once the team spent it, and tells the team', async () => {
    const cap = groupingCapOf(1);
    const sort = sorting({
      corrections: [said('corr_1')],
      spend: spent(cap),
    });
    const until = new Date('2027-01-01T00:00:00.000Z');

    await sort.sorted();

    expect(sort.asked).toEqual([]);
    expect(sort.store.grouping.pending).toBe(true);
    expect(sort.store.grouping.job.nextAttemptAt).toEqual(until);
    expect(sort.notices).toEqual([
      {
        workspaceId: WORKSPACE,
        teamId: TEAM,
        month: '2026-12',
        spentUsd: cap,
        capUsd: cap,
        lines: 1,
        until,
      },
    ]);
  });

  it('has a cap for each line of the team', async () => {
    const sort = sorting({
      corrections: [said('corr_1')],
      spend: spent(groupingCapOf(1)),
      linesOfTeam: 2,
    });

    await sort.sorted();

    expect(sort.asked).toHaveLength(1);
  });

  it('looks again soon, and tells nobody, while only sessions not priced yet fill it', async () => {
    const sort = sorting({
      corrections: [said('corr_1')],
      spend: spent(groupingCapOf(1) - ESTIMATED_SESSION_USD).reserve(
        'running',
        groupingCapOf(1),
      ),
    });

    await sort.sorted();

    expect(sort.asked).toEqual([]);
    expect(sort.notices).toEqual([]);
    expect(sort.store.grouping.job.nextAttemptAt).toEqual(
      new Date(NOW.getTime() + 10 * MINUTE_MS),
    );
  });
});

describe('the nightly merge of a line', () => {
  const text = 'Always check the optional settings for null before use';
  const twins = () => ({
    corrections: [said('corr_1', { text }), said('corr_2', { text })],
    patterns: [
      patternOf('null-check', ['corr_1']),
      patternOf('unchecked-settings', ['corr_2']),
    ],
  });

  it('merges the patterns that the same words are in', async () => {
    const sort = sorting(twins());

    await sort.service.twinsFolded(LINE);

    expect(sort.held()).toEqual([['null-check', ['corr_1', 'corr_2']]]);
  });

  it('leaves a line that is gone', async () => {
    const sort = sorting({ ...twins(), line: null });

    await sort.service.twinsFolded(LINE);

    expect(sort.held().map(([key]) => key)).toEqual([
      'null-check',
      'unchecked-settings',
    ]);
  });
});
