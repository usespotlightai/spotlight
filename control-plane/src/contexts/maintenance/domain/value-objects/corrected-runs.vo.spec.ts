import { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import { CorrectedRuns } from '@maintenance/domain/value-objects/corrected-runs.vo';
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

const correction = (run: string, source: 'message' | 'sent-back') =>
  Correction.noted({
    id: CorrectionId.of(`corr_${run}_${source}`),
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    lineId: LineId.of('line_1'),
    stationId: StationId.of('station_glossary'),
    taskId: TaskId.of(`task_${run}`),
    runId: RunId.of(run),
    source,
    key: `note:${run}:${source}`,
    text: 'Put the `## In the API` section back.',
    place: null,
    pair: null,
    reviewedHead: null,
    notePosition: 1,
    author: null,
    at: new Date('2026-12-02T11:53:56.000Z'),
  });

const MISTAKE = patternClassification({
  key: 'missing-api-section',
  summary: 'Glossary entries leave out the API section.',
  type: 'station',
});

describe('the runs a person corrected', () => {
  it('holds the runs its corrections fault, and none of the runs only thanked, asked, or not yet classified', () => {
    const corrected = CorrectedRuns.of([
      correction('run_slo', 'message').classifiedAs(MISTAKE),
      correction('run_new', 'message'),
      correction('run_probe', 'message').classifiedAs(NOT_A_PATTERN),
      correction('run_sla', 'sent-back').classifiedAs(NOT_A_PATTERN),
    ]);

    expect(corrected.has(RunId.of('run_slo'))).toBe(true);
    expect(corrected.has(RunId.of('run_sla'))).toBe(true);
    expect(corrected.has(RunId.of('run_probe'))).toBe(false);
    expect(corrected.has(RunId.of('run_new'))).toBe(false);
    expect(CorrectedRuns.NONE.has(RunId.of('run_slo'))).toBe(false);
  });

  it('holds, by reply, only the runs a person’s message corrected: not an answer, an unclassified reply, or a send-back (R10-18)', () => {
    const byReply = CorrectedRuns.byReply([
      correction('run_corrected', 'message').classifiedAs(MISTAKE),
      correction('run_answered', 'message').classifiedAs(NOT_A_PATTERN),
      correction('run_unread', 'message'),
      correction('run_sent_back', 'sent-back').classifiedAs(MISTAKE),
    ]);

    expect([...byReply.runs]).toEqual(['run_corrected']);
  });

  it('joins the runs of two reads', () => {
    const joined = CorrectedRuns.of([
      correction('run_slo', 'message').classifiedAs(MISTAKE),
    ]).with(CorrectedRuns.of([correction('run_old', 'sent-back')]));

    expect(joined.has(RunId.of('run_slo'))).toBe(true);
    expect(joined.has(RunId.of('run_old'))).toBe(true);
  });
});
