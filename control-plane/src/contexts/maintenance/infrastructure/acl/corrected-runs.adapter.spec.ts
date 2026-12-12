import { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import { patternClassification } from '@maintenance/domain/value-objects/correction-classification.vo';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { CorrectedRuns } from '@maintenance/infrastructure/acl/corrected-runs.adapter';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const LEAD = UserId.of('user_lead');
const AT = new Date('2026-12-12T02:19:00.000Z');

const sentBack = (id: string, run: string) =>
  Correction.noted({
    id: CorrectionId.of(id),
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    lineId: LineId.of('line_1'),
    stationId: StationId.of('station_build'),
    taskId: TaskId.of(`task_${run}`),
    runId: RunId.of(run),
    source: 'sent-back',
    key: `note:${id}`,
    text: 'Wrong file.',
    place: null,
    pair: null,
    reviewedHead: null,
    notePosition: 1,
    author: LEAD,
    at: AT,
  });

describe('CorrectedRuns (R11-P3-23)', () => {
  it('names the runs whose correction the team retracted, unless another correction faults them', async () => {
    const corrections = [
      sentBack('c1', 'run_retracted').retractedBy(LEAD, AT),
      sentBack('c2', 'run_both').retractedBy(LEAD, AT),
      sentBack('c3', 'run_both').classifiedAs(
        patternClassification({
          key: 'wrong-file',
          summary: 'The agent edited the wrong file.',
          type: 'codebase',
        }),
      ),
      sentBack('c4', 'run_faulted'),
    ];
    const adapter = new CorrectedRuns(
      partial<CorrectionRepository>({ ofRuns: async () => corrections }),
    );

    const read = await adapter.correctedAmong(
      ['run_retracted', 'run_both', 'run_faulted'].map((each) =>
        RunId.of(each),
      ),
    );

    expect([...read.retracted]).toEqual(['run_retracted']);
    expect([...read.faulted].sort()).toEqual(['run_both', 'run_faulted']);
  });
});
