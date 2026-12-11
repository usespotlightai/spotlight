import type { ChangeStackDto } from '@change-review/application/dto/change-stack.dto';
import { withUsageLimitWaits } from '@change-review/application/services/usage-limit-waits';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { describe, expect, it, vi } from 'vitest';

const stack = (
  id: string,
  state: ChangeStackDto['state'],
  runId: string | null,
): ChangeStackDto => ({
  id,
  repository: null,
  state,
  failure: null,
  startedAt: '2026-12-10T11:46:00.000Z',
  completedAt: null,
  files: [],
  cohorts: [],
  removed: [],
  check: null,
  runId,
  push: null,
  waiting: null,
});

describe('withUsageLimitWaits (R11-P3-4)', () => {
  it('says a stack still drafting waits while a usage limit holds the model account of its run', async () => {
    const heldUntil = vi.fn(
      async (runIds: readonly RunId[]) =>
        new Map(
          runIds
            .filter((each) => each.value === 'run_held')
            .map((each) => [each.value, new Date('2026-12-10T14:20:00Z')]),
        ),
    );

    const stacks = await withUsageLimitWaits(
      [
        stack('drafting', 'generating', 'run_held'),
        stack('free', 'generating', 'run_free'),
        stack('ready', 'ready', 'run_held'),
        stack('pushed', 'generating', null),
      ],
      { heldUntil },
    );

    expect(stacks.map((each) => [each.id, each.waiting])).toEqual([
      ['drafting', 'usage-limit'],
      ['free', null],
      ['ready', null],
      ['pushed', null],
    ]);
    expect(heldUntil.mock.calls[0]?.[0].map((each) => each.value)).toEqual([
      'run_held',
      'run_free',
    ]);
  });

  it('asks nothing when no stack is drafting', async () => {
    const heldUntil = vi.fn();

    await withUsageLimitWaits([stack('ready', 'ready', 'run_1')], {
      heldUntil,
    });

    expect(heldUntil).not.toHaveBeenCalled();
  });
});
