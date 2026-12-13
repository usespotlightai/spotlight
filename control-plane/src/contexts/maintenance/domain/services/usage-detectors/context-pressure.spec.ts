import {
  CONTEXT_PRESSURE_RECENT_WITHIN_MS,
  contextPressure,
  contextPressureFinding,
  contextPressureSettling,
} from '@maintenance/domain/services/usage-detectors/context-pressure';
import { settleScopeOf } from '@maintenance/domain/services/usage-detectors/usage-detection';
import type { ProseParagraph } from '@maintenance/domain/value-objects/finding-prose';
import { USAGE_DETECTOR_RULES } from '@maintenance/domain/value-objects/usage-detector';
import type { UsageFinding } from '@maintenance/domain/value-objects/usage-finding.vo';
import type { UsageRun } from '@maintenance/domain/value-objects/usage-run';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-11-29T12:00:00.000Z');

const HOUR_MS = 60 * 60 * 1000;

const WINDOW = 200_000;

const STATION = { id: StationId.of('station_build'), name: 'Implementation' };

let made = 0;

const run = (
  use: number | null,
  hoursAgo: number,
  change: Partial<UsageRun> = {},
): UsageRun => {
  made += 1;
  return {
    runId: RunId.of(`run_${String(made).padStart(4, '0')}`),
    taskId: TaskId.of(`task_${made % 4}`),
    beganAt: new Date(NOW.getTime() - hoursAgo * HOUR_MS),
    succeeded: true,
    cost: { amount: 0.32, currency: 'USD' },
    tokens: { input: 12_000, output: 800, cacheRead: 40_000, cacheWrite: 0 },
    context:
      use === null
        ? null
        : {
            tokens: Math.round(use * WINDOW),
            window: WINDOW,
            overflowed: false,
          },
    model: 'claude-sonnet-4-5',
    effort: 'medium',
    agentFingerprint: 'config_old',
    skills: [],
    skillsRead: [],
    tools: [],
    toolsUsed: [],
    memories: { briefed: [], duringRun: [] },
    ...change,
  };
};

// A run that died with "Prompt is too long": its last reading came before the read that overflowed it.
const overflowed = (lastUse: number, hoursAgo: number): UsageRun => {
  const each = run(lastUse, hoursAgo, { succeeded: null });

  return {
    ...each,
    context: {
      tokens: Math.round(lastUse * WINDOW),
      window: WINDOW,
      overflowed: true,
    },
  };
};

const runs = (uses: readonly (number | null)[]): UsageRun[] =>
  uses.map((use, index) => run(use, uses.length - index));

const found = (each: readonly UsageRun[], now = NOW) =>
  contextPressureFinding({ station: STATION, runs: each, now });

const pressed = (): UsageFinding => {
  const finding = found(
    runs([0.5, 0.82, 0.9, 0.55, 0.85, 0.95, 0.58, 0.81, 0.4, 0.88]),
  );

  if (!finding) {
    throw new Error('the station has room in its context');
  }

  return finding;
};

const RULE = USAGE_DETECTOR_RULES['context-pressure'];

const scopeAfter = (finding: UsageFinding, fixingSince: Date, now: Date) =>
  settleScopeOf({
    window: RULE.settle,
    finding,
    fixingSince,
    now,
    configChange: false,
  });

const shownOf = (paragraph: ProseParagraph | null | undefined): string =>
  (paragraph ?? [])
    .map((each) => (each.kind === 'station' ? each.name : each.text))
    .join('');

