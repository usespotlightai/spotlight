import type {
  ReviewedTask,
  RunForReview,
  WorkPort,
} from '@change-review/application/ports/work.port';
import { HeldStacks } from '@change-review/application/services/held-stacks.service';
import type { ChangeStack } from '@change-review/domain/aggregates/change-stack.aggregate';
import { ChangeStackVersionConflictError } from '@change-review/domain/exceptions/change-stack-version-conflict.error';
import type { ChangeStackRepository } from '@change-review/domain/repositories/change-stack.repository';
import {
  draftedStack,
  heldStack,
} from '@change-review/testing/held-stacks.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { describe, expect, it } from 'vitest';

const TASK = TaskId.of('task-1');

const holding = (
  stacks: readonly ChangeStack[],
  over: {
    working?: boolean;
    betweenRuns?: boolean;
    task?: boolean;
    conflicts?: number;
    reloaded?: null;
  } = {},
) => {
  const wanted: string[] = [];
  let conflicts = over.conflicts ?? 0;
  const repository = partial<ChangeStackRepository>({
    ofTask: async () => stacks,
    ofRun: async () => stacks,
    find: async (id) =>
      over.reloaded === null
        ? null
        : (stacks.find((each) => each.id.equals(id)) ?? null),
    save: async (stack) => {
      if (conflicts > 0) {
        conflicts -= 1;
        throw new ChangeStackVersionConflictError(stack.id.value);
      }
      expect(stack.hasPendingJob).toBe(true);
      wanted.push(stack.id.value);
    },
  });
  const work = partial<WorkPort>({
    task: async () =>
      over.task === false
        ? null
        : partial<ReviewedTask>({
            id: TASK,
            currentRunId: RunId.of('run-9'),
            working: over.betweenRuns ?? false,
          }),
    run: async () =>
      over.betweenRuns
        ? null
        : partial<RunForReview>({ working: over.working ?? false }),
  });

  return { held: new HeldStacks(repository, work), wanted };
};

describe('HeldStacks', () => {
  const superseded = heldStack('first', { minute: 1, line: 'old' });
  const latest = heldStack('second', { minute: 2 });

  it('drafts the newest stack once the task stops for a person', async () => {
    const { held, wanted } = holding([superseded, latest]);

    await held.settled(TASK);

    expect(wanted).toEqual(['second']);
  });

  it('drafts nothing while an agent still works on the task, or for a task that is gone', async () => {
    const working = holding([latest], { working: true });
    const gone = holding([latest], { task: false });

    await working.held.settled(TASK);
    await gone.held.settled(TASK);

    expect([...working.wanted, ...gone.wanted]).toEqual([]);
  });

  it('drafts nothing between two stations, while the next run is assigned but not queued', async () => {
    const { held, wanted } = holding([latest], { betweenRuns: true });

    await held.settled(TASK);

    expect(wanted).toEqual([]);
  });

  it('drafts a stack someone opens, superseded or not, and leaves alone one already drafted', async () => {
    const ready = draftedStack(heldStack('ready', { minute: 3 }));
    const { held, wanted } = holding([superseded, latest, ready]);

    await held.viewed([superseded.id, ready.id]);

    expect(wanted).toEqual(['first']);
  });

  it('drafts every held stack of a run whose work is about to be judged, superseded or not (R11-P1-88)', async () => {
    const ready = draftedStack(heldStack('ready', { minute: 3 }));
    const { held, wanted } = holding([superseded, latest, ready]);

    await held.wantOfRun(RunId.of('run-1'));

    expect(wanted).toEqual(['first', 'second']);
  });

  it('lets the held stacks of the same change take a drafted stack’s layers', async () => {
    const ready = draftedStack(heldStack('ready', { minute: 3 }));
    const { held, wanted } = holding([superseded, latest, ready]);

    await held.drafted(ready.id);

    expect(wanted).toEqual(['second']);
  });

  it('leaves the held stacks of the change alone when a person generated the drafted one again, and releases them when they are wanted', async () => {
    const again = draftedStack(
      heldStack('again', { minute: 1 })
        .want()
        .stopUndrafted(new Date(Date.UTC(2026, 11, 3, 11)))
        .generateAgain(),
    );
    const older = heldStack('older', { minute: 0 });
    const { held, wanted } = holding([older, again, latest]);

    await held.drafted(again.id);
    expect(wanted).toEqual([]);

    await held.settled(TASK);
    await held.viewed([older.id]);
    expect(wanted).toEqual(['second', 'older']);
  });

  it('wants a stack again after a conflict when it is still held, and leaves one released meanwhile', async () => {
    const stillHeld = holding([latest], { conflicts: 1 });
    const released = holding([latest], { conflicts: 1, reloaded: null });

    await stillHeld.held.settled(TASK);
    await released.held.settled(TASK);

    expect(stillHeld.wanted).toEqual(['second']);
    expect(released.wanted).toEqual([]);
  });
});
