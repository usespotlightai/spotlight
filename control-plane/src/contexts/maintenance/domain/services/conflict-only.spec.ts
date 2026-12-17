import { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import {
  conflictOnlyRunsOf,
  conflictsOnlyWithBase,
  movedOnForConflictAfterDoneOf,
} from '@maintenance/domain/services/conflict-only';
import {
  concernedAs,
  type PatternNaming,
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

const AT = new Date('2027-01-10T13:13:17.022Z');

const CONFLICT: PatternNaming = {
  key: 'branch-conflicts-with-base-changelog',
  summary:
    'The agent hands off a branch that was not rebased onto its base and conflicts in CHANGELOG.md.',
  type: 'station',
  concerns: 'base-conflict',
};

const DEFECT: PatternNaming = {
  key: 'filter-capped-too',
  summary: 'The agent capped a filter the spec left uncapped.',
  type: 'codebase',
  concerns: 'change',
};

let made = 0;

const review = (run: string) =>
  Correction.noted({
    id: CorrectionId.of(`corr_${(made += 1)}`),
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    lineId: LineId.of('line_1'),
    stationId: StationId.of('station_implementation'),
    taskId: TaskId.of(`task_${run}`),
    runId: RunId.of(run),
    source: 'agent-review',
    key: `agent-review:${made}`,
    text: 'Code looks sound, but the branch conflicts with its base.',
    place: null,
    pair: null,
    reviewedHead: null,
    notePosition: null,
    author: null,
    at: AT,
  });

describe('conflictsOnlyWithBase (R11-P3-47)', () => {
  it('holds for a review whose every finding is a conflict with the base', () => {
    expect(
      conflictsOnlyWithBase(
        review('run_1').classifiedAs(patternClassification(CONFLICT)),
      ),
    ).toBe(true);
  });

  it('does not hold beside a finding in the change', () => {
    expect(
      conflictsOnlyWithBase(
        review('run_1').classifiedAs(patternClassification([CONFLICT, DEFECT])),
      ),
    ).toBe(false);
  });

  it('does not hold before grouping classifies the review, nor for a pattern that names no concern', () => {
    const { concerns: _, ...unnamed } = CONFLICT;

    expect(conflictsOnlyWithBase(review('run_1'))).toBe(false);
    expect(
      conflictsOnlyWithBase(
        review('run_1').classifiedAs(patternClassification(unnamed)),
      ),
    ).toBe(false);
  });

  it('reads what the pattern itself is about, not what the grouper said of a known one this time', () => {
    const named = patternClassification({
      ...CONFLICT,
      concerns: 'base-conflict',
    });
    const keptAsChange = concernedAs(named, () => 'change');
    const unsaid = patternClassification({ ...CONFLICT, concerns: undefined });

    expect(
      conflictsOnlyWithBase(review('run_1').classifiedAs(keptAsChange)),
    ).toBe(false);
    expect(
      conflictsOnlyWithBase(
        review('run_1').classifiedAs(
          concernedAs(unsaid, () => 'base-conflict'),
        ),
      ),
    ).toBe(true);
    expect(concernedAs({ verdict: 'none' }, () => 'change')).toEqual({
      verdict: 'none',
    });
  });

  it('does not hold for a review the base moving already explains', () => {
    const moved = review('run_1')
      .causedOutside('base-moved')
      .classifiedAs({ verdict: 'none' });

    expect(conflictsOnlyWithBase(moved)).toBe(false);
  });
});

describe('conflictOnlyRunsOf (R11-P3-47)', () => {
  it('names a run every faulting correction of which only names a conflict with the base', () => {
    const corrections = [
      review('run_conflict').classifiedAs(patternClassification(CONFLICT)),
      review('run_conflict').classifiedAs(patternClassification(CONFLICT)),
      review('run_defect').classifiedAs(patternClassification(DEFECT)),
      // A later review with a real finding makes the run's fault its own work's.
      review('run_both').classifiedAs(patternClassification(CONFLICT)),
      review('run_both').classifiedAs(
        patternClassification([CONFLICT, DEFECT]),
      ),
    ];

    expect([...conflictOnlyRunsOf(corrections)]).toEqual(['run_conflict']);
  });
});

describe('conflictOnlyRunsOf, with the line moving work back (R11-P3-49)', () => {
  it('names a run the line moved back for a conflict with its base when no correction faults it, but not one moved back for failed checks', () => {
    const returns = new Map([
      ['run_line_conflict', 'github.pull_request.conflicted'],
      ['run_checks_failed', 'github.checks.failed'],
      ['run_unnamed', null],
    ]);

    expect([...conflictOnlyRunsOf([], returns)]).toEqual(['run_line_conflict']);
  });

  it('keeps a run whose change a correction faults its own, though the line moved it back for a conflict too', () => {
    const corrections = [
      review('run_defect').classifiedAs(patternClassification(DEFECT)),
    ];

    expect([
      ...conflictOnlyRunsOf(
        corrections,
        new Map([['run_defect', 'github.pull_request.conflicted']]),
      ),
    ]).toEqual([]);
  });

  it('leaves a run whose correction waits to be classified to that correction, not conflict-only', () => {
    const awaiting = review('run_awaiting');

    expect(awaiting.awaitsClassification).toBe(true);
    expect([
      ...conflictOnlyRunsOf(
        [awaiting],
        new Map([['run_awaiting', 'github.pull_request.conflicted']]),
      ),
    ]).toEqual([]);
  });
});

describe('movedOnForConflictAfterDoneOf (R11-P1-90)', () => {
  const afterDone = new Map<string, string | null>([
    ['run_missed_conflict', 'github.pull_request.conflicted'],
    ['run_defect', 'github.pull_request.conflicted'],
    ['run_merged', 'github.pull_request.merged'],
  ]);
  const corrections = [
    review('run_defect').classifiedAs(patternClassification(DEFECT)),
  ];

  it('names a run that handed over as done when the line then moved its task on for a conflict with its base, unless a correction faults its change', () => {
    expect([...movedOnForConflictAfterDoneOf(corrections, afterDone)]).toEqual([
      'run_missed_conflict',
    ]);
  });

  it('counts such a run as sent back only for the conflict', () => {
    expect([...conflictOnlyRunsOf(corrections, new Map(), afterDone)]).toEqual([
      'run_missed_conflict',
    ]);
  });
});
