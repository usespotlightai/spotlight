import type { ChangeStackDto } from '@change-review/application/dto/change-stack.dto';
import { withHarnessHoldWaits } from '@change-review/application/services/hold-waits';
import type { HarnessHoldContract } from '@runs/application/ports/held-harnesses.port';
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
  awaitingDraftSince: null,
  canGenerateAgain: false,
});

describe('withHarnessHoldWaits (R11-P3-4, R11-P3-14)', () => {
  it('says a stack still drafting waits while a hold keeps the harness of its run, and why', async () => {
    const holds: Readonly<Partial<Record<string, HarnessHoldContract>>> = {
      run_held: 'usage-limit',
      run_rejected: 'rejected-credential',
    };
    const heldFor = vi.fn(
      async (runIds: readonly RunId[]) =>
        new Map(
          runIds.flatMap((each): [string, HarnessHoldContract][] => {
            const cause = holds[each.value];

            return cause ? [[each.value, cause]] : [];
          }),
        ),
    );

    const stacks = await withHarnessHoldWaits(
      [
        stack('drafting', 'generating', 'run_held'),
        stack('free', 'generating', 'run_free'),
        stack('rejected', 'generating', 'run_rejected'),
        stack('ready', 'ready', 'run_held'),
        stack('pushed', 'generating', null),
      ],
      { heldFor },
    );

    expect(stacks.map((each) => [each.id, each.waiting])).toEqual([
      ['drafting', 'usage-limit'],
      ['free', null],
      ['rejected', 'rejected-credential'],
      ['ready', null],
      ['pushed', null],
    ]);
    expect(heldFor.mock.calls[0]?.[0].map((each) => each.value)).toEqual([
      'run_held',
      'run_free',
      'run_rejected',
    ]);
  });

  it('asks nothing when no stack is drafting', async () => {
    const heldFor = vi.fn();

    await withHarnessHoldWaits([stack('ready', 'ready', 'run_1')], {
      heldFor,
    });

    expect(heldFor).not.toHaveBeenCalled();
  });
});
