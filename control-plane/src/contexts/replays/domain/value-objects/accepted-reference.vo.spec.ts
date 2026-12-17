import { AcceptedReference } from '@replays/domain/value-objects/accepted-reference.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { describe, expect, it } from 'vitest';

const pinned = (stacks: readonly string[], run = 'run_1') =>
  AcceptedReference.of({ run: RunId.of(run), stacks });

describe('AcceptedReference', () => {
  const other = RunId.of('run_0');

  it('is outdated when pinned with no stacks and a fresh one has some', () => {
    expect(pinned([]).isOutdatedBy(pinned(['cs_1']), other)).toBe(true);
    expect(pinned([]).isOutdatedBy(pinned(['cs_1'], 'run_2'), other)).toBe(
      true,
    );
    expect(pinned(['cs_1']).isOutdatedBy(pinned(['cs_2']), other)).toBe(false);
    expect(pinned([]).isOutdatedBy(pinned([]), other)).toBe(false);
    expect(pinned(['cs_1']).isOutdatedBy(pinned([]), other)).toBe(false);
  });

  it('is outdated when pinned to the entry itself and its station kept a later run since (R11-P1-88)', () => {
    const own = RunId.of('run_1');

    expect(pinned(['cs_1']).isOutdatedBy(pinned(['cs_2'], 'run_2'), own)).toBe(
      true,
    );
    expect(pinned(['cs_1']).isOutdatedBy(pinned(['cs_1']), own)).toBe(false);
    expect(
      pinned(['cs_1'], 'run_2').isOutdatedBy(pinned(['cs_3'], 'run_3'), own),
    ).toBe(false);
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
