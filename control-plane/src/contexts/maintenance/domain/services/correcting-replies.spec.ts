import { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import { correctingRepliesOf } from '@maintenance/domain/services/correcting-replies';
import {
  NOT_A_PATTERN,
  patternClassification,
} from '@maintenance/domain/value-objects/correction-classification.vo';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const correction = (
  run: string,
  source: 'message' | 'sent-back',
  notePosition = 1,
) =>
  Correction.noted({
    id: CorrectionId.of(`corr_${run}_${source}`),
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    lineId: LineId.of('line_1'),
    stationId: StationId.of('station_glossary'),
    taskId: TaskId.of(`task_${run}`),
    runId: RunId.of(run),
    source,
    key: `note:${run}:${source}:${notePosition}`,
    text: 'Put the `## In the API` section back.',
    place: null,
    pair: null,
    reviewedHead: null,
    notePosition,
    author: null,
    at: new Date('2026-12-02T11:53:56.000Z'),
  });

const MISTAKE = patternClassification({
  key: 'missing-api-section',
  summary: 'Glossary entries leave out the API section.',
  type: 'station',
});

describe('the replies that corrected a run (R10-18)', () => {
  it('holds the note of each message classified as a correction, not an answer, an unclassified reply or a send-back', () => {
    expect(
      correctingRepliesOf([
        correction('run_corrected', 'message', 1).classifiedAs(MISTAKE),
        correction('run_corrected', 'message', 3).classifiedAs(MISTAKE),
        correction('run_answered', 'message').classifiedAs(NOT_A_PATTERN),
        correction('run_unread', 'message'),
        correction('run_sent_back', 'sent-back').classifiedAs(MISTAKE),
      ]),
    ).toEqual(new Map([['run_corrected', [1, 3]]]));
  });
});
