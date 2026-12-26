import { ChangeStackId } from '@change-review/domain/value-objects/change-stack-id.vo';
import { PushDiffId } from '@change-review/domain/value-objects/push-diff-id.vo';
import { ReviewWorkRunners } from '@change-review/infrastructure/acl/review-work-runners.adapter';
import type { RunnersPort } from '@runners/application/ports/runners.port';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-09-24T12:00:00.000Z');
const RUNNER = RunnerId.of('pooled_1');
const clock = partial<ClockPort>({ now: () => NOW });

describe('ReviewWorkRunners', () => {
  it('tells the pools the check it handed a runner has ended', async () => {
    const workEnded = vi.fn(async () => {});

    await new ReviewWorkRunners(
      partial<RunnersPort>({ workEnded }),
      clock,
    ).checkReleased(ChangeStackId.of('stack_1'), RUNNER);

    expect(workEnded).toHaveBeenCalledWith(
      { kind: 'check', id: 'stack_1' },
      NOW,
      RUNNER,
    );
  });

  it('names the runner that is done with a push diff', async () => {
    const workEnded = vi.fn(async () => {});

    await new ReviewWorkRunners(
      partial<RunnersPort>({ workEnded }),
      clock,
    ).diffReleased(PushDiffId.of('diff_1'), RUNNER);

    expect(workEnded).toHaveBeenCalledWith(
      { kind: 'diff', id: 'diff_1' },
      NOW,
      RUNNER,
    );
  });

  it('ends the runner of a check at the time the check ended, where it is known', async () => {
    const workEnded = vi.fn(async () => {});
    const at = new Date(NOW.getTime() - 60_000);

    await new ReviewWorkRunners(
      partial<RunnersPort>({ workEnded }),
      clock,
    ).checkReleased(ChangeStackId.of('stack_1'), RUNNER, at);

    expect(workEnded).toHaveBeenCalledWith(
      { kind: 'check', id: 'stack_1' },
      at,
      RUNNER,
    );
  });

  it('tells the pools to release a runner whose reservation was dropped', async () => {
    const reservationDropped = vi.fn(async () => {});

    await new ReviewWorkRunners(
      partial<RunnersPort>({ reservationDropped }),
      clock,
    ).reservationDropped(RunnerId.of('pooled_1'));

    expect(reservationDropped).toHaveBeenCalledWith(
      RunnerId.of('pooled_1'),
      NOW,
    );
  });
});
