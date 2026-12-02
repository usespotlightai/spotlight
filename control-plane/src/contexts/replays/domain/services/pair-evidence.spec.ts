import type {
  AcceptedChange,
  JudgedHandover,
  JudgedStep,
} from '@replays/domain/services/judge-evidence';
import {
  PairEvidence,
  pairShapeOf,
} from '@replays/domain/services/pair-evidence';
import { firstOf } from '@shared-kernel/domain/item-at';
import { describe, expect, it } from 'vitest';

const hunk = (id: string, line: string) => ({
  id,
  path: 'api/q.ts',
  header: '@@ -1 +1 @@',
  lines: [line],
});

const step = (index: number, text: string): JudgedStep => ({
  index,
  kind: 'message',
  tool: null,
  text,
  input: null,
  output: null,
});

const ACCEPTED_CHANGE: AcceptedChange = {
  source: 'accepted-run',
  hunks: [hunk('api/q.ts#1', '+drainInOrder()')],
};

const HANDOVER: JudgedHandover = {
  note: 'The request comes down to draining in order. Clear to plan: yes.',
  to: { kind: 'station', name: 'Spec' },
};

const ACCEPTED_NOTE: AcceptedChange = {
  source: 'accepted-handover',
  handover: HANDOVER,
};

const changed = (line: string) => ({
  hunks: [hunk('api/q.ts#1', line)],
  steps: [step(0, 'Edited the queue.')],
});

const noted = (text: string) => ({ hunks: [], steps: [step(4, text)] });

const evidence = (order: 'run-first' | 'other-first') =>
  PairEvidence.of({
    kind: 'changes',
    run: changed('+drainFast()'),
    other: changed('+drain()'),
    order,
    title: 'Drain the queue',
    description: null,
    reference: ACCEPTED_CHANGE,
  });

const notes = (order: 'run-first' | 'other-first') =>
  PairEvidence.of({
    kind: 'notes',
    run: noted('Clear to plan: yes. Hand to Spec.'),
    other: noted('Clear to plan: no. Ask a person.'),
    order,
    title: 'Drain the queue',
    description: null,
    reference: ACCEPTED_NOTE,
  });

describe('pairShapeOf', () => {
  it('compares changes where both replays and the accepted run changed files', () => {
    expect(
      pairShapeOf(changed('+a()'), changed('+b()'), ACCEPTED_CHANGE),
    ).toEqual({ comparable: true, kind: 'changes' });
  });

  it('compares notes where neither replay changed a file and the accepted run handed over a note', () => {
    expect(pairShapeOf(noted('a'), noted('b'), ACCEPTED_NOTE)).toEqual({
      comparable: true,
      kind: 'notes',
    });
  });

  it('says a replay that changed files and one that changed none are unlike, whatever was accepted', () => {
    for (const accepted of [ACCEPTED_CHANGE, ACCEPTED_NOTE]) {
      expect(pairShapeOf(changed('+a()'), noted('b'), accepted)).toEqual({
        comparable: false,
        failure: 'unlike-pair',
      });
      expect(pairShapeOf(noted('a'), changed('+b()'), accepted)).toEqual({
        comparable: false,
        failure: 'unlike-pair',
      });
    }
  });

  it('has no reference for two changes where the accepted run changed no file, and nothing to compare for two notes against a change', () => {
    expect(
      pairShapeOf(changed('+a()'), changed('+b()'), ACCEPTED_NOTE),
    ).toEqual({ comparable: false, failure: 'no-reference' });
    expect(pairShapeOf(noted('a'), noted('b'), ACCEPTED_CHANGE)).toEqual({
      comparable: false,
      failure: 'no-evidence',
    });
  });
});

describe('PairEvidence', () => {
  it('labels the two changes A and B in the order drawn, beside the accepted change', () => {
    const first = evidence('run-first');
    const second = evidence('other-first');

    expect(first.a.hunks[0]?.id).toBe('A:api/q.ts#1');
    expect(first.a.hunks[0]?.lines).toEqual(['+drainFast()']);
    expect(first.a.steps).toEqual([]);
    expect(second.a.hunks[0]?.lines).toEqual(['+drain()']);
    expect(
      first.reference?.source === 'accepted-handover'
        ? null
        : first.reference?.hunks[0]?.id,
    ).toBe('reference:api/q.ts#1');
  });

  it('grounds a reason on the hunks of either change, naming each by its own run', () => {
    const reason = firstOf(
      evidence('other-first').groundedReasons([
        { text: 'B drains fast.', hunks: ['B:api/q.ts#1', 'A:api/q.ts#1'] },
      ]),
    );

    expect(reason?.runHunks).toEqual(['api/q.ts#1']);
    expect(reason?.otherHunks).toEqual(['api/q.ts#1']);
    expect(reason?.runSteps).toEqual([]);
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
        kind: 'changes',
        run: { hunks: [], steps: [] },
        other: changed('+drain()'),
        order: 'run-first',
        title: 'Drain',
        description: null,
        reference: ACCEPTED_CHANGE,
      }).isEmpty,
    ).toBe(true);
    expect(
      PairEvidence.of({
        kind: 'changes',
        run: changed('+drainFast()'),
        other: changed('+drain()'),
        order: 'run-first',
        title: 'Drain',
        description: null,
        reference: { source: 'accepted-run', hunks: [] },
      }).isEmpty,
    ).toBe(true);
  });

  it('shows two notes as the steps of each run, A and B in the order drawn, beside the note people accepted', () => {
    const first = notes('run-first');
    const second = notes('other-first');

    expect(first.kind).toBe('notes');
    expect(first.a.hunks).toEqual([]);
    expect(first.a.steps.map((each) => each.text)).toEqual([
      'Clear to plan: yes. Hand to Spec.',
    ]);
    expect(second.a.steps.map((each) => each.text)).toEqual([
      'Clear to plan: no. Ask a person.',
    ]);
    expect(first.reference).toEqual({
      source: 'accepted-handover',
      handover: HANDOVER,
    });
    expect(first.isEmpty).toBe(false);
  });

  it('grounds a reason on the steps of either run, naming each by its own run, and drops one citing a step not shown', () => {
    const shown = notes('other-first');
    const reason = firstOf(
      shown.groundedReasons([
        { text: 'B hands it to Spec.', hunks: [], steps: ['B:4', 'A:4'] },
      ]),
    );

    expect(reason?.runSteps).toEqual([4]);
    expect(reason?.otherSteps).toEqual([4]);
    expect(reason?.runHunks).toEqual([]);
    expect(
      shown.groundedReasons([
        { text: 'Earlier.', hunks: [], steps: ['A:2'] },
        { text: 'Elsewhere.', hunks: [], steps: ['C:4'] },
        { text: 'Unlabelled.', hunks: [], steps: ['4'] },
      ]),
    ).toEqual([]);
  });

  it('has nothing to compare where the kind does not fit what people accepted', () => {
    const evidence = PairEvidence.of({
      kind: 'changes',
      run: changed('+drainFast()'),
      other: changed('+drain()'),
      order: 'run-first',
      title: 'Drain',
      description: null,
      reference: ACCEPTED_NOTE,
    });

    expect(evidence.reference).toBeNull();
    expect(evidence.isEmpty).toBe(true);
  });
});
