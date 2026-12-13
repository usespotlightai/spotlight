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

const NO_LINE_RETURNS = { lineReturnsOf: async () => new Map() };

describe('CorrectedRuns (R11-P3-23)', () => {
  it('leaves a run whose only correction the team retracted unfaulted; station success excuses its send-back (R11-P3-34)', async () => {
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
      NO_LINE_RETURNS,
    );

    const read = await adapter.correctedAmong(
      ['run_retracted', 'run_both', 'run_faulted'].map((each) =>
        RunId.of(each),
      ),
    );

    expect([...read.faulted].sort()).toEqual(['run_both', 'run_faulted']);
  });

  it('publishes the runs faulted only for a conflict with the base apart, among the faulted (R11-P3-47)', async () => {
    const conflict = {
      key: 'branch-conflicts-with-base',
      summary: 'The agent hands off a branch that conflicts with its base.',
      type: 'station',
      concerns: 'base-conflict',
    } as const;
    const corrections = [
      sentBack('c1', 'run_conflict').classifiedAs(
        patternClassification(conflict),
      ),
      sentBack('c2', 'run_both').classifiedAs(patternClassification(conflict)),
      sentBack('c3', 'run_both').classifiedAs(
        patternClassification({
          key: 'wrong-file',
          summary: 'The agent edited the wrong file.',
          type: 'codebase',
        }),
      ),
    ];
    const adapter = new CorrectedRuns(
      partial<CorrectionRepository>({ ofRuns: async () => corrections }),
      NO_LINE_RETURNS,
    );

    const read = await adapter.correctedAmong(
      ['run_conflict', 'run_both'].map((each) => RunId.of(each)),
    );

    expect([...read.faulted].sort()).toEqual(['run_both', 'run_conflict']);
    expect([...read.conflictOnly]).toEqual(['run_conflict']);
  });

  it('publishes a run the line moved back for a conflict with its base, with no correction, as conflict-only and not faulted (R11-P3-49)', async () => {
    const adapter = new CorrectedRuns(
      partial<CorrectionRepository>({ ofRuns: async () => [] }),
      {
        lineReturnsOf: async () =>
          new Map([
            ['run_line_conflict', 'github.pull_request.conflicted'],
            ['run_checks_failed', 'github.checks.failed'],
          ]),
      },
    );

    const read = await adapter.correctedAmong(
      ['run_line_conflict', 'run_checks_failed'].map((each) => RunId.of(each)),
    );

    expect([...read.faulted]).toEqual([]);
    expect([...read.conflictOnly]).toEqual(['run_line_conflict']);
  });
});
