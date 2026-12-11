import { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import {
  checkSubjectOf,
  checksAfterHandOverFindings,
  checksAfterHandOverSettling,
  checksReadSince,
  checksTasksToName,
} from '@maintenance/domain/services/usage-detectors/checks-after-hand-over';
import type {
  ChecksRead,
  FailedCheck,
} from '@maintenance/domain/value-objects/failed-check';
import type { ProseParagraph } from '@maintenance/domain/value-objects/finding-prose';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { UsageFinding } from '@maintenance/domain/value-objects/usage-finding.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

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

let made = 0;

const failed = (
  task: string,
  hoursAgo: number,
  change: Partial<FailedCheck> = {},
): FailedCheck => {
  made += 1;
  const check = {
    repository: 'acme/api',
    command: 'npm test',
    ...change,
  };
  return {
    runId: RunId.of(`run_${String(made).padStart(4, '0')}`),
    taskId: TaskId.of(task),
    beganAt: new Date(NOW.getTime() - hoursAgo * HOUR_MS),
    output: ` FAIL  src/settings.spec.ts > settings > reads the default on ${task}\nAssertionError: expected 1 to be 2`,
    ...check,
  };
};

const onTasks = (
  tasks: readonly string[],
  change: Partial<FailedCheck> = {},
  hoursAgo = (index: number) => 20 - index,
): FailedCheck[] =>
  tasks.map((task, index) => failed(task, hoursAgo(index), change));

const read = (failures: readonly FailedCheck[]): ChecksRead => ({
  kind: 'read',
  failures,
});

const measured = (
  detected: ReturnType<typeof checksAfterHandOverFindings>,
): readonly UsageFinding[] => {
  if (detected.kind === 'unmeasured') {
    throw new Error('the checks were not measured');
  }

  return detected.findings;
};

const findings = (failures: readonly FailedCheck[], now = NOW) =>
  measured(
    checksAfterHandOverFindings({
      station: STATION,
      read: read(failures),
      names: NAMES,
      now,
    }),
  );

const CUT = { kind: 'cut', cap: { most: 2_000, of: 'runs' } } as const;

const WAITING = { runs: 0, tasks: 0, waitingFor: 'window-end' } as const;

const foundOn = (failures: readonly FailedCheck[]): UsageFinding => {
  const found = findings(failures);

  expect(found).toHaveLength(1);
  return found[0];
};

const settling = (input: {
  failures: readonly FailedCheck[] | 'cut';
  finding: UsageFinding;
  fixingSince?: Date;
  now: Date;
}) =>
  checksAfterHandOverSettling({
    station: STATION,
    read: input.failures === 'cut' ? CUT : read(input.failures),
    names: NAMES,
    finding: input.finding,
    progress: WAITING,
    fixingSince: input.fixingSince ?? NOW,
    now: input.now,
  });

const tasksFact = (finding: UsageFinding): string | undefined =>
  finding.shownFacts.find((each) => each.label === 'Tasks')?.value;

const daysAfter = (days: number, from = NOW): Date =>
  new Date(from.getTime() + days * DAY_MS);

const afterFix = (
  tasks: readonly string[],
  change: Partial<FailedCheck> = {},
): FailedCheck[] => onTasks(tasks, change, (index) => -24 * (index + 1));

const proseText = (paragraph: ProseParagraph | null | undefined): string =>
  (paragraph ?? [])
    .map((each) => (each.kind === 'station' ? each.name : each.text))
    .join('');

describe('the checks after hand-over detector', () => {
  it('reads as the station handing over work that fails its check, with the limit', () => {
    const finding = foundOn(onTasks(['task_a', 'task_b', 'task_c']));

    expect(finding.prose?.headline).toBe(
      'Implementation hands over work that fails npm test',
    );
    expect(proseText(finding.prose?.paragraphs[0])).toBe(
      'Work that Implementation hands over fails npm test in acme/api. The check failed after hand-over in 3 runs on 3 tasks in 14 days. The limit is 3 tasks.',
    );
    expect(proseText(finding.prose?.proposal)).toBe(
      'Make the agents pass npm test before they hand over their work.',
    );
    expect(finding.prose?.examplesLead).toBe('Runs that failed the check');
  });

  it('finds the same check failing after hand-over on 3 tasks within 14 days', () => {
    const finding = foundOn(onTasks(['task_a', 'task_b', 'task_c']));
    const subject = '["acme/api","npm test"]';

    expect(
      checkSubjectOf({ repository: 'acme/api', command: 'npm test' }),
    ).toBe(subject);
    expect(finding.key).toBe(
      `usage:checks-after-hand-over:station_build:${subject}`,
    );
    expect(finding.subject).toBe(subject);
    expect(finding.summary).toBe(
      'Implementation hands over work that fails npm test in acme/api, on 3 tasks in 14 days',
    );
    expect(finding.measure).toEqual({
      value: 3,
      threshold: 3,
      unit: 'tasks',
      currency: null,
    });
    expect([finding.runs, finding.tasks]).toEqual([3, 3]);
    expect(finding.facts.slice(0, 3)).toEqual([
      { label: 'Check', value: 'npm test' },
      { label: 'Repository', value: 'acme/api' },
      {
        label: 'Failed after hand-over',
        value: '3 runs on 3 tasks in 14 days',
      },
    ]);
    expect(tasksFact(finding)).toBe('Task C, Task B, Task A');
    expect(finding.examples.map((each) => each.note)).toEqual([
      'Failed after hand-over',
      'Failed after hand-over',
    ]);
  });

  it('names at most 10 tasks and counts the rest', () => {
    const tasks = Array.from({ length: 12 }, (_, index) => `task_${index}`);
    const names = new Map(tasks.map((each) => [each, `Name ${each}`]));
    const [finding] = measured(
      checksAfterHandOverFindings({
        station: STATION,
        read: read(onTasks(tasks)),
        names,
        now: NOW,
      }),
    );

    expect(finding.namedTasks).toHaveLength(10);
    expect(tasksFact(finding)).toMatch(/and 2 more$/);
  });

  it('skips a task it has no name for, rather than showing its id', () => {
    const finding = foundOn(onTasks(['task_a', 'task_b', 'task_z']));

    expect(finding.namedTasks.map((each) => each.name)).toEqual([
      'Task B',
      'Task A',
    ]);
    expect(tasksFact(finding)).toBe('Task B, Task A and 1 more');
  });

  it('asks for names only of the tasks a finding or settling would name', () => {
    expect(
      checksTasksToName({
        read: read([
          ...onTasks(['task_a', 'task_b', 'task_c']),
          ...onTasks(['task_d'], { command: 'npm run lint' }),
        ]),
        now: NOW,
        settling: [],
      }).sort(),
    ).toEqual(['task_a', 'task_b', 'task_c']);
  });

  it('measures nothing and names no task when the read was cut at its cap', () => {
    expect(
      checksAfterHandOverFindings({
        station: STATION,
        read: CUT,
        names: NAMES,
        now: NOW,
      }),
    ).toEqual({ kind: 'unmeasured' });
    expect(checksTasksToName({ read: CUT, now: NOW, settling: [] })).toEqual(
      [],
    );
  });

  it('reads back to the oldest fix it settles, or 14 days', () => {
    expect(checksReadSince(NOW, [])).toEqual(daysAfter(-14));
    expect(checksReadSince(NOW, [daysAfter(-20), daysAfter(-2)])).toEqual(
      daysAfter(-20),
    );
  });

  it('quotes the output of the two latest failures on different tasks', () => {
    const finding = foundOn([
      ...onTasks(['task_a', 'task_b']),
      failed('task_c', 2, { output: 'Error: expected 1 to be 2' }),
      failed('task_c', 1, { output: '   ' }),
    ]);

    expect(finding.examples.map((each) => each.taskId.value)).toEqual([
      'task_c',
      'task_b',
    ]);
    expect(finding.examples[0].output).toBeNull();
    expect(finding.examples[1].output).toBe(
      'FAIL src/settings.spec.ts > settings > reads the default on task_b\nAssertionError: expected 1 to be 2',
    );
    expect(finding.examples[1].failedTests).toEqual([
      'src/settings.spec.ts > settings > reads the default on task_b',
    ]);
  });

  it('quotes the failed tests and why they failed, not the end of the output, and without terminal colours', () => {
    const output = [
      '\u001b[31m   × migrates an old-schema db 5087\u001b[2mms\u001b[22m\u001b[39m',
      ...Array.from({ length: 40 }, (_, index) => `   ✓ passes ${index}`),
      '\u001b[31m⎯⎯⎯⎯⎯⎯⎯\u001b[39m\u001b[1m\u001b[41m Failed Tests 1 \u001b[49m\u001b[22m\u001b[31m⎯⎯⎯⎯⎯⎯⎯\u001b[39m',
      '',
      '\u001b[41m\u001b[1m FAIL \u001b[22m\u001b[49m test/db-owner.test.ts\u001b[2m > \u001b[22mincident owner columns\u001b[2m > \u001b[22mmigrates an old-schema db',
      '\u001b[31mTestTimeoutError: Test timed out in 5000ms.\u001b[39m',
      ' ❯ test/db-owner.test.ts:92:3',
      '     90|   });',
      '       |   ^',
      '\u001b[31m⎯⎯⎯⎯⎯⎯⎯[1/1]⎯\u001b[39m',
      '      Tests  \u001b[1m\u001b[31m1 failed\u001b[39m\u001b[22m | \u001b[32m763 passed\u001b[39m (764)',
      ...Array.from({ length: 40 }, (_, index) => `web test ${index} passed`),
    ].join('\n');
    const finding = foundOn(
      onTasks(['task_a', 'task_b', 'task_c'], { output }),
    );
    const [example] = finding.examples;

    expect(example.failedTests).toEqual([
      'test/db-owner.test.ts > incident owner columns > migrates an old-schema db',
    ]);
    expect(example.output).toBe(
      [
        'FAIL test/db-owner.test.ts > incident owner columns > migrates an old-schema db',
        'TestTimeoutError: Test timed out in 5000ms.',
        '❯ test/db-owner.test.ts:92:3',
        'Tests 1 failed | 763 passed (764)',
      ].join('\n'),
    );
    expect(example.note).toBe('Failed after hand-over');
  });

  it('proposes fixing the tests when the same tests fail on different tasks', () => {
    const output =
      ' FAIL  test/db-owner.test.ts > owner > migrates an old db\nTestTimeoutError: Test timed out in 5000ms.';
    const finding = foundOn(
      onTasks(['task_a', 'task_b', 'task_c'], { output }),
    );

    expect(finding.facts).toContainEqual({
      label: 'Failed tests',
      value: 'test/db-owner.test.ts > owner > migrates an old db (on 3 tasks)',
    });
    expect(finding.proposal).toBe(
      'Find out why the same tests fail on different tasks, and fix the tests or the code they test: test/db-owner.test.ts > owner > migrates an old db. Tests that fail on work that does not touch them often depend on time, order or machine load',
    );
  });

  it('ends the proposal on the cut mark, with no comma or full stop beside it, when a test name is cut', () => {
    const name = `test/maintenance-events.test.ts > started_event_at migration > does not fire retroactively for active or past windows, ${'and more '.repeat(10)}`;
    const output = ` FAIL  ${name}\nAssertionError: expected 1 to be 0`;
    const finding = foundOn(
      onTasks(['task_a', 'task_b', 'task_c'], { output }),
    );

    expect(finding.proposal).toContain(
      'for active or past windows … Tests that fail on work',
    );
    expect(finding.proposal).not.toMatch(/, …|…\./u);
  });

  it('proposes passing the check before hand-over when each task fails other tests', () => {
    const finding = foundOn(onTasks(['task_a', 'task_b', 'task_c']));

    expect(finding.proposal).toBe(
      'Make the agents pass npm test before they hand over their work',
    );
    expect(
      finding.facts.find((each) => each.label === 'Failed tests')?.value,
    ).toBe(
      'src/settings.spec.ts > settings > reads the default on task_c (on 1 task); src/settings.spec.ts > settings > reads the default on task_b (on 1 task); src/settings.spec.ts > settings > reads the default on task_a (on 1 task)',
    );
  });

  it('says when the output Spotlight keeps does not show the failure, and quotes its last lines', () => {
    const output = Array.from(
      { length: 30 },
      (_, index) => `\u001b[32m✓\u001b[39m web test ${index}`,
    ).join('\n');
    const finding = foundOn(
      onTasks(['task_a', 'task_b', 'task_c'], { output }),
    );
    const [example] = finding.examples;

    expect(example.note).toBe(
      'Failed after hand-over. The output Spotlight keeps does not show the failure: it keeps only the end of the output',
    );
    expect(example.failedTests).toBeUndefined();
    const quoted = example.output?.split('\n') ?? [];

    expect(quoted).toHaveLength(10);
    expect(quoted[9]).toBe('✓ web test 29');
    expect(finding.facts.map((each) => each.label)).not.toContain(
      'Failed tests',
    );
  });

  it('finds nothing on 2 tasks, however often the check fails there', () => {
    expect(
      findings([
        ...onTasks(['task_a', 'task_b']),
        ...onTasks(['task_a', 'task_b']),
        ...onTasks(['task_a', 'task_b']),
      ]),
    ).toEqual([]);
  });

  it('keeps each check apart: another command or repository is another pattern', () => {
    const found = findings([
      ...onTasks(['task_a', 'task_b']),
      ...onTasks(['task_c'], { command: 'npm run lint' }),
      ...onTasks(['task_d'], { repository: 'acme/web' }),
    ]);

    expect(found).toEqual([]);
    expect(
      findings([
        ...onTasks(['task_a', 'task_b', 'task_c']),
        ...onTasks(['task_a', 'task_b', 'task_c'], { repository: 'acme/web' }),
      ]).map((each) => each.key),
    ).toHaveLength(2);
  });

  it('names no repository when the check has none', () => {
    const finding = foundOn(
      onTasks(['task_a', 'task_b', 'task_c'], { repository: null }),
    );

    expect(finding.summary).toBe(
      'Implementation hands over work that fails npm test, on 3 tasks in 14 days',
    );
    expect(finding.facts.map((each) => each.label)).not.toContain('Repository');
  });

  it('counts a run once when its check fails on more than one change', () => {
    const [first] = onTasks(['task_a']);
    const finding = foundOn([
      first,
      { ...first, output: 'again' },
      ...onTasks(['task_b', 'task_c']),
    ]);

    expect(finding.runs).toBe(3);
  });

  it('counts only failures from the last 14 days', () => {
    expect(
      findings([
        ...onTasks(['task_a', 'task_b']),
        failed('task_c', 14 * 24 + 1),
      ]),
    ).toEqual([]);
  });

  it('only ever reports a finding on 3 tasks or more, whatever the failures', () => {
    const failureOf = fc.record({
      task: fc.constantFrom('a', 'b', 'c', 'd'),
      hoursAgo: fc.integer({ min: 0, max: 500 }),
      command: fc.constantFrom('npm test', 'npm run lint'),
    });

    fc.assert(
      fc.property(fc.array(failureOf, { maxLength: 30 }), (drawn) => {
        const failures = drawn.map((each) =>
          failed(each.task, each.hoursAgo, { command: each.command }),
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

describe('settling a check that failed after hand-over', () => {
  const finding = foundOn(onTasks(['task_a', 'task_b', 'task_c']));

  it('waits for the 14 days after the fix and counts the failing runs since', () => {
    expect(
      settling({
        failures: afterFix(['task_d', 'task_e']),
        finding,
        now: daysAfter(5),
      }),
    ).toEqual({
      kind: 'waiting',
      progress: { runs: 2, tasks: 2, waitingFor: 'window-end' },
    });
  });

  it('counts no failure from before the fix, nor of another check', () => {
    expect(
      settling({
        failures: [
          ...onTasks(['task_a', 'task_b', 'task_c']),
          ...afterFix(['task_d', 'task_e', 'task_f'], {
            command: 'npm run lint',
          }),
        ],
        finding,
        now: daysAfter(5),
      }),
    ).toEqual({
      kind: 'waiting',
      progress: { runs: 0, tasks: 0, waitingFor: 'window-end' },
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

  it('settles once 14 days passed with the check failing on fewer than 3 tasks', () => {
    expect(
      settling({
        failures: afterFix(['task_d', 'task_e', 'task_d']),
        finding,
        now: daysAfter(14),
      }),
    ).toEqual({ kind: 'under' });
  });

  it('opens again with a finding from after the fix once it fails on 3 tasks', () => {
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
          'Implementation hands over work that fails npm test in acme/api, on 3 tasks since the fix',
      },
    });
    expect(
      settled.kind === 'over' ? settled.finding.from.getTime() : null,
    ).toBeGreaterThan(NOW.getTime());
  });

  it('counts no failure after the 14 days, so it never waits past them', () => {
    const late = onTasks(
      ['task_d', 'task_e', 'task_f'],
      {},
      (index) => -(15 * 24 + index),
    );

    expect(settling({ failures: late, finding, now: daysAfter(20) })).toEqual({
      kind: 'under',
    });
  });

  it('settles a fixed pattern through the aggregate and opens it again only on failures after the fix', () => {
    const pattern = Pattern.ofFinding({
      id: PatternId.of('pattern_1'),
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of('team_1'),
      lineId: LineId.of('line_1'),
      finding,
      now: NOW,
      surfaces: true,
    });

    expect(pattern.type).toBe('codebase');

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
    expect(fixing.holdsSlot).toBe(false);
    expect(
      pattern.filed({ kind: 'task', taskId: TaskId.of('task_fix') }, NOW)
        .holdsSlot,
    ).toBe(true);
  });
});
