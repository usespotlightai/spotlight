import { RunAcceptance } from '@insights/application/services/run-acceptance.service';
import type { RunRecord } from '@insights/domain/aggregates/run-record.aggregate';
import { PersonAction } from '@insights/domain/value-objects/person-action.vo';
import type { RunEnding } from '@insights/domain/value-objects/run-ending';
import { StationPass } from '@insights/domain/value-objects/station-pass.vo';
import { ownedRecordOf } from '@insights/insights.fake-spec';
import { PullRequestRecordsInMemory } from '@insights/pull-requests.fake-spec';
import {
  endedRecord,
  RunRecordsInMemory,
  StationFactsInMemory,
} from '@insights/runs.fake-spec';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { describe, expect, it } from 'vitest';

// Every fact here was projected with its station outcome.
const SETTLED = { projectUnsettledAmong: async () => undefined };

const AT = new Date('2026-09-30T11:00:00.000Z');

const ACTOR = UserId.of('user_lin');

const acceptanceOf = async (
  record: RunRecord,
  pullRequest: { merged: boolean } | null = null,
) => {
  const records = new RunRecordsInMemory();
  const pullRequests = new PullRequestRecordsInMemory();

  await records.add(record);
  if (pullRequest) {
    await pullRequests.add(
      ownedRecordOf('task_1', {
        openedAt: AT,
        closedAt: AT,
        merged: pullRequest.merged,
      }),
    );
  }

  const acceptance = new RunAcceptance(
    new StationFactsInMemory(records, { pullRequests }),
    SETTLED,
  );

  return {
    accepted: (await acceptance.acceptedRuns(['run_1'])).get('run_1') ?? null,
    disposition: (await acceptance.dispositions(['run_1'])).get('run_1'),
  };
};

const accepted = (ending: RunEnding) =>
  endedRecord('run_1', { ending }).recordAction(
    PersonAction.of('accepted', AT, ACTOR),
  );

describe('RunAcceptance', () => {
  it.each(['completed', 'stopped'] as const)(
    'counts a run that %s and a person accepted as accepted',
    async (ending) => {
      expect(await acceptanceOf(accepted(ending))).toEqual({
        accepted: 'run_1',
        disposition: 'accepted',
      });
    },
  );

  it('never counts a run that failed as accepted, though a person accepted it', async () => {
    expect(await acceptanceOf(accepted('failed'))).toEqual({
      accepted: null,
      disposition: 'failed',
    });
  });

  it('counts a completed run whose task’s pull request merged as accepted, as its resolution does', async () => {
    expect(await acceptanceOf(endedRecord('run_1'), { merged: true })).toEqual({
      accepted: 'run_1',
      disposition: 'accepted',
    });
  });

  it('never counts a run whose task’s pull request closed without a merge as accepted', async () => {
    expect(await acceptanceOf(endedRecord('run_1'), { merged: false })).toEqual(
      { accepted: null, disposition: 'other' },
    );
  });

  it('counts a run a person accepted after answering it as accepted', async () => {
    expect(
      await acceptanceOf(
        endedRecord('run_1')
          .recordAction(PersonAction.of('answered', AT, ACTOR))
          .recordAction(
            PersonAction.of(
              'accepted',
              new Date('2026-09-30T12:00:00.000Z'),
              ACTOR,
            ),
          ),
      ),
    ).toEqual({ accepted: 'run_1', disposition: 'accepted' });
  });

  it('counts a run that handed its work on and was kept as accepted, by the station-success rule', async () => {
    expect(
      await acceptanceOf(
        endedRecord('run_1').passTo(
          StationPass.of(StationId.of('station_review'), AT),
        ),
      ),
    ).toEqual({ accepted: 'run_1', disposition: 'other' });
  });

  it('never counts a run whose handed-on work came back to its station as accepted', async () => {
    const records = new RunRecordsInMemory();
    await records.add(
      endedRecord('run_1').passTo(
        StationPass.of(StationId.of('station_review'), AT),
      ),
    );
    await records.add(
      endedRecord('run_2', { endedAt: new Date('2026-09-30T12:00:00.000Z') }),
    );
    const acceptance = new RunAcceptance(
      new StationFactsInMemory(records),
      SETTLED,
    );

    expect(await acceptance.acceptedRuns(['run_1'])).toEqual(new Map());
  });

  it('names the latest accepted run of the same task at the same station as a run’s accepted change', async () => {
    const records = new RunRecordsInMemory();
    await records.add(endedRecord('run_1'));
    await records.add(
      endedRecord('run_2', {
        endedAt: new Date('2026-09-30T12:00:00.000Z'),
      }).recordAction(PersonAction.of('accepted', AT, ACTOR)),
    );
    await records.add(
      endedRecord('run_3', {
        stationId: 'station_review',
        endedAt: new Date('2026-09-30T13:00:00.000Z'),
      }).recordAction(PersonAction.of('accepted', AT, ACTOR)),
    );
    const acceptance = new RunAcceptance(
      new StationFactsInMemory(records),
      SETTLED,
    );

    expect(await acceptance.acceptedRuns(['run_1', 'run_2'])).toEqual(
      new Map([
        ['run_1', 'run_2'],
        ['run_2', 'run_2'],
      ]),
    );
    expect(await acceptance.acceptedRuns([])).toEqual(new Map());
  });

  it('numbers each run among its task’s runs at its station', async () => {
    const records = new RunRecordsInMemory();
    await records.add(endedRecord('run_1'));
    await records.add(endedRecord('run_2', { runNumber: 2 }));
    const acceptance = new RunAcceptance(
      new StationFactsInMemory(records),
      SETTLED,
    );

    expect(
      await acceptance.runNumbers(['run_1', 'run_2', 'run_unknown']),
    ).toEqual(
      new Map([
        ['run_1', 1],
        ['run_2', 2],
      ]),
    );
    expect(await acceptance.runNumbers([])).toEqual(new Map());
  });

  it('lists each run’s later runs of its task at its station, not those of another station or task (R11-P1-76)', async () => {
    const records = new RunRecordsInMemory();
    await records.add(endedRecord('run_1'));
    await records.add(endedRecord('run_2', { runNumber: 2 }));
    await records.add(endedRecord('run_3', { runNumber: 3 }));
    await records.add(
      endedRecord('run_review', { stationId: 'station_review', runNumber: 2 }),
    );
    await records.add(
      endedRecord('run_other_task', { taskId: 'task_2', runNumber: 2 }),
    );
    const acceptance = new RunAcceptance(
      new StationFactsInMemory(records),
      SETTLED,
    );

    expect(await acceptance.laterRuns(['run_1', 'run_2', 'run_3'])).toEqual(
      new Map([
        ['run_1', ['run_2', 'run_3']],
        ['run_2', ['run_3']],
        ['run_3', []],
      ]),
    );
    expect(await acceptance.laterRuns([])).toEqual(new Map());
  });
});
