import { measuredRunOf } from '@insights/domain/services/measured-runs';
import { settledRunOf } from '@insights/domain/services/settled-run';
import { PersonAction } from '@insights/domain/value-objects/person-action.vo';
import { StationPass } from '@insights/domain/value-objects/station-pass.vo';
import { endedRecord, factOf } from '@insights/runs.fake-spec';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { describe, expect, it } from 'vitest';

const AT = new Date('2026-09-30T11:00:00.000Z');

const ACTOR = UserId.of('user_lin');

describe('a canary’s settled run and a change outcome’s measured run read one station verdict', () => {
  it.each([
    [
      'a run a person sent back',
      endedRecord('run_1').recordAction(
        PersonAction.of('sent-back', AT, ACTOR),
      ),
      true,
    ],
    [
      'a run that handed its work on',
      endedRecord('run_1').passTo(
        StationPass.of(StationId.of('station_review'), AT),
      ),
      false,
    ],
    [
      'a run a person accepted',
      endedRecord('run_1').recordAction(PersonAction.of('accepted', AT, ACTOR)),
      false,
    ],
  ])('reads %s the same way in both', (_, record, sentBack) => {
    const fact = factOf(record);

    expect(settledRunOf(fact, AT).sentBackOrHeld).toBe(sentBack);
    expect(measuredRunOf(fact, 0)?.sentBackOrHeld).toBe(sentBack);
  });

  it('settles a failed run at once, with no verdict, so neither counts it as sent back', () => {
    const fact = factOf(
      endedRecord('run_1', { ending: 'failed', failure: 'exited' }),
    );

    expect(settledRunOf(fact, AT)).toEqual({
      settled: true,
      sentBackOrHeld: null,
      checkFailed: false,
    });
    expect(measuredRunOf(fact, 0)).toBeNull();
  });
});
