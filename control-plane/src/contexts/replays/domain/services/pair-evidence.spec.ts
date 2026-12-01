import { PairEvidence } from '@replays/domain/services/pair-evidence';
import { firstOf } from '@shared-kernel/domain/item-at';
import { describe, expect, it } from 'vitest';

const hunk = (id: string, line: string) => ({
  id,
  path: 'api/q.ts',
  header: '@@ -1 +1 @@',
  lines: [line],
});

const evidence = (order: 'run-first' | 'other-first') =>
  PairEvidence.of({
    run: [hunk('api/q.ts#1', '+drainFast()')],
    other: [hunk('api/q.ts#1', '+drain()')],
    order,
    title: 'Drain the queue',
    description: null,
    reference: {
      source: 'accepted-run',
      hunks: [hunk('api/q.ts#1', '+drainInOrder()')],
    },
  });

describe('PairEvidence', () => {
  it('labels the two changes A and B in the order drawn, beside the accepted change', () => {
    const first = evidence('run-first');
    const second = evidence('other-first');

    expect(first.a.hunks[0]?.id).toBe('A:api/q.ts#1');
    expect(first.a.hunks[0]?.lines).toEqual(['+drainFast()']);
    expect(second.a.hunks[0]?.lines).toEqual(['+drain()']);
    expect(first.reference?.hunks[0]?.id).toBe('reference:api/q.ts#1');
  });

  it('grounds a reason on the hunks of either change, naming each by its own run', () => {
    const reason = firstOf(
      evidence('other-first').groundedReasons([
        { text: 'B drains fast.', hunks: ['B:api/q.ts#1', 'A:api/q.ts#1'] },
      ]),
    );

    expect(reason?.runHunks).toEqual(['api/q.ts#1']);
    expect(reason?.otherHunks).toEqual(['api/q.ts#1']);
  });

  it('drops a reason resting on the accepted change or on nothing shown', () => {
    expect(
      evidence('run-first').groundedReasons([
        { text: 'Like the reference.', hunks: ['reference:api/q.ts#1'] },
        { text: 'Somewhere.', hunks: ['A:api/q.ts#9'] },
        { text: 'Nowhere.', hunks: [] },
      ]),
    ).toEqual([]);
  });

  it('has nothing to compare without both changes and the accepted one', () => {
    expect(
      PairEvidence.of({
        run: [],
        other: [hunk('api/q.ts#1', '+drain()')],
        order: 'run-first',
        title: 'Drain',
        description: null,
        reference: {
          source: 'accepted-run',
          hunks: [hunk('api/q.ts#1', '+drainInOrder()')],
        },
      }).isEmpty,
    ).toBe(true);
    expect(
      PairEvidence.of({
        run: [hunk('api/q.ts#1', '+drainFast()')],
        other: [hunk('api/q.ts#1', '+drain()')],
        order: 'run-first',
        title: 'Drain',
        description: null,
        reference: { source: 'accepted-run', hunks: [] },
      }).isEmpty,
    ).toBe(true);
  });

  it('has nothing to compare where the accepted run changed no file and gave only its note', () => {
    const evidence = PairEvidence.of({
      run: [hunk('api/q.ts#1', '+drainFast()')],
      other: [hunk('api/q.ts#1', '+drain()')],
      order: 'run-first',
      title: 'Drain',
      description: null,
      reference: {
        source: 'accepted-handover',
        handover: {
          note: 'Clear to plan: yes.',
          to: { kind: 'station', name: 'Spec' },
        },
      },
    });

    expect(evidence.reference).toBeNull();
    expect(evidence.isEmpty).toBe(true);
  });
});
