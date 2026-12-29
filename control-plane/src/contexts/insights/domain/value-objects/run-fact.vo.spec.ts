import { PersonAction } from '@insights/domain/value-objects/person-action.vo';
import { RUN_ENDINGS } from '@insights/domain/value-objects/run-ending';
import { MemoryReference } from '@insights/domain/value-objects/run-memories.vo';
import { StationPass } from '@insights/domain/value-objects/station-pass.vo';
import {
  checkOf,
  costedRecord,
  endedRecord,
  factOf,
} from '@insights/runs.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { describe, expect, it } from 'vitest';

const ACTOR = UserId.of('user_actor');

const EARLIER = new Date('2026-09-30T10:00:00.000Z');
const AT = new Date('2026-09-30T11:00:00.000Z');
const LATER = new Date('2026-09-30T12:00:00.000Z');

const PULL_REQUEST = {
  pullRequest: PullRequestUrl.of('https://github.com/acme/api/pull/7'),
  state: 'merged' as const,
  openedAt: EARLIER,
  closedAt: LATER,
};

describe('RunFact', () => {
  it('ends as superseded, ran and is sized by the rules of its run', () => {
    const superseded = factOf(
      costedRecord('run_1', {
        ending: 'failed',
        changedLines: 51,
      }).supersededByItsTask(AT),
    );
    const cancelled = factOf(
      endedRecord('run_2', { ending: 'cancelled' }).supersededByItsTask(AT),
    );

    expect(superseded.ending).toBe('superseded');
    expect(superseded.end.ending).toBe('failed');
    expect(superseded.ran).toBe(true);
    expect(superseded.size).toBe('medium');
    expect(cancelled.ending).toBe('cancelled');
    expect(cancelled.ran).toBe(false);
    expect(cancelled.size).toBeNull();
  });

  it('counts for its station only when it ended in the station’s own work', () => {
    const refused = factOf(
      endedRecord('run_1', { ending: 'failed', failure: 'refused' }),
    );
    const exited = factOf(
      endedRecord('run_2', { ending: 'failed', failure: 'exited' }),
    );
    const cancelled = factOf(endedRecord('run_3', { ending: 'cancelled' }));

    expect(refused.leftOut).toBe('refused');
    expect(refused.countsForItsStation).toBe(false);
    expect(exited.leftOut).toBeNull();
    expect(exited.countsForItsStation).toBe(true);
    expect(cancelled.leftOut).toBe('cancelled');
  });

  it('is left out for the cause it is given', () => {
    const lost = endedRecord('run_1', {
      ending: 'exhausted',
      failure: 'runner-lost',
    });

    expect(lost.factWith(null, null, null, 'infrastructure')?.leftOut).toBe(
      'infrastructure',
    );
  });

  it('has no station verdict when it stopped outside its station, whatever a person did', () => {
    const accepted = endedRecord('run_1', {}).recordAction(
      PersonAction.of('accepted', AT, ACTOR),
    );

    expect(accepted.factWith(null, null, null, null)?.stationVerdict).toBe(
      true,
    );
    expect(
      accepted.factWith(null, null, null, 'cancelled')?.stationVerdict,
    ).toBeNull();
  });

  it('counts a run cancelled while it waited to retry its own time-out as a timed-out run of its station', () => {
    const timedOut = factOf(
      endedRecord('run_1', {
        ending: 'cancelled',
        failure: 'timed-out',
      }),
    );

    expect(timedOut.leftOut).toBeNull();
    expect(timedOut.ran).toBe(true);
    expect(timedOut.timedOut).toBe(true);
    expect(timedOut.failed).toBe(true);
  });

  it.each([
    ['completed', false],
    ['failed', true],
    ['stopped', false],
    ['exhausted', true],
    ['cancelled', true],
    ['superseded', false],
  ] as const)(
    'a run that timed out and ended %s counts as failed: %s',
    (ending, counted) => {
      const fact = factOf(
        endedRecord('run_1', { ending, failure: 'timed-out' }),
      );

      expect(fact.timedOut).toBe(counted);
      expect(fact.failed).toBe(counted);
    },
  );

  it.each(
    RUN_ENDINGS.flatMap((ending) =>
      ([null, 'exited', 'runner-lost', 'timed-out'] as const).map(
        (failure) => [ending, failure] as const,
      ),
    ),
  )(
    'counts a run as failed only if it ran: ended %s, failure %s',
    (ending, failure) => {
      const fact = factOf(endedRecord('run_1', { ending, failure }));

      expect(fact.ran || !fact.failed).toBe(true);
    },
  );

  it('turned out as its run did', () => {
    const accepted = endedRecord('run_1', { ending: 'failed' }).recordAction(
      PersonAction.of('accepted', AT, ACTOR),
    );

    expect(factOf(accepted).disposition).toBe(
      accepted.factWith(null, null, null, null)?.disposition,
    );
    expect(factOf(accepted).disposition).toBe('failed');
    expect(factOf(accepted).resolution).toBe('failed');
  });

  it('knows a person answered it before they decided it, as of any moment between', () => {
    const fact = endedRecord('run_1', { endedAt: EARLIER })
      .recordAction(PersonAction.of('answered', AT, ACTOR))
      .recordAction(PersonAction.of('started', LATER, ACTOR))
      .factWith(null, null, null, null);

    expect(fact?.asOf(EARLIER)?.disposition).toBe('other');
    expect(fact?.asOf(AT)?.actions.answer?.at).toEqual(AT);
    expect(fact?.asOf(AT)?.actions.decidingAction).toBeNull();
    expect(fact?.asOf(AT)?.disposition).toBe('asked');
    expect(fact?.asOf(LATER)?.actions.decidingAction?.kind).toBe('started');
    expect(fact?.asOf(LATER)?.disposition).toBe('asked');
  });

  it('fails at its station once a correction faults its work, and not before', () => {
    const fact = endedRecord('run_1', { endedAt: EARLIER })
      .recordAction(PersonAction.of('accepted', EARLIER, ACTOR))
      .factWith(null, null, null, null, null, AT);

    expect(fact?.stationOutcome).toBe('came-back');
    expect(fact?.asOf(AT)?.stationVerdict).toBe(false);
    expect(fact?.asOf(EARLIER)?.stationVerdict).toBe(true);
    expect(fact?.disposition).toBe('accepted');
    // People still kept its work: it is the accepted change a replay compares with.
    expect(fact?.workKept).toBe(true);
  });

  it('keeps the work of a run its station kept, as one handed on, and not of one that only ended', () => {
    const handedOn = endedRecord('run_1', { endedAt: EARLIER })
      .passTo(StationPass.of(StationId.of('station_2'), AT))
      .factWith(null, null, null, null);
    const ended = endedRecord('run_2', { endedAt: EARLIER }).factWith(
      null,
      null,
      null,
      null,
    );

    expect(handedOn?.workKept).toBe(true);
    expect(ended?.workKept).toBe(false);
  });

  it('knows what was known of it at a moment, its task’s pull request too', () => {
    const fact = endedRecord('run_1', { endedAt: EARLIER })
      .supersededByItsTask(LATER)
      .recordCheck(checkOf('passed', AT))
      .recordAction(PersonAction.of('approved', LATER, ACTOR))
      .recordAction(PersonAction.of('accepted', LATER, ACTOR))
      .passTo(StationPass.of(StationId.of('station_2'), LATER))
      .factWith(null, PULL_REQUEST, null, null);
    const known = fact?.asOf(AT);

    expect(known?.ending).toBe('completed');
    expect(known?.checks).toBe('passed');
    expect(known?.approvalAnsweredAt).toBeNull();
    expect(known?.actions.decidingAction).toBeNull();
    expect(known?.passed).toBeNull();
    expect(known?.pullRequest).toEqual({
      ...PULL_REQUEST,
      state: 'open',
      closedAt: null,
    });
    expect(fact?.asOf(LATER)?.ending).toBe('superseded');
    expect(fact?.asOf(LATER)?.approvalAnsweredAt).toEqual(LATER);
    expect(fact?.asOf(LATER)?.pullRequest).toEqual(PULL_REQUEST);
    expect(fact?.asOf(new Date(EARLIER.getTime() - 1))).toBeNull();
  });

  it('keeps the memories its run used when looked at as of an earlier time', () => {
    const fact = factOf(
      endedRecord('run_1').recordMemories('briefed', [
        MemoryReference.of('mem_1'),
      ]),
    );

    expect(fact.asOf(LATER)?.memories).toBe(fact.memories);
  });
});
