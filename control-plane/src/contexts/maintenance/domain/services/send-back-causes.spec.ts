import { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import {
  faultedAtOf,
  sendBackCausesOf,
} from '@maintenance/domain/services/send-back-causes';
import {
  NOT_A_PATTERN,
  patternClassification,
} from '@maintenance/domain/value-objects/correction-classification.vo';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import type { CorrectionSource } from '@maintenance/domain/value-objects/correction-source';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const AT = new Date('2027-01-08T15:10:39.000Z');

const correction = (run: string, source: CorrectionSource, key: string) =>
  Correction.noted({
    id: CorrectionId.of(`corr_${run}_${key}`),
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    lineId: LineId.of('line_1'),
    stationId: StationId.of('station_implementation'),
    taskId: TaskId.of(`task_${run}`),
    runId: RunId.of(run),
    source,
    key,
    text: 'Resolve the conflict with main.',
    place: null,
    pair: null,
    reviewedHead: null,
    notePosition: null,
    author: null,
    at: AT,
  });

describe('the outside cause of the send-back that brought a run’s work back (R11-P3-34)', () => {
  it('excuses a run whose every send-back the base moved under, the team retracted, or a stop outside the station caused', () => {
    expect(
      sendBackCausesOf([
        correction(
          'run_agent',
          'agent-review',
          'agent-review:run_cr',
        ).causedOutside('base-moved'),
        correction('run_person', 'sent-back', 'note:3').causedOutside(
          'base-moved',
        ),
        correction('run_review', 'review-comment', 'review:7').retractedBy(
          UserId.of('user_1'),
          AT,
        ),
        correction('run_review', 'review-comment', 'comment:8').causedOutside(
          'base-moved',
        ),
      ]),
    ).toEqual(
      new Map([
        ['run_agent', 'base-moved'],
        ['run_person', 'base-moved'],
        ['run_review', 'base-moved'],
      ]),
    );
  });

  it('keeps a run failed when a send-back of it has a finding of its own, and leaves out runs no send-back corrected', () => {
    expect(
      sendBackCausesOf([
        correction(
          'run_mixed',
          'agent-review',
          'agent-review:run_cr',
        ).causedOutside('base-moved'),
        correction('run_mixed', 'review-comment', 'comment:9'),
        correction('run_own', 'agent-review', 'agent-review:run_cr2'),
        correction('run_asked', 'message', 'note:4').causedOutside(
          'infrastructure-stop',
        ),
      ]),
    ).toEqual(new Map());
  });
});

describe('when a correction first faulted a run’s own work', () => {
  it('names each run a review or send-back faults, by its earliest such correction, and no run whose only correction had an outside cause or named no mistake', () => {
    const later = new Date(AT.getTime() + 60_000);
    const mistake = patternClassification({
      key: 'migration-drops-read-column',
      summary: 'The migration drops a column the code still reads.',
      type: 'codebase',
    });
    const reviewedLater = Correction.noted({
      id: CorrectionId.of('corr_agent_review'),
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of('team_1'),
      lineId: LineId.of('line_1'),
      stationId: StationId.of('station_implementation'),
      taskId: TaskId.of('task_run_reviewed'),
      runId: RunId.of('run_reviewed'),
      source: 'agent-review',
      key: 'agent-review:run_cr',
      text: 'The migration drops a column the API still reads.',
      place: null,
      pair: null,
      reviewedHead: null,
      notePosition: null,
      author: null,
      at: later,
    });

    expect(
      faultedAtOf([
        reviewedLater.classifiedAs(mistake),
        correction('run_reviewed', 'review-comment', 'review:1').classifiedAs(
          mistake,
        ),
        // A review comment that names no mistake, as "Thanks.", faults nothing.
        correction('run_thanked', 'review-comment', 'review:2').classifiedAs(
          NOT_A_PATTERN,
        ),
        // One grouping has yet to read faults nothing yet.
        correction('run_unread', 'agent-review', 'agent-review:run_x'),
        correction('run_excused', 'sent-back', 'note:2').causedOutside(
          'base-moved',
        ),
        correction('run_retracted', 'held', 'note:3').retractedBy(
          UserId.of('user_1'),
          AT,
        ),
      ]),
    ).toEqual(new Map([['run_reviewed', AT]]));
  });
});
