import { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import {
  NOT_A_PATTERN,
  patternClassification,
} from '@maintenance/domain/value-objects/correction-classification.vo';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { CorrectionPair } from '@maintenance/domain/value-objects/correction-pair.vo';
import { CorrectedRuns } from '@maintenance/infrastructure/acl/corrected-runs.adapter';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const LEAD = UserId.of('user_lead');
const AT = new Date('2026-12-12T02:19:00.000Z');

const sentBack = (
  id: string,
  run: string,
  fields: Partial<Parameters<typeof Correction.noted>[0]> = {},
) =>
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
    ...fields,
  });

const NO_LINE_RETURNS = {
  lineReturnsOf: async () => new Map(),
  lineMovesAfterDoneOf: async () => new Map(),
  personNotesAfter: async () => new Map(),
};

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

  it("publishes the runs a person sent back for their own change, not an agent's review or one an outside cause or the base explains (R11-P1-76)", async () => {
    const changelog = patternClassification({
      key: 'missing-changelog-entry',
      summary:
        'The agent left out the CHANGELOG line under Unreleased for a user-visible change.',
      type: 'station',
    });
    const review = { source: 'review-comment', notePosition: null } as const;
    const corrections = [
      sentBack('c1', 'run_asked', review).classifiedAs(changelog),
      // qa-tidepool #637: the person's review came as the base moved, and still named the missing line.
      sentBack('c2', 'run_asked_on_moved_base', {
        ...review,
        outside: 'base-moved',
      }).classifiedAs(changelog),
      sentBack('c3', 'run_moved_base', {
        ...review,
        outside: 'base-moved',
      }).classifiedAs(NOT_A_PATTERN),
      sentBack('c4', 'run_limit', {
        source: 'message',
        text: 'The limit has reset; try again.',
        outside: 'infrastructure-stop',
      }),
      sentBack('c5', 'run_agent', {
        source: 'agent-review',
        notePosition: null,
        author: null,
      }).classifiedAs(changelog),
      sentBack('c6', 'run_conflict', review).classifiedAs(
        patternClassification({
          key: 'branch-conflicts-with-base',
          summary: 'The agent hands off a branch that conflicts with its base.',
          type: 'station',
          concerns: 'base-conflict',
        }),
      ),
    ];
    const adapter = new CorrectedRuns(
      partial<CorrectionRepository>({ ofRuns: async () => corrections }),
      NO_LINE_RETURNS,
    );

    const read = await adapter.correctedAmong(
      corrections.map((each) => each.runId),
    );

    expect([...read.sentBackByPerson].sort()).toEqual([
      'run_asked',
      'run_asked_on_moved_base',
    ]);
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
        personNotesAfter: async () => new Map(),
        lineMovesAfterDoneOf: async () => new Map(),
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

  it('publishes a review that handed over as done, whose task the line then moved on for a conflict with its base, as conflict-only after done (R11-P1-90)', async () => {
    const adapter = new CorrectedRuns(
      partial<CorrectionRepository>({
        ofRuns: async () => [sentBack('c1', 'run_faulted_too')],
      }),
      {
        personNotesAfter: async () => new Map(),
        lineReturnsOf: async () => new Map(),
        lineMovesAfterDoneOf: async () =>
          new Map([
            ['run_missed_conflict', 'github.pull_request.conflicted'],
            ['run_faulted_too', 'github.pull_request.conflicted'],
            ['run_merged', 'github.pull_request.merged'],
          ]),
      },
    );

    const read = await adapter.correctedAmong(
      ['run_missed_conflict', 'run_faulted_too', 'run_merged'].map((each) =>
        RunId.of(each),
      ),
    );

    expect([...read.conflictAfterDone]).toEqual(['run_missed_conflict']);
    expect([...read.conflictOnly]).toEqual(['run_missed_conflict']);
  });

  // A person's send-back faults its run's work only through what it carries: Insights reads a send-back with nothing as no fault (R11-P3-49 follow-up).
  it('faults a run by a noted send-back or a push over its work, never by a review comment grouping found no mistake in, as "Thanks."', async () => {
    const corrections = [
      sentBack('c1', 'run_noted'),
      sentBack('c2', 'run_pushed', {
        source: 'push',
        text: null,
        key: 'push:acme/api:bcd2345',
        pair: CorrectionPair.of({
          repository: Repository.of('acme/api'),
          before: 'abc1234',
          after: 'bcd2345',
        }),
      }),
      sentBack('c3', 'run_thanked', {
        source: 'review-comment',
        text: 'Thanks.',
        key: 'comment:3',
      }).classifiedAs(NOT_A_PATTERN),
      sentBack('c4', 'run_named', {
        source: 'review-comment',
        text: 'This still caps GET /incidents.',
        key: 'comment:4',
      }).classifiedAs(
        patternClassification({
          key: 'misses-the-spec',
          summary: 'The agent leaves part of the spec undone.',
          type: 'codebase',
        }),
      ),
    ];
    const adapter = new CorrectedRuns(
      partial<CorrectionRepository>({ ofRuns: async () => corrections }),
      NO_LINE_RETURNS,
    );

    const read = await adapter.correctedAmong(
      ['run_noted', 'run_pushed', 'run_thanked', 'run_named'].map((each) =>
        RunId.of(each),
      ),
    );

    expect([...read.faulted].sort()).toEqual([
      'run_named',
      'run_noted',
      'run_pushed',
    ]);
    expect([...read.awaiting]).toEqual([]);
  });

  it('faults the run a person sent back with a note, though the note is recorded on the run the work went back to, and not one sent back with none (R11-P3-49 follow-up)', async () => {
    // Code Review's run_reviewed passed the work; a person sent it back to Implementation with a note, recorded as a correction of Implementation's run_built (R11-P3-6). run_bare was sent back with no note, and run_thanked's next note was a thanks.
    const task = (run: string) => TaskId.of(`task_${run}`);
    const corrections = [
      sentBack('c1', 'run_built', {
        taskId: task('run_reviewed'),
        notePosition: 3,
      }),
      sentBack('c2', 'run_thanked_built', {
        source: 'message',
        text: 'Thanks.',
        taskId: task('run_thanked'),
        notePosition: 3,
      }).classifiedAs(NOT_A_PATTERN),
    ];
    const adapter = new CorrectedRuns(
      partial<CorrectionRepository>({
        ofRuns: async () => [],
        ofTasks: async () => corrections,
      }),
      {
        lineReturnsOf: async () => new Map(),
        lineMovesAfterDoneOf: async () => new Map(),
        personNotesAfter: async () =>
          new Map([
            ['run_reviewed', { taskId: task('run_reviewed'), position: 3 }],
            ['run_bare', { taskId: task('run_bare'), position: 3 }],
            ['run_thanked', { taskId: task('run_thanked'), position: 3 }],
          ]),
      },
    );

    const read = await adapter.correctedAmong(
      ['run_reviewed', 'run_bare', 'run_thanked'].map((each) => RunId.of(each)),
    );

    expect([...read.faulted]).toEqual(['run_reviewed']);
    expect([...read.awaiting]).toEqual([]);
    expect([...read.conflictOnly]).toEqual([]);
  });
});