describe('the context pressure detector', () => {
  it('reads as the runs that filled the context window, against the limit, with the median as its share', () => {
    const { prose } = pressed();

    expect(prose?.headline).toBe(
      'Implementation runs often use 60% or more of the context window',
    );
    expect(shownOf(prose?.paragraphs[0])).toBe(
      'At Implementation, 6 of the last 10 runs used 60% or more of the context window. The median use is 82%. The limit is 50% of the runs.',
    );
    expect(shownOf(prose?.paragraphs[1])).toBe(
      'The fullest run used 95% of its window, 190k of 200k tokens. The context window is 200k tokens. The runs use claude-sonnet-4-5.',
    );
    expect(prose?.share).toEqual({
      part: 'Context used',
      rest: 'Free',
      percent: 82,
    });
    expect(shownOf(prose?.proposal)).toBe(
      'Split the station, shorten its prompt, or move detail into a skill.',
    );
  });

  it('names 3 window sizes and 3 models when the runs use more, so the paragraph stays in its limit', () => {
    const many = [0.82, 0.9, 0.85, 0.95, 0.81, 0.88, 0.7, 0.75, 0.5, 0.4].map(
      (use, index) => {
        const window = WINDOW + index * 10_000;

        return run(use, 10 - index, {
          context: {
            tokens: Math.round(use * window),
            window,
            overflowed: false,
          },
          model: `model-${index}`,
        });
      },
    );

    const prose = found(many)?.prose;

    expect(shownOf(prose?.paragraphs[1])).toBe(
      'The fullest run used 95% of its window, 218.5k of 230k tokens. The runs use 10 context window sizes, for example 200k, 210k and 220k tokens. The runs use 10 models, for example model-0, model-1 and model-2.',
    );
  });

  it('finds a station whose recent runs fill most of the context window', () => {
    const finding = pressed();

    expect(finding.key).toBe('usage:context-pressure:station_build');
    expect(finding.summary).toBe(
      'Implementation used 60% or more of the context window on 6 of the last 10 runs, with a median of 82%',
    );
    expect(finding.measure).toEqual({
      value: 60,
      threshold: 50,
      unit: 'percent of runs over 60% of the context window',
      currency: null,
    });
    expect(finding).toMatchObject({
      runs: 10,
      tasks: 4,
      subject: null,
      agentFingerprint: 'config_old',
    });
    expect(finding.proposal).toBe(
      'Split the station, shorten its prompt, or move detail into a skill',
    );
  });

  it('gives the share, the median and the highest use as facts', () => {
    expect(pressed().facts).toEqual([
      { label: 'Runs over 60% of the context window', value: '6 of 10' },
      { label: 'Median context use', value: '82%' },
      {
        label: 'Highest context use',
        value: '95%, 190k of 200k tokens',
      },
      { label: 'Context window', value: '200k tokens' },
      { label: 'Model', value: 'claude-sonnet-4-5' },
    ]);
  });

  it('shows the 3 runs with the highest use as examples', () => {
    expect(pressed().examples.map((each) => each.note)).toEqual([
      '95% of a 200k token context window, succeeded',
      '90% of a 200k token context window, succeeded',
      '88% of a 200k token context window, succeeded',
    ]);
  });

  it('counts a run that reports more context than its window as over', () => {
    expect(found(runs([1.05, 0.9, 0.9, 0.1, 0.1]))?.facts).toContainEqual({
      label: 'Highest context use',
      value: '105%, 210k of 200k tokens',
    });
  });

  it('leaves runs with no known context out of the share', () => {
    expect(
      found(runs([0.9, null, 0.85, 0.9, null, 0.95, 0.88]))?.measure,
    ).toMatchObject({ value: 100 });
  });

  it('counts a run at exactly 60% of the window as over', () => {
    expect(found(runs([0.6, 0.6, 0.6, 0.1, 0.1]))?.measure.value).toBe(60);
  });

  it('finds nothing when under half of the recent runs go over 60%', () => {
    expect(
      found(runs([0.9, 0.9, 0.9, 0.9, 0.5, 0.5, 0.5, 0.5, 0.5, 0.59])),
    ).toBeNull();
  });

  it('finds a station from 5 runs on 2 tasks, the evidence minimum', () => {
    const on = (task: string) => (each: UsageRun) => ({
      ...each,
      taskId: TaskId.of(task),
    });
    const five = runs([0.9, 0.9, 0.9, 0.9, 0.9]);
    const four = runs([0.9, 0.9, 0.9, 0.9]);

    expect(
      found([...five.slice(0, 4).map(on('task_a')), on('task_b')(five[4])]),
    ).not.toBeNull();
    expect(
      found([...four.slice(0, 3).map(on('task_a')), on('task_b')(four[3])]),
    ).toBeNull();
  });

  it('finds nothing below the evidence minimum of runs with a known window', () => {
    expect(found(runs([0.95, 0.95, 0.95, 0.95, null, null]))).toBeNull();
  });

  it('finds nothing when the recent runs are all on one task', () => {
    const one = (each: UsageRun) => ({ ...each, taskId: TaskId.of('task_x') });

    expect(found(runs([0.9, 0.9, 0.9, 0.9, 0.9]).map(one))).toBeNull();
  });

  it('measures only the last 10 runs, and only those of the last 14 days', () => {
    const old = Array.from({ length: 10 }, (_, index) =>
      run(0.95, CONTEXT_PRESSURE_RECENT_WITHIN_MS / HOUR_MS + 10 + index),
    );

    expect(found(old)).toBeNull();
    const earlier = Array.from({ length: 10 }, (_, index) =>
      run(0.95, 30 - index),
    );

    expect(found([...earlier, ...runs(Array(10).fill(0.3))])).toBeNull();
  });

  it('counts a run that overflowed its window as full, whatever its last reading', () => {
    const each = [
      ...Array.from({ length: 7 }, (_, index) => overflowed(0.73, 20 - index)),
      run(0.39, 5),
      run(0.33, 4),
    ];
    const finding = found(each);

    expect(finding?.measure.value).toBe(78);
    expect(finding?.summary).toBe(
      'Implementation used 60% or more of the context window on 7 of the last 9 runs (7 overflowed it), with a median of 100%',
    );
    expect(finding?.facts).toEqual([
      { label: 'Runs over 60% of the context window', value: '7 of 9' },
      { label: 'Runs that overflowed the context window', value: '7 of 9' },
      { label: 'Median context use', value: '100%' },
      {
        label: 'Highest context use',
        value: 'Overflowed, last read at 146k of 200k tokens',
      },
      { label: 'Context window', value: '200k tokens' },
      { label: 'Model', value: 'claude-sonnet-4-5' },
    ]);
    expect(finding?.examples[0].note).toBe(
      'Overflowed its 200k token context window, no verdict yet',
    );
  });

  it('counts an overflowed run as over even when its last reading was low', () => {
    const each = [
      overflowed(0.2, 5),
      overflowed(0.2, 4),
      overflowed(0.2, 3),
      run(0.1, 2),
      run(0.1, 1),
    ];

    expect(found(each)?.measure.value).toBe(60);
  });

  it('counts a run that overflowed before any reading as full', () => {
    const unread = (hoursAgo: number): UsageRun => ({
      ...run(null, hoursAgo, { succeeded: null }),
      context: { tokens: null, window: null, overflowed: true },
    });
    const finding = found([
      unread(5),
      unread(4),
      unread(3),
      run(0.1, 2),
      run(0.1, 1),
    ]);

    expect(finding?.measure.value).toBe(60);
    expect(finding?.facts).toContainEqual({
      label: 'Highest context use',
      value: 'Overflowed before any reading',
    });
    expect(finding?.facts).toContainEqual({
      label: 'Context window',
      value: '200k tokens',
    });
    expect(finding?.examples[0].note).toBe(
      'Overflowed its context window before any reading, no verdict yet',
    );
  });

  it('reads runs with a known context, and overflowed ones nobody labelled, as many as it measures', () => {
    expect(contextPressure.read.kept).toBe('context-known');
    expect(contextPressure.read.undecided).toBe('kept-when-overflowed');
    expect(contextPressure.read.latest(30)).toBe(10);
  });

  it('measures the share of runs at 60% or more of the window', () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 0, max: WINDOW * 1.2 }), {
          minLength: 5,
          maxLength: 10,
        }),
        (used) => {
          const uses = used.map((tokens) => tokens / WINDOW);
          const each = runs(uses);
          const finding = found(each);
          const over = used.filter((tokens) => tokens >= WINDOW * 0.6).length;

          expect(finding?.measure.value ?? null).toBe(
            over * 2 >= uses.length
              ? Math.round((over / uses.length) * 100)
              : null,
          );
        },
      ),
    );
  });
});

