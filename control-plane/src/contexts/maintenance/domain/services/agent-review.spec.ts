import {
  reviewsTheWorkOf,
  sendsBack,
} from '@maintenance/domain/services/agent-review';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { describe, expect, it } from 'vitest';

const SPEC = StationId.of('spec');
const IMPLEMENTATION = StationId.of('implementation');
const CODE_REVIEW = StationId.of('code-review');
const LINE = [SPEC, IMPLEMENTATION, CODE_REVIEW];

describe('agent review', () => {
  it('sends back a pass to a station earlier on the line', () => {
    expect(sendsBack(LINE, { from: CODE_REVIEW, to: IMPLEMENTATION })).toBe(
      true,
    );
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

  it('reviews the work of the station it sends back to, when that station made it', () => {
    const pass = { from: CODE_REVIEW, to: IMPLEMENTATION };

    expect(reviewsTheWorkOf(LINE, pass, IMPLEMENTATION)).toBe(true);
    expect(reviewsTheWorkOf(LINE, pass, CODE_REVIEW)).toBe(false);
    expect(
      reviewsTheWorkOf(LINE, { from: CODE_REVIEW, to: SPEC }, IMPLEMENTATION),
    ).toBe(false);
  });

  it('does not take the pass forward after a send-back for a review', () => {
    expect(
      reviewsTheWorkOf(
        LINE,
        { from: IMPLEMENTATION, to: CODE_REVIEW },
        CODE_REVIEW,
      ),
    ).toBe(false);
  });
});
