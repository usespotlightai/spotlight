import { AcceptedReference } from '@replays/domain/value-objects/accepted-reference.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { describe, expect, it } from 'vitest';

const pinned = (stacks: readonly string[], run = 'run_1') =>
  AcceptedReference.of({ run: RunId.of(run), stacks });

describe('AcceptedReference', () => {
  it('is outdated only when pinned with no stacks and a fresh one has some', () => {
    expect(pinned([]).isOutdatedBy(pinned(['cs_1']))).toBe(true);
    expect(pinned([]).isOutdatedBy(pinned(['cs_1'], 'run_2'))).toBe(true);
    expect(pinned(['cs_1']).isOutdatedBy(pinned(['cs_2']))).toBe(false);
    expect(pinned([]).isOutdatedBy(pinned([]))).toBe(false);
    expect(pinned(['cs_1']).isOutdatedBy(pinned([]))).toBe(false);
  });
});
