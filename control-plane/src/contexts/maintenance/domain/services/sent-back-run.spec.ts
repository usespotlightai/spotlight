import {
  passedBackWordsOf,
  passesOn,
  sentBackRunOf,
} from '@maintenance/domain/services/sent-back-run';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { describe, expect, it } from 'vitest';

const SPEC = StationId.of('spec');
const IMPLEMENTATION = StationId.of('implementation');
const CODE_REVIEW = StationId.of('code-review');
const LINE = [SPEC, IMPLEMENTATION, CODE_REVIEW];
const AT = new Date('2026-12-04T13:45:32.000Z');

const runAt = (id: string, stationId: StationId, minutesBefore: number) => ({
  runId: RunId.of(id),
  stationId,
  orderedAt: new Date(AT.getTime() - minutesBefore * 60_000),
});

const RUNS = [
  runAt('spec', SPEC, 12),
  runAt('build', IMPLEMENTATION, 10),
  runAt('review', CODE_REVIEW, 8),
  runAt('build-again', IMPLEMENTATION, 6),
  runAt('review-again', CODE_REVIEW, 4),
  runAt('build-after', IMPLEMENTATION, -1),
];

describe('the run a person’s send-back corrects', () => {
  it('is the last run of the station it went back to before it', () => {
    expect(
      sentBackRunOf(RUNS, { to: IMPLEMENTATION, at: AT })?.runId.value,
    ).toBe('build-again');
    expect(sentBackRunOf(RUNS, { to: SPEC, at: AT })?.runId.value).toBe('spec');
    expect(sentBackRunOf(RUNS, { to: CODE_REVIEW, at: AT })?.runId.value).toBe(
      'review-again',
    );
  });

  it('is none when that station never ran before it', () => {
    expect(
      sentBackRunOf(RUNS, { to: StationId.of('triage'), at: AT }),
    ).toBeNull();
    expect(
      sentBackRunOf(RUNS, {
        to: IMPLEMENTATION,
        at: new Date(AT.getTime() - 11 * 60_000),
      }),
    ).toBeNull();
  });
});

describe('a person’s words a station passed back up the line', () => {
  const SAID = { kind: 'said', notePosition: 3 } as const;

  it('are the note of the words a run ordered on passed back', () => {
    expect(
      passedBackWordsOf(LINE, { from: CODE_REVIEW, to: IMPLEMENTATION }, SAID),
    ).toBe(3);
  });

  it('are none for a pass forward, or a run not ordered on words', () => {
    expect(
      passedBackWordsOf(LINE, { from: IMPLEMENTATION, to: CODE_REVIEW }, SAID),
    ).toBeNull();
    expect(
      passedBackWordsOf(
        LINE,
        { from: CODE_REVIEW, to: IMPLEMENTATION },
        { kind: 'request' },
      ),
    ).toBeNull();
    expect(
      passedBackWordsOf(
        LINE,
        { from: CODE_REVIEW, to: IMPLEMENTATION },
        {
          kind: 'hand-over',
          runId: RunId.of('build'),
          stationId: IMPLEMENTATION,
        },
      ),
    ).toBeNull();
  });
});

describe('what a station can pass on of what a person said', () => {
  it('is a message or a send-back, not a hold or review feedback', () => {
    expect(passesOn('message')).toBe(true);
    expect(passesOn('sent-back')).toBe(true);
    expect(passesOn('held')).toBe(false);
    expect(passesOn('review-comment')).toBe(false);
  });
});