describe('an overflowed run', () => {
  it('weighs as much as a run at the full window, whatever its last reading', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            use: fc.double({ min: 0, max: 1, noNaN: true }),
            died: fc.boolean(),
          }),
          { minLength: 5, maxLength: 10 },
        ),
        (shapes) => {
          const each = shapes.map((shape, index) =>
            shape.died
              ? overflowed(shape.use, shapes.length - index)
              : run(shape.use, shapes.length - index),
          );
          const full = shapes.map((shape, index) =>
            run(shape.died ? 1 : shape.use, shapes.length - index),
          );

          expect(found(each)?.measure ?? null).toEqual(
            found(full)?.measure ?? null,
          );
        },
      ),
    );
  });
});

describe('settling context pressure', () => {
  const fixingSince = new Date(NOW.getTime() - 48 * HOUR_MS);
  const later = new Date(fixingSince.getTime() + 15 * 24 * HOUR_MS);

  const afterFix = (uses: readonly number[], config = 'config_new') =>
    uses.map((use, index) =>
      run(use, 40 - index, { agentFingerprint: config }),
    );

  const settled = (each: readonly UsageRun[], now = NOW) => {
    const finding = pressed();

    return contextPressureSettling({
      station: STATION,
      afterFix: each,
      finding,
      scope: scopeAfter(finding, fixingSince, now),
    });
  };

  it('settles when fewer than 3 of the next 10 runs go over 60%', () => {
    expect(
      settled(afterFix([0.9, 0.9, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5])),
    ).toEqual({ kind: 'under' });
  });

  it('opens again when 3 of the next 10 runs go over 60%', () => {
    const settling = settled(
      afterFix([0.9, 0.9, 0.9, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5]),
    );

    expect(settling.kind).toBe('over');
    expect(settling.kind === 'over' && settling.finding.measure).toEqual({
      value: 30,
      threshold: 30,
      unit: 'percent of runs over 60% of the context window',
      currency: null,
    });
    expect(settling.kind === 'over' && settling.finding.summary).toBe(
      'Implementation used 60% or more of the context window on 3 of the 10 runs after the fix, with a median of 50%',
    );
  });

  it('judges only the first 10 runs after the fix', () => {
    expect(
      settled(
        afterFix([
          0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.9, 0.9, 0.9, 0.9, 0.9,
        ]),
      ),
    ).toEqual({ kind: 'under' });
  });

  it('waits for 10 runs on a new config before the settle window ends', () => {
    expect(settled(afterFix([0.5, 0.5, 0.5, 0.5]))).toEqual({
      kind: 'waiting',
      progress: { runs: 4, tasks: null, waitingFor: 'runs-on-new-config' },
    });
    expect(settled(afterFix(Array(10).fill(0.5), 'config_old'))).toEqual({
      kind: 'waiting',
      progress: { runs: 0, tasks: null, waitingFor: 'runs-on-new-config' },
    });
  });

  it('counts runs on any config once the settle window ends', () => {
    expect(settled(afterFix(Array(10).fill(0.5), 'config_old'), later)).toEqual(
      { kind: 'under' },
    );
  });

  it('waits for another task when the 10 runs are all on one task', () => {
    const one = (each: UsageRun) => ({ ...each, taskId: TaskId.of('task_x') });

    expect(settled(afterFix(Array(12).fill(0.5)).map(one))).toEqual({
      kind: 'waiting',
      progress: { runs: 10, tasks: null, waitingFor: 'another-task' },
    });
  });

  it('opens again when 3 of the next 10 runs overflow their window', () => {
    const each = afterFix(Array(10).fill(0.4));
    const died = [0, 1, 2].map((index) => ({
      ...each[index],
      context: { tokens: 0.5 * WINDOW, window: WINDOW, overflowed: true },
    }));

    expect(settled([...died, ...each.slice(3)]).kind).toBe('over');
  });

  it('settles exactly when fewer than 3 of the first 10 runs go over', () => {
    fc.assert(
      fc.property(
        fc.array(fc.boolean(), { minLength: 10, maxLength: 16 }),
        (overs) => {
          const settling = settled(
            afterFix(overs.map((over) => (over ? 0.9 : 0.4))),
          );
          const first = overs.slice(0, 10).filter(Boolean).length;

          expect(settling.kind).toBe(first < 3 ? 'under' : 'over');
        },
      ),
    );
  });

  it('judges only the first 10 runs, even when it waits past them for another task', () => {
    const on = (task: string) => (each: UsageRun) => ({
      ...each,
      taskId: TaskId.of(task),
    });
    const uses = [0.9, 0.9, 0.4, 0.4, 0.4, 0.4, 0.4, 0.4, 0.4, 0.4, 0.9, 0.9];
    const each = afterFix(uses);

    expect(
      settled([...each.slice(0, 11).map(on('task_a')), on('task_b')(each[11])]),
    ).toEqual({ kind: 'under' });

    const over = afterFix([0.9, 0.9, 0.9, ...uses.slice(3)]);
    const settling = settled([
      ...over.slice(0, 11).map(on('task_a')),
      on('task_b')(over[11]),
    ]);

    expect(settling.kind === 'over' && settling.finding.measure.value).toBe(30);
  });

  it('never removes a finding from the station', () => {
    expect(
      contextPressure.removed({ finding: pressed(), newest: run(0.1, 0) }),
    ).toBe(false);
  });
});
