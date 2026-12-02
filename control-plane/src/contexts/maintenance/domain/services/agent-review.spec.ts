import {
  reviewedHandOverOf,
  reviewsTheHandOver,
  sendsBack,
} from '@maintenance/domain/services/agent-review';
import type { RunTrigger } from '@maintenance/domain/value-objects/run-trigger';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { describe, expect, it } from 'vitest';

const SPEC = StationId.of('spec');
const IMPLEMENTATION = StationId.of('implementation');
const CODE_REVIEW = StationId.of('code-review');
const LINE = [SPEC, IMPLEMENTATION, CODE_REVIEW];
const SENT_BACK = { from: CODE_REVIEW, to: IMPLEMENTATION };

const handOverFrom = (stationId: StationId): RunTrigger => ({
  kind: 'hand-over',
  runId: RunId.of(`run_at_${stationId.value}`),
  stationId,
});

const REQUEST: RunTrigger = { kind: 'request' };

describe('agent review', () => {
  it('sends back a pass to a station earlier on the line', () => {
    expect(sendsBack(LINE, SENT_BACK)).toBe(true);
    expect(sendsBack(LINE, { from: IMPLEMENTATION, to: CODE_REVIEW })).toBe(
      false,
    );
  });

  it('sends nothing back from or to a station off the line', () => {
    expect(sendsBack(LINE, { from: StationId.of('elsewhere'), to: SPEC })).toBe(
      false,
    );
    expect(
      sendsBack(LINE, { from: CODE_REVIEW, to: StationId.of('elsewhere') }),
    ).toBe(false);
  });

  it('reviews the hand-over of the station it sends the work back to', () => {
    expect(
      reviewedHandOverOf(LINE, SENT_BACK, handOverFrom(IMPLEMENTATION)),
    ).toEqual(handOverFrom(IMPLEMENTATION));
  });

  it('relays a request it was ordered on, whatever ran before it', () => {
    expect(reviewsTheHandOver(SENT_BACK, REQUEST)).toBe(false);
    expect(reviewedHandOverOf(LINE, SENT_BACK, REQUEST)).toBeNull();
  });

  it('does not review a hand-over of another station than the one it sends back to', () => {
    expect(
      reviewedHandOverOf(
        LINE,
        { from: CODE_REVIEW, to: SPEC },
        handOverFrom(IMPLEMENTATION),
      ),
    ).toBeNull();
  });

  it('does not take a pass forward for a review', () => {
    expect(
      reviewedHandOverOf(
        LINE,
        { from: IMPLEMENTATION, to: CODE_REVIEW },
        handOverFrom(CODE_REVIEW),
      ),
    ).toBeNull();
  });
});
