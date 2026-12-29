import type {
  LinesPort,
  MaintainedLine,
} from '@maintenance/application/ports/lines.port';
import { PatternLinking } from '@maintenance/application/services/pattern-linking.service';
import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import { aToolCallPattern } from '@maintenance/domain/aggregates/usage-pattern.fake-spec';
import { InvalidPatternError } from '@maintenance/domain/exceptions/invalid-pattern.error';
import { UnknownPatternError } from '@maintenance/domain/exceptions/unknown-pattern.error';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-02T12:00:00.000Z');

const LATER = new Date('2026-12-02T13:00:00.000Z');

const NIGHT_MS = 24 * 60 * 60 * 1000;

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
  const clock = { at: LATER };
  const saved: string[] = [];
  // What reading the patterns of a line meets, from the given read on.
  const failing = { from: Number.POSITIVE_INFINITY, reads: 0 };
  const stored = new Map(patterns.map((each) => [each.id.value, each]));
  let folded = 0;
  const service = new PatternLinking(
    partial<PatternRepository>({
      find: async (id) => stored.get(id.value) ?? null,
      ofLineLocked: async (lineId) => {
        failing.reads += 1;

        if (failing.reads >= failing.from) {
          throw new Error('the database is gone');
        }

        return [...stored.values()].filter((each) =>
          each.lineId.equals(lineId),
        );
      },
      save: async (pattern) => {
        saved.push(pattern.id.value);
        stored.set(pattern.id.value, pattern);
      },
    }),
    partial<LinesPort>({
      all: async () =>
        ['line_broken', 'line_1'].map((id) =>
          partial<MaintainedLine>({ id: LineId.of(id) }),
        ),
    }),
    {
      twinsFolded: async (lineId) => {
        if (lineId.value === 'line_broken') {
          throw new Error('its patterns do not load');
        }
        folded += 1;
      },
    },
    { now: () => clock.at, sleep: async () => {} },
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

  return { service, of, folded: () => folded, clock, saved, failing };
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

  it('writes a pattern only when its link changes', async () => {
    const { service, saved } = linking([failing(), looping()]);

    await service.linked(LineId.of('line_1'));
    await service.linked(LineId.of('line_1'));

    expect(saved).toEqual(['pattern_loop']);
  });

  it('holds an unlink when the others cannot be linked again, and leaves none linked to the pattern', async () => {
    const {
      service,
      of,
      failing: reading,
    } = linking([failing(), looping(), looping('pattern_loop_2')]);

    await service.linked(LineId.of('line_1'));
    reading.from = reading.reads + 2;

    const unlinked = await service.unlink(of('pattern_failing').id);

    expect(unlinked).toBe(of('pattern_failing'));
    expect(
      ['pattern_loop', 'pattern_loop_2'].map(
        (id) =>
          of(id).link?.to.value !== 'pattern_failing' &&
          of(id).separatedBy(unlinked),
      ),
    ).toEqual([true, true]);
  });

  it('refuses to unlink a pattern that is gone', async () => {
    const { service } = linking([failing()]);

    await expect(service.unlink(PatternId.of('pattern_gone'))).rejects.toThrow(
      UnknownPatternError,
    );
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

  it('merges and links each line once a night, also when another line fails', async () => {
    const { service, of, folded, clock } = linking([failing(), looping()]);

    await service.processDue();
    clock.at = new Date(LATER.getTime() + NIGHT_MS - 1);
    await service.processDue();

    expect(folded()).toBe(1);
    expect(of('pattern_loop').link?.to.value).toBe('pattern_failing');

    clock.at = new Date(LATER.getTime() + NIGHT_MS);
    await service.processDue();

    expect(folded()).toBe(2);
  });

  it('links no line after the one it is at once the process stops', async () => {
    const { service, folded } = linking([failing(), looping()]);
    const stopping = new AbortController();
    stopping.abort();

    await service.processDue(stopping.signal);
    expect(folded()).toBe(0);

    await service.processDue();
    expect(folded()).toBe(1);
  });
});
