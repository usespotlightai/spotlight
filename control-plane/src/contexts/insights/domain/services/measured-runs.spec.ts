import {
  followUpSpanOf,
  labelWaitEnd,
  measuredRunOf,
} from '@insights/domain/services/measured-runs';
import { StationPass } from '@insights/domain/value-objects/station-pass.vo';
import { costedRecord, factOf } from '@insights/runs.fake-spec';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { describe, expect, it } from 'vitest';

const ENDED = new Date('2026-09-30T10:00:00.000Z');

const HANDED_ON = new Date('2026-09-30T10:05:00.000Z');

const handedOn = () =>
  factOf(
    costedRecord('run_handed_on', { amount: 0.5 }).passTo(
      StationPass.of(StationId.of('station_review'), HANDED_ON),
    ),
  );

describe('the runs a change outcome measures (R11-P3-24)', () => {
  it('measures a run that handed its work on to the next station as one that did its work', () => {
    expect(measuredRunOf(handedOn(), 0)).toMatchObject({
      succeeded: true,
      sentBackOrHeld: false,
      cost: { amount: 0.5, currency: 'USD' },
    });
  });

  it('counts its follow-ups only up to its end, since what follows belongs to the next station', () => {
    expect(followUpSpanOf(handedOn())).toMatchObject({
      after: ENDED,
      before: ENDED,
    });
    expect(labelWaitEnd(handedOn(), ENDED)).toBeNull();
  });

  it('still waits for a verdict on a run that neither handed on nor was decided', () => {
    const waiting = factOf(costedRecord('run_waiting'));

    expect(measuredRunOf(waiting, 0)).toBeNull();
    expect(labelWaitEnd(waiting, ENDED)).not.toBeNull();
  });
});
