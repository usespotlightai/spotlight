import type {
  LinesPort,
  MaintainedLine,
} from '@maintenance/application/ports/lines.port';
import { PatternLinking } from '@maintenance/application/services/pattern-linking.service';
import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import { aToolCallPattern } from '@maintenance/domain/aggregates/usage-pattern.fake-spec';
import { InvalidPatternError } from '@maintenance/domain/exceptions/invalid-pattern.error';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-02T12:00:00.000Z');

const LATER = new Date('2026-12-02T13:00:00.000Z');

const TASKS = ['task_a', 'task_b', 'task_c', 'task_d'];

const failing = () =>
  aToolCallPattern({
    id: 'pattern_failing',
    detector: 'failing-tool-call',
    command: 'bash',
    tasks: TASKS,
    at: NOW,
  });

const looping = (id = 'pattern_loop') =>
  aToolCallPattern({
    id,
    detector: 'retry-loop',
    command: 'bash',
    tasks: TASKS,
    at: LATER,
  });

const linking = (patterns: readonly Pattern[]) => {
  const stored = new Map(patterns.map((each) => [each.id.value, each]));
  let folded = 0;
  const service = new PatternLinking(
    partial<PatternRepository>({
      find: async (id) => stored.get(id.value) ?? null,
      ofLineLocked: async () => [...stored.values()],
      save: async (pattern) => {
        stored.set(pattern.id.value, pattern);
      },
    }),
    partial<LinesPort>({
      all: async () => [partial<MaintainedLine>({ id: LineId.of('line_1') })],
    }),
    {
      twinsFolded: async () => {
        folded += 1;
      },
    },
    { now: () => LATER, sleep: async () => {} },
    { inTransaction: (work) => work() },
    { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
  );
  const of = (id: string): Pattern => {
    const found = stored.get(id);

    if (!found) {
      throw new Error(`no ${id}`);
    }

    return found;
  };

  return { service, of, folded: () => folded };
};

describe('linking the patterns of a line', () => {
  it('links the retry loop to the failing call of the same command, with why (R7-7)', async () => {
    const { service, of } = linking([failing(), looping()]);

    await service.linked(LineId.of('line_1'));

    expect(of('pattern_loop').link).toMatchObject({
      reason: 'Same failing command, bash, on the same tasks',
    });
    expect(of('pattern_loop').link?.to.value).toBe('pattern_failing');
    expect(of('pattern_failing').link).toBeNull();
    expect(of('pattern_loop').state).toBe('surfaced');
  });

  it('files a pattern linked to one already filed into that one task, holding no slot of its own', async () => {
    const filed = failing().filed(
      { kind: 'task', taskId: TaskId.of('fix_lint') },
      NOW,
    );
    const { service, of } = linking([filed, looping()]);

    await service.linked(LineId.of('line_1'));

    expect(of('pattern_loop').state).toBe('filed');
    expect(of('pattern_loop').fixedIn?.value).toBe('fix_lint');
  });

  it('never links a pattern again once a person unlinked it', async () => {
    const { service, of } = linking([failing(), looping()]);

    await service.linked(LineId.of('line_1'));
    await service.unlink(of('pattern_loop').id);
    await service.linked(LineId.of('line_1'));

    expect(of('pattern_loop').link).toBeNull();
    expect(of('pattern_loop').separatedFrom.map((each) => each.value)).toEqual([
      'pattern_failing',
    ]);
    expect(of('pattern_loop').state).toBe('surfaced');
  });

  it('refuses to unlink a pattern that is linked to none', async () => {
    const { service, of } = linking([failing()]);

    await expect(service.unlink(of('pattern_failing').id)).rejects.toThrow(
      InvalidPatternError,
    );
  });

  it('keeps the others linked when a person unlinks their lead', async () => {
    const { service, of } = linking([
      failing(),
      looping(),
      looping('pattern_loop_2'),
    ]);

    await service.linked(LineId.of('line_1'));
    await service.unlink(of('pattern_failing').id);

    expect(of('pattern_failing').link).toBeNull();
    expect(
      [of('pattern_loop'), of('pattern_loop_2')].map(
        (each) => each.link?.to.value ?? null,
      ),
    ).toEqual([null, 'pattern_loop']);
  });

  it('merges and links each line once a night', async () => {
    const { service, of, folded } = linking([failing(), looping()]);

    await service.processDue();
    await service.processDue();

    expect(folded()).toBe(1);
    expect(of('pattern_loop').link?.to.value).toBe('pattern_failing');
  });
});
