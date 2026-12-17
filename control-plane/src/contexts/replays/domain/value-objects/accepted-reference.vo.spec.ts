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

  it('tells whether it compares with the work of a run itself', () => {
    expect(pinned([]).isOwnWorkOf(RunId.of('run_1'))).toBe(true);
    expect(pinned([], 'run_2').isOwnWorkOf(RunId.of('run_1'))).toBe(false);
  });

  it('takes the question a fresh resolution found, but only for the same pin', () => {
    const handover = AcceptedReference.of({
      run: RunId.of('run_1'),
      stacks: [],
      question: 'handover',
    });

    expect(pinned([]).question).toBeNull();
    expect(pinned([]).askedAs(handover).question).toBe('handover');
    expect(pinned([], 'run_2').askedAs(handover).question).toBeNull();
    expect(handover.askedAs(pinned([])).question).toBe('handover');
    expect(pinned([]).equals(handover)).toBe(true);
  });
});
