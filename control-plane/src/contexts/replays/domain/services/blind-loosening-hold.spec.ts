import { BlindLooseningHold } from '@replays/domain/services/blind-loosening-hold';
import type { ClaimRef } from '@replays/domain/services/claim-change-selection';
import { figuresOf } from '@replays/domain/services/replay-calibration';
import { describe, expect, it } from 'vitest';

const ACCEPTED_ONLY = figuresOf({
  runs: 33,
  succeeded: 21,
  uncorrectedTasks: 17,
  pairedTasks: 16,
  discordantTasks: 2,
});

const LOOSER = figuresOf({
  runs: 33,
  succeeded: 27,
  uncorrectedTasks: 17,
  pairedTasks: 16,
  discordantTasks: 2,
});

const WITH_SENT_BACK = figuresOf({
  runs: 33,
  succeeded: 21,
  uncorrectedTasks: 17,
  pairedTasks: 16,
  discordantTasks: 2,
  sentBackRuns: 11,
  sentBackSucceeded: 1,
  sentBackTasks: 11,
});

const REMOVE: ClaimRef = { claim: 'Lists each finding.', change: 'remove' };

const blind = { before: ACCEPTED_ONLY, after: LOOSER };

describe('a judge change that loosens, read on no work people sent back (R11-P3-20)', () => {
  it('is held when it only removes claims and the reading read no sent-back work', () => {
    expect(BlindLooseningHold.holds([REMOVE], blind)).toBe(true);
    expect(
      BlindLooseningHold.holds(
        [REMOVE, { claim: 'Says if it merges.', change: 'remove' }],
        blind,
      ),
    ).toBe(true);
  });

  it('is not held once the reading read work people sent back', () => {
    expect(
      BlindLooseningHold.holds([REMOVE], {
        before: WITH_SENT_BACK,
        after: WITH_SENT_BACK,
      }),
    ).toBe(false);
  });

  it('holds a change that removes a claim beside one it adds or rewords', () => {
    for (const change of ['add', 'harden', 'tighten'] as const) {
      const tightening: ClaimRef = { claim: 'Adds a test.', change };

      expect(BlindLooseningHold.holds([REMOVE, tightening], blind)).toBe(true);
    }
  });

  it('holds a reword that passes more accepted work than before', () => {
    const REWORD: ClaimRef = { claim: 'Adds a test.', change: 'tighten' };

    expect(BlindLooseningHold.holds([REWORD], blind)).toBe(true);
  });

  it('leaves a change that only tightens to open as before', () => {
    for (const change of ['add', 'harden', 'tighten'] as const) {
      const tightening: ClaimRef = { claim: 'Adds a test.', change };

      expect(
        BlindLooseningHold.holds([tightening], {
          before: ACCEPTED_ONLY,
          after: ACCEPTED_ONLY,
        }),
      ).toBe(false);
    }
    expect(BlindLooseningHold.holds([], blind)).toBe(false);
  });

  it('never holds a change read on work people sent back, even one that passes more accepted work', () => {
    const ADD: ClaimRef = { claim: 'Keeps a changelog.', change: 'add' };
    const passingMore = figuresOf({
      runs: 33,
      succeeded: 27,
      uncorrectedTasks: 17,
      pairedTasks: 16,
      discordantTasks: 2,
      sentBackRuns: 11,
      sentBackSucceeded: 0,
      sentBackTasks: 11,
    });

    expect(
      BlindLooseningHold.holds([ADD], {
        before: WITH_SENT_BACK,
        after: passingMore,
      }),
    ).toBe(false);
  });

  it('is released by a later reading of work people sent back, and only by one', () => {
    expect(BlindLooseningHold.releasedBy(WITH_SENT_BACK)).toBe(true);
    expect(BlindLooseningHold.releasedBy(ACCEPTED_ONLY)).toBe(false);
  });
});
