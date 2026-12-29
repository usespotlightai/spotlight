import type { ChangeStack } from '@change-review/domain/aggregates/change-stack.aggregate';
import {
  awaitsTwin,
  comparedToRest,
  draftRestOf,
  heldTwinsOf,
  readyToCompare,
  readyTwinOf,
  settledStacks,
  supersededIn,
  TWIN_DRAFT_MS,
} from '@change-review/domain/services/held-stacks';
import {
  draftedStack,
  heldStack,
} from '@change-review/testing/held-stacks.fake-spec';
import {
  JOB_BACKOFF_MS,
  JOB_LEASE_MS,
  MAX_WAIT_MS,
  WAIT_MS,
} from '@shared-kernel/domain/value-objects/pending-job.vo';
import { describe, expect, it } from 'vitest';

const NOON = new Date(Date.UTC(2026, 11, 3, 12));

const later = (ms: number): Date => new Date(NOON.getTime() + ms);

const idsOf = (stacks: readonly { readonly id: { value: string } }[]) =>
  stacks.map((each) => each.id.value);

describe('held stacks', () => {
  it('drafts the newest stack of each repository once the work settles, and leaves superseded ones held', () => {
    const stacks = [
      heldStack('first', { minute: 1 }),
      heldStack('second', { minute: 2, line: 'invitation table, v2' }),
      heldStack('api', { minute: 1, repository: 'api' }),
    ];

    expect(idsOf(settledStacks(stacks))).toEqual(['second', 'api']);
  });

  it('wants nothing where the newest stack is already drafted', () => {
    expect(
      settledStacks([
        heldStack('first', { minute: 1 }),
        draftedStack(heldStack('second', { minute: 2 })),
      ]),
    ).toEqual([]);
  });

  it('finds the held stacks of the same change as a drafted one, and the drafted stack a held one can copy', () => {
    const ready = draftedStack(heldStack('latest', { minute: 3 }));
    const same = heldStack('same', { minute: 1 });
    const other = heldStack('other', { minute: 2, line: 'something else' });
    const stacks = [same, other, ready];

    expect(idsOf(heldTwinsOf(ready, stacks))).toEqual(['same']);
    expect(heldTwinsOf(same, stacks)).toEqual([]);
    expect(readyTwinOf(same, stacks)?.id.value).toBe('latest');
    expect(readyTwinOf(other, stacks)).toBeNull();
  });

  it('releases no held stack for one a person generated again, which it can still copy once it is wanted', () => {
    const again = draftedStack(
      heldStack('again', { minute: 1 })
        .want()
        .stopUndrafted(NOON)
        .generateAgain(),
    );
    const newer = heldStack('newer', { minute: 2 });
    const older = heldStack('older', { minute: 0 });
    const stacks = [older, again, newer];

    expect(heldTwinsOf(again, stacks)).toEqual([]);
    expect(readyTwinOf(newer.want(), stacks)?.id.value).toBe('again');
    expect(readyTwinOf(older.want(), stacks)?.id.value).toBe('again');
    expect(idsOf(settledStacks(stacks))).toEqual(['newer']);
  });

  it('releases held stacks for one with layers of its own, also next to one a person generated again', () => {
    const again = draftedStack(
      heldStack('again', { minute: 1 })
        .want()
        .stopUndrafted(NOON)
        .generateAgain(),
    );
    const own = draftedStack(heldStack('own', { minute: 2 }));
    const held = heldStack('held');
    const stacks = [held, again, own];

    expect(heldTwinsOf(again, stacks)).toEqual([]);
    expect(heldTwinsOf(own, stacks)).toEqual([held]);
  });

  it('tells a stack a newer one of its repository superseded from the newest', () => {
    const older = heldStack('older', { minute: 1 });
    const newer = heldStack('newer', { minute: 2 });
    const api = heldStack('api', { minute: 3, repository: 'api' });
    const stacks = [older, newer, api];

    expect(supersededIn(older, stacks)).toBe(true);
    expect(supersededIn(newer, stacks)).toBe(false);
    expect(supersededIn(api, stacks)).toBe(false);
  });

  it('lets a session draft another stack of the same change for half an hour, and one of another change never', () => {
    const asks = heldStack('asks').want().leaseJob(NOON);
    const drafted = heldStack('twin').want().leaseJob(NOON).waitJob(NOON);
    const other = heldStack('other', { line: 'something else' })
      .want()
      .leaseJob(NOON);

    expect(awaitsTwin(asks, [asks, drafted], later(TWIN_DRAFT_MS - 1))).toBe(
      true,
    );
    expect(awaitsTwin(asks, [asks, drafted], later(TWIN_DRAFT_MS))).toBe(false);
    expect(awaitsTwin(asks, [asks, other, heldStack('held')], NOON)).toBe(
      false,
    );
  });

  it('lets a session draft another one for up to a day once its own draft failed', () => {
    const drafted = heldStack('twin').want().leaseJob(NOON).waitJob(NOON);
    const retriedAt = (now: Date) =>
      heldStack('retried')
        .want()
        .leaseJob(NOON)
        .scheduleRetry(NOON)
        .leaseJob(now);
    const waitsAt = (now: Date): boolean => {
      const retried = retriedAt(now);

      return awaitsTwin(retried, [retried, drafted], now);
    };

    expect(waitsAt(later(TWIN_DRAFT_MS))).toBe(true);
    expect(waitsAt(later(MAX_WAIT_MS - 1))).toBe(true);
    expect(waitsAt(later(MAX_WAIT_MS))).toBe(false);
  });

  describe('what a stack rests for', () => {
    // As the service tells it: only what has to be compared is read with its change.
    const restOf = (
      stack: ChangeStack,
      taskStacks: readonly ChangeStack[],
      now: Date,
    ) => {
      const line = taskStacks.map((each) => each.inLine);
      const read = (ids: readonly { readonly value: string }[]) =>
        taskStacks.filter((each) =>
          ids.some(({ value }) => value === each.id.value),
        );
      const first = read(comparedToRest(stack.inLine, line, now));

      return draftRestOf(
        stack.inLine,
        [...first, ...read(readyToCompare(stack.inLine, line, first))],
        now,
      );
    };
    const drafts = heldStack('twin').want().leaseJob(NOON).waitJob(NOON);
    const failedOnce = heldStack('failed')
      .want()
      .leaseJob(NOON)
      .scheduleRetry(NOON);

    it('is the draft of the stack it let go first, tried before or not', () => {
      const first = heldStack('first').want().leaseJob(NOON).stepBack(NOON);
      const again = failedOnce.leaseJob(later(40_000)).stepBack(later(40_000));

      for (const each of [first, again]) {
        expect(restOf(each, [each, drafts], later(41_000))).toEqual({
          reason: 'shared-draft',
        });
      }
    });

    it('is its next try after a draft that failed, until that is due', () => {
      const other = heldStack('other', { line: 'something else' })
        .want()
        .leaseJob(NOON)
        .waitJob(NOON);

      expect(restOf(failedOnce, [failedOnce, other], NOON)).toEqual({
        reason: 'next-try',
        until: later(JOB_BACKOFF_MS),
      });
      expect(
        restOf(failedOnce, [failedOnce], later(JOB_BACKOFF_MS)),
      ).toBeNull();
    });

    it('is the draft of a stack nobody took up yet, as its next try lets that one go first', () => {
      const fresh = heldStack('fresh').want();

      expect(restOf(failedOnce, [failedOnce, fresh], NOON)).toEqual({
        reason: 'shared-draft',
      });
    });

    it('is told as of its next try, when the day of the other one may be over', () => {
      const twice = failedOnce
        .leaseJob(later(JOB_BACKOFF_MS))
        .scheduleRetry(later(MAX_WAIT_MS - 1000));
      const now = later(MAX_WAIT_MS - 1000);

      expect(awaitsTwin(twice, [twice, drafts], now)).toBe(true);
      expect(
        comparedToRest(twice.inLine, [twice.inLine, drafts.inLine], now),
      ).toEqual([]);

      expect(draftRestOf(twice.inLine, [twice, drafts], now)).toMatchObject({
        reason: 'next-try',
      });
    });

    it('is its next try where the change is ready already, or it follows a stack of the same change', () => {
      const ready = draftedStack(heldStack('ready'));
      const older = draftedStack(heldStack('older', { minute: 1 }));
      const mended = older.requestRedraft().leaseJob(NOON).waitJob(NOON);
      const follows = heldStack('follows', { minute: 2, after: [older] })
        .want()
        .leaseJob(NOON)
        .scheduleRetry(NOON);

      expect(follows.previous?.value).toBe('older');
      expect(
        restOf(failedOnce, [failedOnce, drafts, ready], NOON),
      ).toMatchObject({ reason: 'next-try' });
      expect(restOf(follows, [follows, mended], NOON)).toMatchObject({
        reason: 'next-try',
      });
    });

    it('needs no change of another stack to be told, unless one of its repository can go first', () => {
      const fresh = heldStack('fresh', { line: 'something else' }).want();
      const compared = (stack: ChangeStack, ...others: ChangeStack[]) =>
        comparedToRest(
          stack.inLine,
          [stack, ...others].map((each) => each.inLine),
          NOON,
        ).map((each) => each.value);

      expect(
        compared(
          failedOnce,
          heldStack('held'),
          draftedStack(heldStack('ready')),
          heldStack('api', { repository: 'api' }).want(),
        ),
      ).toEqual([]);
      expect(
        compared(
          heldStack('first').want().leaseJob(NOON).stepBack(NOON),
          drafts,
        ),
      ).toEqual([]);
      expect(compared(drafts, fresh)).toEqual([]);
      expect(compared(failedOnce, fresh, heldStack('held'))).toEqual([
        'failed',
        'fresh',
      ]);
    });

    it('is nothing when it was taken up since it was read', () => {
      const taken = failedOnce.leaseJob(later(JOB_BACKOFF_MS));

      expect(draftRestOf(failedOnce.inLine, [taken, drafts], NOON)).toBeNull();
    });

    it('is its next try again once the stack it let go first gave nothing', () => {
      const again = failedOnce.leaseJob(later(40_000)).stepBack(later(40_000));
      const gone = drafts.stopUndrafted(later(41_000));

      expect(restOf(again, [again, gone], later(42_000))).toEqual({
        reason: 'next-try',
        until: later(40_000 + WAIT_MS),
      });
    });

    it('is nothing while it is held, starts, is drafted or is mended', () => {
      const wanted = heldStack('wanted').want();

      for (const each of [
        heldStack('held'),
        wanted,
        wanted.leaseJob(NOON),
        wanted.leaseJob(NOON).waitJob(NOON),
        draftedStack(heldStack('mended'))
          .requestRedraft()
          .leaseJob(NOON)
          .scheduleRetry(NOON),
      ]) {
        expect(restOf(each, [each, drafts], later(1000))).toBeNull();
      }
    });
  });

  it('waits while another one pauses between two sessions that mend it, once its own draft failed', () => {
    const pauses = draftedStack(heldStack('mended'))
      .requestRedraft()
      .leaseJob(NOON)
      .scheduleRetry(NOON);
    const first = heldStack('first').want().leaseJob(NOON);
    const second = first.scheduleRetry(NOON).leaseJob(later(TWIN_DRAFT_MS));

    expect(pauses.inLine.draftedSince).toBeNull();
    expect(awaitsTwin(first, [first, pauses], NOON)).toBe(false);
    expect(awaitsTwin(second, [second, pauses], NOON)).toBe(true);
    expect(awaitsTwin(second, [second, pauses.stopRedrafting()], NOON)).toBe(
      false,
    );
  });

  it('does not wait for a session whose server was lost before it said when it asked', () => {
    const lost = heldStack('lost')
      .want()
      .leaseJob(NOON)
      .leaseJob(later(JOB_LEASE_MS));
    const retried = heldStack('retried')
      .want()
      .leaseJob(NOON)
      .scheduleRetry(NOON)
      .leaseJob(later(JOB_LEASE_MS));

    expect(awaitsTwin(retried, [retried, lost], later(JOB_LEASE_MS))).toBe(
      false,
    );
    expect(
      awaitsTwin(
        retried,
        [retried, lost.waitJob(later(JOB_LEASE_MS))],
        later(JOB_LEASE_MS),
      ),
    ).toBe(true);
  });

  it('waits for no draft when it can take layers at once', () => {
    const drafted = heldStack('twin').want().leaseJob(NOON).waitJob(NOON);
    const ready = draftedStack(heldStack('ready', { minute: 1 }));
    const mended = ready.requestRedraft().leaseJob(NOON);
    const asks = heldStack('asks').want().leaseJob(NOON);
    const follows = heldStack('follows', { minute: 2, after: [ready] })
      .want()
      .leaseJob(NOON);

    expect(awaitsTwin(asks, [asks, drafted, ready], NOON)).toBe(false);
    expect(awaitsTwin(asks, [asks, mended], NOON)).toBe(true);
    expect(awaitsTwin(follows, [follows, mended], NOON)).toBe(false);
    expect(awaitsTwin(follows, [follows, mended, drafted], NOON)).toBe(false);
  });

  it('does not wait for one that no server took up yet and that would be on the same try', () => {
    const taken = heldStack('taken').want().leaseJob(NOON);
    const retried = taken.scheduleRetry(NOON).leaseJob(later(TWIN_DRAFT_MS));
    const fresh = heldStack('fresh').want();
    const failedOnce = heldStack('failed-once')
      .want()
      .leaseJob(NOON)
      .scheduleRetry(NOON);
    const now = later(TWIN_DRAFT_MS);

    expect(awaitsTwin(taken, [taken, fresh], NOON)).toBe(false);
    expect(awaitsTwin(retried, [retried, failedOnce], now)).toBe(false);
    expect(awaitsTwin(retried, [retried, fresh], now)).toBe(true);
  });

  it('lets the one after fewer tries go first, and never both step back', () => {
    const retried = heldStack('retried')
      .want()
      .leaseJob(NOON)
      .scheduleRetry(NOON)
      .leaseJob(later(TWIN_DRAFT_MS));
    const fresh = heldStack('fresh').want();
    const taken = fresh.leaseJob(later(TWIN_DRAFT_MS));
    const now = later(TWIN_DRAFT_MS);

    expect(awaitsTwin(retried, [retried, fresh], now)).toBe(true);
    expect(awaitsTwin(retried, [retried, taken], now)).toBe(true);
    expect(awaitsTwin(taken, [retried, taken], now)).toBe(false);
    expect(awaitsTwin(taken, [retried.stepBack(now), taken], now)).toBe(false);
    expect(awaitsTwin(retried, [retried, heldStack('held')], now)).toBe(false);
  });

  it('counts a newer stack that failed, as people look at that one', () => {
    const older = heldStack('older', { minute: 1 });
    const failed = heldStack('failed', { minute: 2 })
      .want()
      .stopUndrafted(NOON);

    expect(settledStacks([older, failed])).toEqual([]);
    expect(supersededIn(older, [older, failed])).toBe(true);
  });

  it('lets one a person generates again wait for a draft under way, and keep its one session', () => {
    const again = heldStack('again').want().stopUndrafted(NOON).generateAgain();
    const asks = again.leaseJob(NOON);
    const drafted = heldStack('twin').want().leaseJob(NOON).waitJob(NOON);

    expect(awaitsTwin(asks, [asks, drafted], NOON)).toBe(true);
    const back = asks.stepBack(NOON);
    expect(back.inLine.awaitsDraft).toBe(true);
    expect(back.session).toBe(again.session);
    expect(back.job.attempts).toBe(0);
    expect(awaitsTwin(asks, [asks, drafted], later(TWIN_DRAFT_MS))).toBe(false);
  });

  it('lets a retried one wait for one a person generates again, and of two of those only one', () => {
    const failed = (id: string) => heldStack(id).want().stopUndrafted(NOON);
    const now = later(TWIN_DRAFT_MS);
    const again = failed('again').generateAgain();
    const other = failed('other').generateAgain();
    const retried = heldStack('retried')
      .want()
      .leaseJob(NOON)
      .scheduleRetry(NOON)
      .leaseJob(now);

    expect(awaitsTwin(retried, [retried, again], now)).toBe(true);
    expect(awaitsTwin(retried, [retried, failed('failed')], now)).toBe(false);
    const both = [again.leaseJob(now), other.leaseJob(now)] as const;
    expect(awaitsTwin(both[0], both, now)).toBe(true);
    expect(awaitsTwin(both[1], [both[0].stepBack(now), both[1]], now)).toBe(
      false,
    );
  });
});
