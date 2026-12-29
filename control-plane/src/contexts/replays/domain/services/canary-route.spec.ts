import {
  type CanaryOutlook,
  canaryRouteOf,
  type ProposedChange,
  testingWhatItHolds,
} from '@replays/domain/services/canary-route';
import {
  catastropheBoundOf,
  controlSizingOf,
} from '@replays/domain/services/catastrophe-bound';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { PatternAim } from '@replays/domain/value-objects/pattern-aim.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { describe, expect, it } from 'vitest';

const aim = (skills: readonly string[], tools: readonly string[] = []) =>
  PatternAim.of({
    code: '{"mode":"unused-skill"}',
    shows: 'Build never loads the skill small-pull-requests',
    gate: 'no',
    tasks: [TaskId.of('a')],
    runs: [],
    proof: 'canary',
    unused: [
      ...skills.map((name) => ({ part: 'skill' as const, name })),
      ...tools.map((name) => ({ part: 'tool' as const, name })),
    ],
  });

const controlOf = (loss: number) => ({
  candidateId: CandidateId.of('drop'),
  pattern: null,
  control: catastropheBoundOf(
    Array.from({ length: 29 }, (_, at) => ({
      candidate: at < Math.round(29 * loss) ? 0 : 1,
      baseline: 1,
    })),
    controlSizingOf(0.05, 0.25, { candidate: 2, seed: 2 }),
  ),
});

const REMOVAL: ProposedChange = {
  aim: aim(['small-pull-requests']),
  changes: [
    {
      part: 'skill',
      name: 'small-pull-requests',
      kind: 'removed',
      was: null,
      now: null,
    },
  ],
  proof: controlOf(0),
  needsAPerson: false,
};

const UNDECIDABLE: CanaryOutlook = {
  kind: 'undecidable',
  days: 60,
  onPass: 'suggest',
};

describe('canaryRouteOf (DOP-16)', () => {
  it('runs a canary whenever one can decide in the window, removal or not', () => {
    expect(
      canaryRouteOf({ kind: 'decidable', days: 9, onPass: 'merge' }, REMOVAL),
    ).toEqual({ kind: 'canary', days: 9 });
  });

  it('never lets untrusted replays stand in for a canary, so only a live canary or a person decides (R11-P2-61)', () => {
    const untrusted = {
      ...REMOVAL,
      aim: REMOVAL.aim?.withoutReplayTrust() ?? null,
    };

    expect(
      canaryRouteOf({ kind: 'decidable', days: 9, onPass: 'merge' }, untrusted),
    ).toEqual({ kind: 'canary', days: 9 });
    expect(canaryRouteOf(UNDECIDABLE, untrusted)).toEqual({
      kind: 'person',
      because: 'undecidable',
      days: 60,
    });
  });

  it('lets gate (b) and the hiding checks stand in for an undecidable canary of an unused skill’s removal, keeping the line’s onPass', () => {
    expect(REMOVAL.proof?.control.verdict).toBe('held');
    expect(canaryRouteOf(UNDECIDABLE, REMOVAL)).toEqual({
      kind: 'unused-removal',
      days: 60,
      onPass: 'suggest',
    });
    expect(
      canaryRouteOf({ ...UNDECIDABLE, days: null, onPass: 'merge' }, REMOVAL),
    ).toEqual({ kind: 'unused-removal', days: null, onPass: 'merge' });
  });

  it('routes the removal of a tool the pattern proved unused as it does a skill’s (R11-P3-25)', () => {
    expect(
      canaryRouteOf(UNDECIDABLE, {
        ...REMOVAL,
        aim: aim([], ['checks']),
        changes: [{ ...REMOVAL.changes[0], part: 'tool', name: 'checks' }],
      }),
    ).toEqual({ kind: 'unused-removal', days: 60, onPass: 'suggest' });
  });

  it('leaves any other undecidable change to a person, as one removing a skill the pattern did not prove unused', () => {
    const toAPerson = { kind: 'person', because: 'undecidable', days: 60 };

    expect(canaryRouteOf(UNDECIDABLE, { ...REMOVAL, aim: aim([]) })).toEqual(
      toAPerson,
    );
    // It removes a skill other than the one the pattern proved unused.
    expect(
      canaryRouteOf(UNDECIDABLE, { ...REMOVAL, aim: aim(['release-notes']) }),
    ).toEqual(toAPerson);
    expect(
      canaryRouteOf(UNDECIDABLE, {
        ...REMOVAL,
        changes: [
          ...REMOVAL.changes,
          { part: 'prompt', name: null, kind: 'changed', was: 'a', now: 'b' },
        ],
      }),
    ).toEqual(toAPerson);
    expect(
      canaryRouteOf(UNDECIDABLE, {
        ...REMOVAL,
        changes: [{ ...REMOVAL.changes[0], part: 'tool' }],
      }),
    ).toEqual(toAPerson);
    expect(
      canaryRouteOf(UNDECIDABLE, { ...REMOVAL, needsAPerson: true }),
    ).toEqual(toAPerson);
    expect(canaryRouteOf(UNDECIDABLE, { ...REMOVAL, proof: null })).toEqual(
      toAPerson,
    );
  });

  it('leaves the change to a person when gate (b) did not hold', () => {
    const lossy = controlOf(0.5);

    expect(lossy.control.verdict).not.toBe('held');
    expect(canaryRouteOf(UNDECIDABLE, { ...REMOVAL, proof: lossy })).toEqual({
      kind: 'person',
      because: 'undecidable',
      days: 60,
    });
  });

  it('sends a change its held-out control could not tell on to a canary that can decide, else to a person, never as a removal (R10-31)', () => {
    const untold = {
      ...REMOVAL,
      proof: {
        ...controlOf(0),
        control: catastropheBoundOf(
          [{ candidate: 1, baseline: 1 }],
          controlSizingOf(0.05, 0.25, { candidate: 2, seed: 2 }),
        ),
      },
    };

    expect(untold.proof.control.verdict).toBe('underpowered');
    expect(
      canaryRouteOf({ kind: 'decidable', days: 9, onPass: 'merge' }, untold),
    ).toEqual({ kind: 'canary', days: 9 });
    expect(canaryRouteOf(UNDECIDABLE, untold)).toEqual({
      kind: 'person',
      because: 'undecidable',
      days: 60,
    });
    expect(canaryRouteOf({ kind: 'off' }, untold)).toEqual({
      kind: 'person',
      because: 'canary-off',
      days: null,
    });
  });

  it('says no canary runs when the line runs none', () => {
    expect(canaryRouteOf({ kind: 'off' }, REMOVAL)).toEqual({
      kind: 'person',
      because: 'canary-off',
      days: null,
    });
  });
});

describe('testingWhatItHolds', () => {
  const CANARY = { kind: 'canary', days: 9 } as const;

  it('leaves a change to a person whose pull request holds another commit, as the canary would not test what merges', () => {
    expect(testingWhatItHolds(CANARY, true)).toEqual(CANARY);
    expect(testingWhatItHolds(CANARY, false)).toEqual({
      kind: 'person',
      because: 'other-commit',
      days: 9,
    });
  });

  it('leaves a change that runs no canary as it is', () => {
    const person = canaryRouteOf(UNDECIDABLE, { ...REMOVAL, aim: null });

    expect(testingWhatItHolds(person, false)).toEqual(person);
  });
});
