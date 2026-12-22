import { sendBackCorrectionOf } from '@insights/domain/services/send-back-correction';
import { PersonAction } from '@insights/domain/value-objects/person-action.vo';
import { TaskAction } from '@insights/domain/value-objects/task-action.vo';
import { endedRecord } from '@insights/runs.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { describe, expect, it } from 'vitest';

const ADA = UserId.of('user_ada');
const at = (hour: number) => new Date(Date.UTC(2026, 8, 30, hour));

const sentBack = (hour: number) => PersonAction.of('sent-back', at(hour), ADA);
const run = (name: string, endedAt: number) =>
  endedRecord(name, { endedAt: at(endedAt) });

const corrected = (
  records: Parameters<typeof sendBackCorrectionOf>[0],
  mayBeAnother: boolean,
) => {
  const found = sendBackCorrectionOf(
    records,
    TaskAction.of({
      kind: 'sent-back',
      by: ADA,
      stationId: StationId.of('station_1'),
      at: at(12),
    }),
    { runId: RunId.of('run_2'), mayBeAnother },
  );

  return (
    found && {
      from: found.from.map((each) => each.value),
      to: found.to.value,
      unclear: found.unclear,
    }
  );
};

describe('sendBackCorrectionOf', () => {
  it('moves a send-back from the run it counted for', () => {
    expect(
      corrected(
        [run('run_1', 9).recordAction(sentBack(12)), run('run_2', 11)],
        false,
      ),
    ).toEqual({ from: ['run_1'], to: 'run_2', unclear: false });
  });

  it('is unclear when the person may have sent back the run it counts for by name', () => {
    expect(
      corrected(
        [run('run_1', 9).recordAction(sentBack(12)), run('run_2', 11)],
        true,
      ),
    ).toEqual({ from: ['run_1'], to: 'run_2', unclear: true });
  });

  it('counts a lost send-back, clear when no other run could have taken it unseen', () => {
    expect(corrected([run('run_1', 9), run('run_2', 11)], true)).toEqual({
      from: [],
      to: 'run_2',
      unclear: false,
    });
  });

  it('is unclear about a lost send-back that another run, sent back before, could have taken unseen', () => {
    const records = [
      run('run_1', 9).recordAction(sentBack(10)),
      run('run_2', 11),
    ];

    expect(corrected(records, true)?.unclear).toBe(true);
    expect(corrected(records, false)?.unclear).toBe(false);
  });

  it('leaves a send-back that counts for its run, or whose run Insights has not heard the end of', () => {
    expect(
      corrected([run('run_2', 11).recordAction(sentBack(12))], false),
    ).toBeNull();
    expect(corrected([run('run_1', 9)], false)).toBeNull();
  });
});
