import type {
  ChangeStackDto,
  StackWaitDto,
} from '@change-review/application/dto/change-stack.dto';
import type { SessionWaitDto } from '@change-review/application/ports/drafting-waits.port';
import { StackWaits } from '@change-review/application/services/stack-waits.service';
import type { ChangeStack } from '@change-review/domain/aggregates/change-stack.aggregate';
import {
  draftedStack,
  heldStack,
} from '@change-review/testing/held-stacks.fake-spec';
import type { HarnessHoldFact } from '@runs/application/ports/held-harnesses.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import {
  JOB_BACKOFF_MS,
  MAX_WAIT_MS,
} from '@shared-kernel/domain/value-objects/pending-job.vo';
import { describe, expect, it } from 'vitest';

const NOON = new Date(Date.UTC(2026, 11, 3, 12));

const RETRIED = new Date(NOON.getTime() + JOB_BACKOFF_MS);

const RESET = new Date(Date.UTC(2026, 11, 3, 14));

const BUSY: StackWaitDto = {
  reason: 'no-pool-has-room',
  until: null,
  stopsAt: null,
  quiet: null,
  image: null,
  harness: null,
};

const shownOf = (stack: ChangeStack) => ({
  id: stack.id.value,
  state: stack.state,
});

const reading = (
  stacks: readonly ChangeStack[],
  found: {
    readonly queued?: Readonly<Record<string, SessionWaitDto>>;
    readonly held?: Readonly<Record<string, HarnessHoldFact>>;
  } = {},
  now = NOON,
) => {
  const read: string[] = [];
  const waits = new StackWaits(
    {
      inLineWith: async (ids) => {
        const own = stacks.filter((each) =>
          ids.some((id) => id.equals(each.id)),
        );
        read.push(`line of ${ids.map((id) => id.value).join(' and ')}`);
        return stacks
          .filter((each) =>
            own.some(
              (one) => one === each || one.taskId?.equals(present(each.taskId)),
            ),
          )
          .map((each) => each.inLine);
      },
      ofIds: async (ids) => {
        read.push(`changes of ${ids.map((id) => id.value).join(' and ')}`);
        return stacks.filter((each) => ids.some((id) => id.equals(each.id)));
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
    { now: () => now },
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
    expect(read).toEqual(['line of mine', 'session workspace-1/mine/1']);
  });

  it('says nothing while a session drafts it, or it is about to ask for one', async () => {
    for (const stack of [asked('drafted'), wanted('starts')]) {
      expect(await reading([stack]).waits.of(shownOf(stack))).toBeNull();
    }
  });

  it.each(['usage-limit', 'rejected-credential'] as const)(
    'says that a hold keeps the harness of its run before a session is asked for, and until when: %s (R11-P3-4, R11-P3-14)',
    async (cause) => {
      const stack = wanted('mine');
      const { waits } = reading([stack], {
        held: { 'run-mine': { cause, until: RESET } },
      });

      expect(await waits.of(shownOf(stack))).toEqual({
        ...BUSY,
        reason: cause,
        until: RESET.toISOString(),
      });
    },
  );

  it('asks for no hold while a session drafts it, and for nothing while nobody looked at it yet', async () => {
    const read = async (stack: ChangeStack) => {
      const found = reading([stack], {
        held: { 'run-mine': { cause: 'usage-limit', until: RESET } },
      });

      expect(await found.waits.of(shownOf(stack))).toBeNull();
      return found.read;
    };

    expect(await read(asked('mine'))).toEqual([
      'line of mine',
      'session workspace-1/mine/1',
    ]);
    expect(await read(heldStack('mine'))).toEqual(['line of mine']);
  });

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

  it('says when Spotlight stops waiting, and not when the hold ends, where that is later', async () => {
    const day = new Date(NOON.getTime() + MAX_WAIT_MS);
    const passed = (ms: number) => new Date(day.getTime() + ms);
    const hour = new Date(NOON.getTime() + 60 * 60 * 1000);
    const paused = (until: Date): SessionWaitDto => ({
      reason: 'usage-limit',
      until: until.toISOString(),
      quiet: null,
      image: null,
      harness: 'dev',
    });
    // It waits for its session since noon. The other one failed at noon, and its next day begins with its next try.
    const waits = asked('mine');
    const rests = wanted('mine').leaseJob(NOON).scheduleRetry(NOON);
    const session = (until: Date) =>
      reading(
        [waits],
        { queued: { 'workspace-1/mine/1': paused(until) } },
        hour,
      ).waits.of(shownOf(waits));
    const hold = (until: Date) =>
      reading([rests], {
        held: { 'run-mine': { cause: 'usage-limit', until } },
      }).waits.of(shownOf(rests));

    expect(await session(day)).toEqual({ ...paused(day), stopsAt: null });
    expect(await session(passed(1))).toEqual({
      ...paused(day),
      until: null,
      stopsAt: day.toISOString(),
    });
    expect(await hold(passed(JOB_BACKOFF_MS))).toMatchObject({
      until: passed(JOB_BACKOFF_MS).toISOString(),
      stopsAt: null,
    });
    expect(await hold(passed(JOB_BACKOFF_MS + 1))).toMatchObject({
      until: null,
      stopsAt: passed(JOB_BACKOFF_MS).toISOString(),
    });
  });

  it('says that it takes the draft of one that starts, which its next try lets go first', async () => {
    const stack = wanted('mine').leaseJob(NOON).scheduleRetry(NOON);
    const { waits, read } = reading([
      stack,
      wanted('fresh'),
      heldStack('held'),
    ]);

    expect(await waits.of(shownOf(stack))).toEqual({
      ...BUSY,
      reason: 'shared-draft',
    });
    expect(read).toEqual([
      'line of mine',
      'hold on run-mine',
      'changes of mine and fresh',
    ]);
  });

  it('reads the change of a ready stack only once another one of the same change could go first', async () => {
    const stack = wanted('mine').leaseJob(NOON).scheduleRetry(NOON);
    const other = heldStack('other', { line: 'something else' }).want();
    const ready = draftedStack(heldStack('ready'));
    const changesRead = async (...others: ChangeStack[]) => {
      const { waits, read } = reading([stack, ready, ...others]);

      expect(await waits.of(shownOf(stack))).toMatchObject({
        reason: 'next-try',
      });
      return read.filter((each) => each.startsWith('changes'));
    };

    expect(await changesRead(other)).toEqual(['changes of mine and other']);
    expect(await changesRead(other, wanted('fresh'))).toEqual([
      'changes of mine and other and fresh',
      'changes of ready',
    ]);
  });

  it('reads the stacks shown together once, and no change where none is to be compared', async () => {
    const mine = wanted('mine').leaseJob(NOON).scheduleRetry(NOON);
    const api = heldStack('api', { repository: 'api' }).want();
    const ready = draftedStack(heldStack('ready'));
    const { waits, read } = reading([mine, api, ready]);
    const shown = await waits.shownWith(
      [mine, api, ready].map((each) => partial<ChangeStackDto>(shownOf(each))),
    );

    expect(shown.map((each) => each.waitsFor?.reason ?? null)).toEqual([
      'next-try',
      null,
      null,
    ]);
    expect(read).toEqual([
      'line of mine and api',
      'hold on run-mine',
      'hold on run-api',
    ]);
  });

  it('reads nothing for a stack that is ready, and says nothing of one that settled meanwhile', async () => {
    const ready = draftedStack(heldStack('mine'));
    const { waits, read } = reading([ready]);

    expect(await waits.of(shownOf(ready))).toBeNull();
    expect(read).toEqual([]);

    expect(
      await waits.of({ ...shownOf(ready), state: 'generating' }),
    ).toBeNull();
    expect(read).toEqual(['line of mine']);
  });
});
