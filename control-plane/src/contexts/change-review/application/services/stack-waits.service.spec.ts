import type { StackWaitDto } from '@change-review/application/dto/change-stack.dto';
import { StackWaits } from '@change-review/application/services/stack-waits.service';
import type { ChangeStack } from '@change-review/domain/aggregates/change-stack.aggregate';
import {
  draftedStack,
  heldStack,
} from '@change-review/testing/held-stacks.fake-spec';
import type { HarnessHoldFact } from '@runs/application/ports/held-harnesses.port';
import { JOB_BACKOFF_MS } from '@shared-kernel/domain/value-objects/pending-job.vo';
import { describe, expect, it } from 'vitest';

const NOON = new Date(Date.UTC(2026, 11, 3, 12));

const RETRIED = new Date(NOON.getTime() + JOB_BACKOFF_MS);

const RESET = new Date(Date.UTC(2026, 11, 3, 14));

const BUSY: StackWaitDto = {
  reason: 'no-pool-has-room',
  until: null,
  quiet: null,
  image: null,
  harness: null,
};

const shownOf = (stack: ChangeStack) => ({
  id: stack.id.value,
  state: stack.state,
  runId: stack.runId?.value ?? null,
});

const reading = (
  stacks: readonly ChangeStack[],
  found: {
    readonly queued?: Readonly<Record<string, StackWaitDto>>;
    readonly held?: Readonly<Record<string, HarnessHoldFact>>;
  } = {},
) => {
  const read: string[] = [];
  const waits = new StackWaits(
    {
      find: async (id) => {
        read.push(`stack ${id.value}`);
        return stacks.find((each) => each.id.equals(id)) ?? null;
      },
      ofTask: async (taskId) => {
        read.push(`stacks of ${taskId.value}`);
        return stacks.filter((each) => each.taskId?.equals(taskId));
      },
    },
    {
      of: async (workspaceId, round) => {
        const asked = `${workspaceId.value}/${round.stackId.value}/${round.attempt}`;
        read.push(`session ${asked}`);
        return found.queued?.[asked] ?? null;
      },
    },
    {
      heldFor: async (runIds) => {
        read.push(...runIds.map((each) => `hold on ${each.value}`));
        return new Map(
          runIds.flatMap((each) => {
            const hold = found.held?.[each.value];
            return hold ? [[each.value, hold] as const] : [];
          }),
        );
      },
    },
    { now: () => NOON },
  );

  return { waits, read };
};

const wanted = (id: string) => heldStack(id).want();

const asked = (id: string) => wanted(id).leaseJob(NOON).waitJob(NOON);

describe('StackWaits', () => {
  it('says why the session that drafts it now has no runner yet', async () => {
    const stack = wanted('mine')
      .leaseJob(NOON)
      .scheduleRetry(NOON)
      .leaseJob(RETRIED)
      .waitJob(RETRIED);
    const { waits } = reading([stack], {
      queued: { 'workspace-1/mine/2': BUSY },
    });

    expect(await waits.of(shownOf(stack))).toEqual(BUSY);
  });

  it('says what its own session waits for before a hold on the harness of its run, which may be another one', async () => {
    const stack = asked('mine');
    const { waits, read } = reading([stack], {
      queued: { 'workspace-1/mine/1': BUSY },
      held: { 'run-mine': { cause: 'usage-limit', until: RESET } },
    });

    expect(await waits.of(shownOf(stack))).toEqual(BUSY);
    expect(read).toEqual(['stack mine', 'session workspace-1/mine/1']);
  });

  it('says nothing while a session drafts it, or it is about to ask for one', async () => {
    for (const stack of [asked('drafted'), wanted('starts')]) {
      expect(await reading([stack]).waits.of(shownOf(stack))).toBeNull();
    }
  });

  it.each(['usage-limit', 'rejected-credential'] as const)(
    'says that a hold keeps the harness of its run, and until when: %s (R11-P3-4, R11-P3-14)',
    async (cause) => {
      const held = { 'run-mine': { cause, until: RESET } };

      for (const stack of [asked('mine'), wanted('mine'), heldStack('mine')]) {
        expect(
          await reading([stack], { held }).waits.of(shownOf(stack)),
        ).toEqual({ ...BUSY, reason: cause, until: RESET.toISOString() });
      }
    },
  );

  it('says that it takes the draft of another stack', async () => {
    const stack = wanted('mine').leaseJob(NOON).stepBack(NOON);
    const { waits } = reading([stack, asked('twin')]);

    expect(await waits.of(shownOf(stack))).toEqual({
      ...BUSY,
      reason: 'shared-draft',
    });
  });

  it('says when it is tried again', async () => {
    const stack = wanted('mine').leaseJob(NOON).scheduleRetry(NOON);
    const { waits } = reading([stack]);

    expect(await waits.of(shownOf(stack))).toEqual({
      ...BUSY,
      reason: 'next-try',
      until: RETRIED.toISOString(),
    });
  });

  it('reads nothing for a stack that is ready, and says nothing of one that settled meanwhile', async () => {
    const ready = draftedStack(heldStack('mine'));
    const { waits, read } = reading([ready]);

    expect(await waits.of(shownOf(ready))).toBeNull();
    expect(read).toEqual([]);

    expect(
      await waits.of({ ...shownOf(ready), state: 'generating' }),
    ).toBeNull();
    expect(read).toEqual(['stack mine']);
  });
});
