import { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import {
  RunDigest,
  type RunDigestState,
  type ToolFailure,
} from '@maintenance/domain/aggregates/run-digest.aggregate';
import {
  keepsDigestsFor,
  RUN_DIGEST_RETENTION_MS,
} from '@maintenance/domain/services/usage-detectors/digest-detection';
import {
  FAILING_TOOL_CALL_DETECTION,
  runFailuresOf,
} from '@maintenance/domain/services/usage-detectors/failing-tool-call';
import type { ReadRun } from '@maintenance/domain/value-objects/digest-read';
import { DIGEST_SHAPE } from '@maintenance/domain/value-objects/digest-shape';
import type {
  FailedToolCall,
  ToolCallsRead,
} from '@maintenance/domain/value-objects/failed-tool-call';
import type { ProseParagraph } from '@maintenance/domain/value-objects/finding-prose';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { USAGE_DETECTOR_RULES } from '@maintenance/domain/value-objects/usage-detector';
import type { UsageFinding } from '@maintenance/domain/value-objects/usage-finding.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

const {
  findings: failingToolCallFindings,
  settling: failingToolCallSettling,
  readSince: toolCallsReadSince,
  tasksToName: toolCallTasksToName,
} = FAILING_TOOL_CALL_DETECTION;

const NOW = new Date('2026-11-29T12:00:00.000Z');

const HOUR_MS = 60 * 60 * 1000;

const DAY_MS = 24 * HOUR_MS;

const STATION = { id: StationId.of('station_build'), name: 'Implementation' };

const NAMES: ReadonlyMap<string, string> = new Map(
  ['a', 'b', 'c', 'd', 'e', 'f'].map((each) => [
    `task_${each}`,
    `Task ${each.toUpperCase()}`,
  ]),
);

const ERROR = 'Error: Cannot find module "…"';

const LINE = 'Error: Cannot find module "vitest"';

const SUBJECT = JSON.stringify(['Bash', 'npm test', ERROR]);

let made = 0;

const failed = (
  task: string,
  hoursAgo: number,
  change: Partial<FailedToolCall> = {},
): FailedToolCall => {
  made += 1;
  const beganAt = new Date(NOW.getTime() - hoursAgo * HOUR_MS);

  return {
    runId: RunId.of(`run_${String(made).padStart(4, '0')}`),
    taskId: TaskId.of(task),
    beganAt,
    tool: 'Bash',
    command: 'npm test',
    errorKind: ERROR,
    errorLine: LINE,
    calls: 2,
    output: `Error: Cannot find module "vitest" on ${task}`,
    stepsAfter: 10,
    costAfter: { amount: 0.1, currency: 'USD' },
    ...change,
  };
};

const onTasks = (
  tasks: readonly string[],
  change: Partial<FailedToolCall> = {},
  hoursAgo = (index: number) => 20 - index,
): FailedToolCall[] =>
  tasks.map((task, index) => failed(task, hoursAgo(index), change));

const runsAt = (count: number, hoursAgo: number, unread: number): ReadRun[] =>
  Array.from({ length: count }, () => ({
    beganAt: new Date(NOW.getTime() - hoursAgo * HOUR_MS),
    attempts: 1,
    unread,
  }));

const unreadAt = (count: number, hoursAgo: number): ReadRun[] =>
  runsAt(count, hoursAgo, 1);

const cleanAt = (count: number, hoursAgo: number): ReadRun[] =>
  runsAt(count, hoursAgo, 0);

const read = (
  failures: readonly FailedToolCall[],
  others: readonly ReadRun[] = [],
): ToolCallsRead => ({
  kind: 'read',
  runs: [
    ...failures.map((each) => ({
      beganAt: each.beganAt,
      attempts: 1,
      unread: 0,
    })),
    ...others,
  ],
  items: failures,
});

const measured = (
  detected: ReturnType<typeof failingToolCallFindings>,
): readonly UsageFinding[] => {
  if (detected.kind !== 'measured') {
    throw new Error('the tool calls were not measured');
  }

  return detected.findings;
};

const findings = (failures: readonly FailedToolCall[], now = NOW) =>
  measured(
    failingToolCallFindings({
      station: STATION,
      read: read(failures),
      names: NAMES,
      now,
    }),
  );

const CUT = { kind: 'cut', cap: { most: 2_000, of: 'runs' } } as const;

const WAITING = { runs: 0, tasks: 0, waitingFor: 'window-end' } as const;

const foundOn = (failures: readonly FailedToolCall[]): UsageFinding => {
  const found = findings(failures);

  expect(found).toHaveLength(1);
  return found[0];
};

const settling = (input: {
  failures: readonly FailedToolCall[] | 'cut';
  finding: UsageFinding;
  now: Date;
}) =>
  failingToolCallSettling({
    station: STATION,
    read: input.failures === 'cut' ? CUT : read(input.failures),
    names: NAMES,
    finding: input.finding,
    progress: WAITING,
    fixingSince: NOW,
    now: input.now,
  });

const daysAfter = (days: number, from = NOW): Date =>
  new Date(from.getTime() + days * DAY_MS);

const afterFix = (
  tasks: readonly string[],
  change: Partial<FailedToolCall> = {},
): FailedToolCall[] => onTasks(tasks, change, (index) => -24 * (index + 1));

const factOf = (finding: UsageFinding, label: string): string | undefined =>
  finding.shownFacts.find((each) => each.label === label)?.value;

const shownOf = (paragraph: ProseParagraph | undefined): string =>
  (paragraph ?? [])
    .map((each) => (each.kind === 'station' ? each.name : each.text))
    .join('');

describe('the failing tool call detector', () => {
  it('reads as the call that fails on too many tasks, with the error and what came after', () => {
    const { prose } = foundOn([
      ...onTasks(['task_a', 'task_b']),
      failed('task_c', 1, { calls: 1 }),
    ]);

    expect(prose?.headline).toBe(
      'Implementation runs fail npm test on 3 tasks',
    );
    expect(shownOf(prose?.paragraphs[0])).toBe(
      'Runs at Implementation call npm test and it fails 5 times in 3 runs on 3 tasks in 14 days. The limit is 3 tasks.',
    );
    expect(shownOf(prose?.paragraphs[1])).toBe(
      'The last error is Error: Cannot find module "vitest". After the first failure, the median run takes 10 more steps. These steps cost $0.30 in 3 runs.',
    );
    expect(shownOf(prose?.proposal ?? undefined)).toBe(
      'Fix what makes npm test fail in the runs. Look at the tool config, a setup step, or how the repository says to use it.',
    );
    expect([prose?.share, prose?.examplesLead]).toEqual([
      null,
      'Runs that failed',
    ]);
  });

  it('asks for Spotlight’s own tool when the call that fails is one it replaces (R11-P3-22)', () => {
    const gh = {
      command: 'gh pr create',
      errorKind: 'To get started with GitHub CLI, please run: gh auth login',
      errorLine: 'To get started with GitHub CLI, please run: gh auth login',
    };
    const finding = foundOn(onTasks(['task_a', 'task_b', 'task_c'], gh));

    expect(finding.proposal).toBe(
      'Tell the agents to call spotlight tools call pull-request, not gh pr create',
    );
    expect(shownOf(finding.prose?.proposal ?? undefined)).toBe(
      'Tell the agents to call spotlight tools call pull-request, not gh pr create.',
    );
  });

  it('measures nothing when more than a quarter of the run attempts of its 14 days could not be read, and says how many', () => {
    const failures = onTasks(['task_a', 'task_b', 'task_c']);
    const detectedWith = (others: readonly ReadRun[]) =>
      failingToolCallFindings({
        station: STATION,
        read: read(failures, others),
        names: NAMES,
        now: NOW,
      });

    expect(detectedWith(unreadAt(4, 1))).toEqual({
      kind: 'unread',
      counts: { attempts: 7, unread: 4 },
    });
    expect(detectedWith(unreadAt(2, 1))).toEqual({
      kind: 'unread',
      counts: { attempts: 5, unread: 2 },
    });
    expect(measured(detectedWith(unreadAt(1, 1)))).toHaveLength(1);
    expect(
      measured(detectedWith([...unreadAt(9, 20 * 24), ...cleanAt(1, 1)])),
    ).toHaveLength(1);
  });

  it('finds the same tool call failing with the same kind of error on 3 tasks within 14 days', () => {
    const finding = foundOn([
      ...onTasks(['task_a', 'task_b']),
      failed('task_c', 1, {
        calls: 1,
        stepsAfter: 40,
        costAfter: { amount: 0.4, currency: 'USD' },
      }),
    ]);

    expect(finding.key).toBe(
      `usage:failing-tool-call:station_build:${SUBJECT}`,
    );
    expect(finding.about).toEqual({ kind: 'tool', name: SUBJECT });
    expect(finding.summary).toBe(
      'Implementation runs fail npm test on 3 tasks in 14 days: Error: Cannot find module "vitest"',
    );
    expect(finding.proposal).toBe(
      'Fix what makes npm test fail in the runs: the tool config, a setup step, or how the repository says to use it',
    );
    expect(finding.measure).toEqual({
      value: 3,
      threshold: 3,
      unit: 'tasks',
      currency: null,
    });
    expect([finding.runs, finding.tasks]).toEqual([3, 3]);
    expect(finding.facts).toEqual([
      { label: 'Tool', value: 'Bash' },
      { label: 'Command', value: 'npm test' },
      { label: 'Error', value: LINE },
      {
        label: 'Failed calls',
        value: '5 in 3 runs on 3 tasks in 14 days',
      },
      { label: 'Steps after the first failure', value: '10 per run, median' },
      { label: 'Cost after the first failure', value: '$0.60 over 3 runs' },
    ]);
    expect(factOf(finding, 'Tasks')).toBe('Task C, Task B, Task A');
    expect(
      finding.examples.map((each) => [
        each.taskId.value,
        each.note,
        each.output,
      ]),
    ).toEqual([
      [
        'task_c',
        'Failed, then 40 more steps and $0.40',
        'Error: Cannot find module "vitest" on task_c',
      ],
      [
        'task_b',
        'Failed, then 10 more steps and $0.10',
        'Error: Cannot find module "vitest" on task_b',
      ],
    ]);
  });

  it('names a tool with no command by the tool, and leaves out a cost it does not know', () => {
    const finding = foundOn(
      onTasks(['task_a', 'task_b', 'task_c'], {
        tool: 'linear/get_issue',
        command: null,
        errorKind: 'Not found',
        errorLine: 'Not found',
        costAfter: null,
        output: null,
      }),
    );

    expect(finding.summary).toBe(
      'Implementation runs fail linear/get_issue on 3 tasks in 14 days: Not found',
    );
    expect(finding.facts.map((each) => each.label)).toEqual([
      'Tool',
      'Error',
      'Failed calls',
      'Steps after the first failure',
    ]);
    expect(finding.examples.map((each) => [each.note, each.output])).toEqual([
      ['Failed, then 10 more steps', null],
      ['Failed, then 10 more steps', null],
    ]);
  });

  it('says one step after the failure, and a cost over one run, in the singular', () => {
    const finding = foundOn([
      ...onTasks(['task_a', 'task_b'], { costAfter: null }),
      failed('task_c', 1, { stepsAfter: 1 }),
    ]);

    expect(finding.examples[0]?.note).toBe(
      'Failed, then 1 more step and $0.10',
    );
    expect(factOf(finding, 'Cost after the first failure')).toBe(
      '$0.10 over 1 run',
    );
  });

  it('adds up a cost only in one currency, over the runs that know it', () => {
    const finding = foundOn([
      ...onTasks(['task_a', 'task_b']),
      failed('task_c', 1, { costAfter: { amount: 1, currency: 'EUR' } }),
    ]);

    expect(factOf(finding, 'Cost after the first failure')).toBeUndefined();
    expect(
      factOf(
        foundOn([
          ...onTasks(['task_a', 'task_b']),
          failed('task_c', 1, { costAfter: null }),
        ]),
        'Cost after the first failure',
      ),
    ).toBe('$0.20 over 2 runs');
  });

  it('shows the raw error line of the latest failure, cut to 60 characters', () => {
    const long = `Error: connect ECONNREFUSED 127.0.0.1:5432 ${'x'.repeat(80)}`;
    const finding = foundOn([
      ...onTasks(['task_a', 'task_b']),
      failed('task_c', 1, { errorLine: long }),
    ]);
    const shown = `${long.slice(0, 58)} …`;

    expect(finding.summary).toBe(
      `Implementation runs fail npm test on 3 tasks in 14 days: ${shown}`,
    );
    expect(factOf(finding, 'Error')).toBe(shown);
    expect(finding.examples[0]?.note).toMatch(/^Failed, /);
  });

  it('leaves the tags a harness wraps its error in out of the summary and the facts', () => {
    const finding = foundOn(
      onTasks(['task_a', 'task_b', 'task_c'], {
        tool: 'bash',
        command: null,
        errorKind: 'No such tool available',
        errorLine:
          '<tool_use_error>Error: No such tool available: bash.</tool_use_error>',
        output: null,
      }),
    );

    expect(finding.summary).toBe(
      'Implementation runs fail bash on 3 tasks in 14 days: Error: No such tool available: bash.',
    );
    expect(factOf(finding, 'Error')).toBe(
      'Error: No such tool available: bash.',
    );
  });

  it('shows how many run attempts could not be read and counted as not failing', () => {
    const [finding] = measured(
      failingToolCallFindings({
        station: STATION,
        read: read(onTasks(['task_a', 'task_b', 'task_c']), [
          ...unreadAt(1, 1),
          ...unreadAt(5, 20 * 24),
        ]),
        names: NAMES,
        now: NOW,
      }),
    );

    expect(factOf(finding, 'Attempts not read')).toBe(
      '1 of 4 run attempts could not be read, counted as not failing',
    );
    expect(
      factOf(
        foundOn(onTasks(['task_a', 'task_b', 'task_c'])),
        'Attempts not read',
      ),
    ).toBeUndefined();
  });

  it('keeps each tool, command and error kind apart', () => {
    expect(
      findings([
        ...onTasks(['task_a', 'task_b']),
        ...onTasks(['task_c'], { command: 'npm run lint' }),
        ...onTasks(['task_d'], { errorKind: 'Timed out' }),
        ...onTasks(['task_e'], { tool: 'Read' }),
      ]),
    ).toEqual([]);
    expect(
      findings([
        ...onTasks(['task_a', 'task_b', 'task_c']),
        ...onTasks(['task_a', 'task_b', 'task_c'], { errorKind: 'Timed out' }),
      ]),
    ).toHaveLength(2);
  });

  it('finds nothing on 2 tasks, however often the call fails there', () => {
    expect(
      findings([
        ...onTasks(['task_a', 'task_b'], { calls: 30 }),
        ...onTasks(['task_a', 'task_b'], { calls: 30 }),
      ]),
    ).toEqual([]);
  });

  it('counts only failures from the last 14 days', () => {
    expect(
      findings([
        ...onTasks(['task_a', 'task_b']),
        failed('task_c', 14 * 24 + 1),
      ]),
    ).toEqual([]);
  });

  it('names at most 10 tasks and asks only for the names it shows', () => {
    const tasks = Array.from({ length: 12 }, (_, index) => `task_${index}`);
    const names = new Map(tasks.map((each) => [each, `Name ${each}`]));
    const [finding] = measured(
      failingToolCallFindings({
        station: STATION,
        read: read(onTasks(tasks)),
        names,
        now: NOW,
      }),
    );

    expect(finding.namedTasks).toHaveLength(10);
    expect(factOf(finding, 'Tasks')).toMatch(/and 2 more$/);
    expect(
      toolCallTasksToName({
        read: read([
          ...onTasks(['task_a', 'task_b', 'task_c']),
          ...onTasks(['task_d'], { tool: 'Read' }),
        ]),
        now: NOW,
        settling: [],
      }).sort(),
    ).toEqual(['task_a', 'task_b', 'task_c']);
  });

  it('measures nothing and names no task when the read was cut at its cap, a run has no digest yet, or too many attempts could not be read', () => {
    expect(
      failingToolCallFindings({
        station: STATION,
        read: CUT,
        names: NAMES,
        now: NOW,
      }),
    ).toEqual({ kind: 'unmeasured' });
    expect(
      failingToolCallFindings({
        station: STATION,
        read: { kind: 'undigested' },
        names: NAMES,
        now: NOW,
      }),
    ).toEqual({ kind: 'unmeasured' });
    expect(toolCallTasksToName({ read: CUT, now: NOW, settling: [] })).toEqual(
      [],
    );
    expect(
      toolCallTasksToName({
        read: { kind: 'undigested' },
        now: NOW,
        settling: [],
      }),
    ).toEqual([]);
    expect(
      toolCallTasksToName({
        read: read(onTasks(['task_a', 'task_b', 'task_c']), unreadAt(2, 1)),
        now: NOW,
        settling: [],
      }),
    ).toEqual([]);
  });

  it('keeps the run digests 30 days, longer than it finds and settles over', () => {
    expect(RUN_DIGEST_RETENTION_MS).toBe(30 * DAY_MS);
    expect(keepsDigestsFor(RUN_DIGEST_RETENTION_MS)).toBe(true);
    expect(keepsDigestsFor(13 * DAY_MS)).toBe(false);
  });

  it('reads back to the oldest fix it settles, or 14 days', () => {
    expect(toolCallsReadSince(NOW, [])).toEqual(daysAfter(-14));
    expect(toolCallsReadSince(NOW, [daysAfter(-20), daysAfter(-2)])).toEqual(
      daysAfter(-20),
    );
  });

  it('only ever reports a finding on 3 tasks or more, the same whatever the order of its rows', () => {
    const failureOf = fc.record({
      task: fc.constantFrom('a', 'b', 'c', 'd'),
      hoursAgo: fc.integer({ min: 0, max: 500 }),
      errorKind: fc.constantFrom('Not found', 'Timed out'),
      calls: fc.integer({ min: 1, max: 9 }),
    });

    fc.assert(
      fc.property(fc.array(failureOf, { maxLength: 30 }), (drawn) => {
        const failures = drawn.map((each) =>
          failed(each.task, each.hoursAgo, {
            errorKind: each.errorKind,
            calls: each.calls,
          }),
        );

        for (const finding of findings(failures)) {
          expect(finding.tasks).toBeGreaterThanOrEqual(3);
          expect(finding.runs).toBeGreaterThanOrEqual(finding.tasks);
          expect(finding.measure.value).toBe(finding.tasks);
        }

        expect(findings([...failures].reverse())).toEqual(findings(failures));
      }),
    );
  });
});

describe('settling a failing tool call', () => {
  const finding = foundOn(onTasks(['task_a', 'task_b', 'task_c']));

  it('does not judge when more than a quarter of the run attempts after the fix could not be read, and never settles it under', () => {
    const unread = (failures: readonly FailedToolCall[], count: number) =>
      failingToolCallSettling({
        station: STATION,
        read: read(failures, unreadAt(count, -1)),
        names: NAMES,
        finding,
        progress: WAITING,
        fixingSince: NOW,
        now: daysAfter(14),
      });

    expect(USAGE_DETECTOR_RULES['failing-tool-call'].evidence.mostUnread).toBe(
      0.25,
    );
    expect(unread([], 4)).toEqual({ kind: 'incomparable' });
    expect(unread(afterFix(['task_d', 'task_e', 'task_f']), 2)).toEqual({
      kind: 'incomparable',
    });
    expect(unread(afterFix(['task_d', 'task_e', 'task_f']), 1)).toMatchObject({
      kind: 'over',
    });
    expect(unread(afterFix(['task_d']), 0)).toEqual({ kind: 'under' });
  });

  it('judges the unread share over the 14 days after the fix only, not over everything it read', () => {
    const settledWith = (unread: number) =>
      failingToolCallSettling({
        station: STATION,
        read: read(afterFix(['task_d']), [
          ...cleanAt(30, 24 * 5),
          ...cleanAt(9 - unread, -2),
          ...unreadAt(unread, -3),
        ]),
        names: NAMES,
        finding,
        progress: WAITING,
        fixingSince: NOW,
        now: daysAfter(14),
      });

    expect(settledWith(5)).toEqual({ kind: 'incomparable' });
    expect(settledWith(2)).toEqual({ kind: 'under' });
  });

  it('counts in the unread fact of a finding after the fix only the attempts after the fix', () => {
    const settled = failingToolCallSettling({
      station: STATION,
      read: read(afterFix(['task_d', 'task_e', 'task_f']), [
        ...unreadAt(1, -2),
        ...unreadAt(6, 24 * 5),
      ]),
      names: NAMES,
      finding,
      progress: WAITING,
      fixingSince: NOW,
      now: daysAfter(14),
    });

    expect(
      settled.kind === 'over' && factOf(settled.finding, 'Attempts not read'),
    ).toBe('1 of 4 run attempts could not be read, counted as not failing');
  });

  it('waits for the 14 days after the fix and counts the failing runs since', () => {
    expect(
      settling({
        failures: [
          ...onTasks(['task_a', 'task_b', 'task_c']),
          ...afterFix(['task_d', 'task_e']),
          ...afterFix(['task_f'], { errorKind: 'Timed out' }),
        ],
        finding,
        now: daysAfter(5),
      }),
    ).toEqual({
      kind: 'waiting',
      progress: { runs: 2, tasks: 2, waitingFor: 'window-end' },
    });
  });

  it('keeps waiting on a cut read, and cannot compare once its 14 days passed', () => {
    expect(settling({ failures: 'cut', finding, now: daysAfter(5) })).toEqual({
      kind: 'waiting',
      progress: WAITING,
    });
    expect(settling({ failures: 'cut', finding, now: daysAfter(14) })).toEqual({
      kind: 'incomparable',
    });
  });

  it('settles once 14 days passed with the call failing on fewer than 3 tasks', () => {
    expect(
      settling({
        failures: afterFix(['task_d', 'task_e', 'task_d']),
        finding,
        now: daysAfter(14),
      }),
    ).toEqual({ kind: 'under' });
  });

  it('opens again with a finding from after the fix once it fails on 3 tasks, and never counts past the 14 days', () => {
    const settled = settling({
      failures: afterFix(['task_d', 'task_e', 'task_f']),
      finding,
      now: daysAfter(4),
    });

    expect(settled).toMatchObject({
      kind: 'over',
      finding: {
        key: finding.key,
        summary:
          'Implementation runs fail npm test on 3 tasks since the fix: Error: Cannot find module "vitest"',
      },
    });
    expect(
      settling({
        failures: onTasks(
          ['task_d', 'task_e', 'task_f'],
          {},
          (index) => -(15 * 24 + index),
        ),
        finding,
        now: daysAfter(20),
      }),
    ).toEqual({ kind: 'under' });
  });

  it('files a task, settles through the aggregate, and opens again only on failures after the fix', () => {
    const pattern = Pattern.ofFinding({
      id: PatternId.of('pattern_1'),
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of('team_1'),
      lineId: LineId.of('line_1'),
      finding,
      now: NOW,
      surfaces: true,
    });

    expect([pattern.type, pattern.state]).toEqual(['codebase', 'surfaced']);

    const fixing = pattern
      .filed({ kind: 'task', taskId: TaskId.of('task_fix') }, NOW)
      .merged(NOW);

    expect(fixing.evidence).toMatchObject({
      settling: { runs: 0, tasks: 0, waitingFor: 'window-end' },
    });
    expect(
      fixing.settledBy(
        settling({ failures: [], finding, now: daysAfter(14) }),
        daysAfter(14),
      ).state,
    ).toBe('resolved');
    expect(
      fixing.settledBy(
        settling({
          failures: afterFix(['task_d', 'task_e', 'task_f']),
          finding,
          now: daysAfter(3),
        }),
        daysAfter(3),
      ).state,
    ).toBe('surfaced');
  });
});

describe('the failed tool calls of a run', () => {
  const RUN = {
    runId: RunId.of('run_1'),
    taskId: TaskId.of('task_a'),
    beganAt: NOW,
  };
  const toolFailure = (change: Partial<ToolFailure> = {}): ToolFailure => ({
    tool: 'Bash',
    command: 'npm test',
    errorKind: ERROR,
    errorLine: LINE,
    calls: 1,
    at: NOW,
    output: 'first',
    stepsAfter: 4,
    costAfter: { amount: 0.1, currency: 'USD' },
    ...change,
  });
  const digestOf = (
    attempt: number,
    failures: readonly ToolFailure[],
    state: RunDigestState = 'digested',
  ): RunDigest =>
    RunDigest.of({
      runId: RUN.runId,
      attempt,
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of('team_1'),
      taskId: RUN.taskId,
      recordedAt: NOW,
      state,
      shape: DIGEST_SHAPE,
      failures,
      droppedKinds: 0,
      loops: [],
      droppedLoopKinds: 0,
      setup: null,
      earlyReads:
        state === 'digested'
          ? { reads: [], droppedReads: 0, changed: true, calls: 0, cost: null }
          : null,
      wastedLookups:
        state === 'digested' ? { pairs: [], droppedPairs: 0 } : null,
      digestedAt: NOW,
    });

  it('counts a run as failing a kind when any of its attempts failed it, adding up the calls, steps and cost of every attempt', () => {
    const later = new Date(NOW.getTime() + HOUR_MS);

    expect(
      runFailuresOf(RUN, [
        digestOf(2, [
          toolFailure({
            calls: 2,
            at: later,
            errorLine: `${LINE} again`,
            output: 'second',
          }),
        ]),
        digestOf(1, [toolFailure()]),
        digestOf(3, [], 'unreadable'),
      ]),
    ).toEqual([
      {
        ...RUN,
        tool: 'Bash',
        command: 'npm test',
        errorKind: ERROR,
        errorLine: `${LINE} again`,
        calls: 3,
        output: 'second',
        stepsAfter: 8,
        costAfter: { amount: 0.2, currency: 'USD' },
      },
    ]);
  });

  it('knows no cost when an attempt does not know it or spends in another currency', () => {
    expect(
      runFailuresOf(RUN, [
        digestOf(1, [toolFailure()]),
        digestOf(2, [toolFailure({ costAfter: null })]),
      ])[0]?.costAfter,
    ).toBeNull();
    expect(
      runFailuresOf(RUN, [
        digestOf(1, [toolFailure()]),
        digestOf(2, [
          toolFailure({ costAfter: { amount: 1, currency: 'EUR' } }),
        ]),
      ])[0]?.costAfter,
    ).toBeNull();
  });

  it('has an attempt 2 that failed on its own count, with only an unreadable or undigestible attempt before it', () => {
    for (const state of ['unreadable', 'undigestible'] as const) {
      expect(
        runFailuresOf(RUN, [
          digestOf(1, [], state),
          digestOf(2, [toolFailure()]),
        ]).map((each) => each.calls),
      ).toEqual([1]);
    }
  });
});
