import { RequeueCount } from '@runs/domain/value-objects/requeue-count.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-11-30T03:00:00.000Z');

describe('RequeueCount', () => {
  it('keeps the count when it holds the run off the queue, and changes only when the run can be claimed', () => {
    const requeued = RequeueCount.none().requeuedAt(NOW).requeuedAt(NOW);
    const reset = new Date('2026-11-30T15:00:00.000Z');

    const held = requeued.heldUntil(reset);

    expect(held.count).toBe(2);
    expect(held.claimableFrom).toEqual(reset);
    expect(held.claimableAt(new Date(reset.getTime() - 1))).toBe(false);
    expect(held.claimableAt(reset)).toBe(true);
  });

  it('reaches exhaustion through holds, as without them', () => {
    let plain = RequeueCount.none();
    let held = RequeueCount.none();

    for (let each = 0; each < 20 && !plain.exhausted; each++) {
      plain = plain.requeuedAt(NOW);
      held = held.requeuedAt(NOW).heldUntil(NOW);
    }

    expect(plain.exhausted).toBe(true);
    expect(held.exhausted).toBe(true);
    expect(held.count).toBe(plain.count);
  });
});
