import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { Happening } from '@shared-kernel/domain/value-objects/happening.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import {
  deferralIn,
  deferralWaitingIn,
} from '@work/domain/services/deferred-moves';
import { DeferredMove } from '@work/domain/value-objects/deferred-move.vo';
import { describe, expect, it } from 'vitest';

const message = (to: string | null, happening: string | null = null) => ({
  kind: 'message' as const,
  approval: null,
  deferredMove: nonEmpty(to)
    ? DeferredMove.moveTo(
        StationId.of(to),
        null,
        nonEmpty(happening) ? Happening.of(happening) : null,
      )
    : null,
});
const passed = { kind: 'passed' as const, approval: null, deferredMove: null };
const asked = { kind: 'asked' as const, approval: null, deferredMove: null };
const approvalAsked = {
  kind: 'asked' as const,
  approval: { askedOf: null },
  deferredMove: null,
};

describe('deferred moves', () => {
  it('waits on the newest deferral', () => {
    const newest = message('station_review');

    expect(
      deferralIn([message('station_build'), newest, message(null)], false),
    ).toBe(newest);
  });

  it('is dropped by a later pass, or by a later question that asks no approval', () => {
    expect(deferralIn([message('station_review'), passed], false)).toBeNull();
    expect(deferralIn([message('station_review'), asked], false)).toBeNull();
  });

  it('still waits after a run asks for an approval', () => {
    const waiting = message('station_review');

    expect(deferralIn([waiting, approvalAsked], false)).toBe(waiting);
  });

  it('waits only while the task has a run', () => {
    const waiting = message('station_review');

    expect(deferralWaitingIn([waiting], true, false)).toBe(waiting);
    expect(deferralWaitingIn([waiting], false, false)).toBeNull();
  });

  describe('while the task has an open pull request', () => {
    const CLOSED = 'github.pull_request.closed-unmerged';

    it('drops the move of a pull request that closed without a merge', () => {
      const closed = message('station_backlog', CLOSED);

      expect(deferralIn([closed], true)).toBeNull();
      expect(deferralWaitingIn([closed], true, true)).toBeNull();
      expect(deferralIn([closed], false)).toBe(closed);
    });

    it('does not go back to a move that the dropped one replaced', () => {
      expect(
        deferralIn(
          [message('station_review'), message('station_backlog', CLOSED)],
          true,
        ),
      ).toBeNull();
    });

    it.each([
      ['a merge', 'github.pull_request.merged'],
      ['a comment', 'github.pull_request.commented'],
      ['failed checks', 'github.checks.failed'],
      ['a move saved without its happening', null],
    ])('keeps the move of %s', (_of, happening) => {
      const waiting = message('station_review', happening);

      expect(deferralIn([waiting], true)).toBe(waiting);
    });
  });
});
