import { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import { aFixingPattern } from '@maintenance/domain/aggregates/pattern.fake-spec';
import {
  TWIN_REASON,
  twinFoldsOf,
  twinTextOf,
} from '@maintenance/domain/services/correction-twins';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const TEST_ASK =
  'This needs a test that fails without the change. Tests should come with the change itself.';

const member = (correction: string, minute: number) => ({
  correctionId: CorrectionId.of(correction),
  taskId: TaskId.of(`task_of_${correction}`),
  stationId: StationId.of('station_build'),
  at: new Date(Date.UTC(2026, 11, 4, 21, minute)),
  by: 'person' as const,
  revert: false,
});

const watching = (key: string, ...members: [string, number][]): Pattern => {
  const [first, ...rest] = members.map(([id, minute]) => member(id, minute));
  const pattern = Pattern.ofCorrection({
    id: PatternId.of(`pattern_${key}`),
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    lineId: LineId.of('line_1'),
    key,
    summary: 'The change comes without a test',
    type: 'station',
    member: first,
    surfaces: false,
  });

  return rest.reduce((each, next) => each.joined(next, false), pattern);
};

describe('the words two corrections are compared by', () => {
  it('leaves out case, punctuation and spacing', () => {
    expect(twinTextOf('Add a test for this  change, please!')).toBe(
      twinTextOf('add a TEST for this change please'),
    );
  });

  it('keeps the code and numbers a correction names', () => {
    expect(
      twinTextOf('Use `logger` instead of `console` here please'),
    ).not.toBe(twinTextOf('Use `dayjs` instead of `moment` here please'));
    expect(
      twinTextOf('Indent this file with 2 spaces like the others'),
    ).not.toBe(twinTextOf('Indent this file with 4 spaces like the others'));
  });

  it('compares nothing too short to name a mistake', () => {
    expect(twinTextOf('nit: rename this')).toBeNull();
    expect(twinTextOf(null)).toBeNull();
  });
});

describe('folding patterns the same words were sorted into', () => {
  it('folds each later pattern into the oldest one', () => {
    const texts = new Map([
      ['c1', TEST_ASK],
      ['c2', TEST_ASK],
      ['c3', `  ${TEST_ASK.toUpperCase()} `],
    ]);

    expect(
      twinFoldsOf(
        [
          watching('missing-test-with-change', ['c2', 2]),
          watching('change-without-test', ['c1', 1]),
          watching('tests-left-out-of-change', ['c3', 3]),
        ],
        texts,
      ),
    ).toEqual([
      {
        key: 'missing-test-with-change',
        into: 'change-without-test',
        why: TWIN_REASON,
      },
      {
        key: 'tests-left-out-of-change',
        into: 'change-without-test',
        why: TWIN_REASON,
      },
    ]);
  });

  it('pairs a correction naming two mistakes with its twin by the one key they differ in', () => {
    const texts = new Map([
      ['c1', TEST_ASK],
      ['c2', TEST_ASK],
    ]);

    expect(
      twinFoldsOf(
        [
          watching('change-without-test', ['c1', 1]),
          watching('missing-tests-for-change', ['c2', 2]),
          watching('unupdated-test-fixture', ['c1', 1], ['c2', 2]),
        ],
        texts,
      ),
    ).toEqual([
      {
        key: 'missing-tests-for-change',
        into: 'change-without-test',
        why: TWIN_REASON,
      },
    ]);
  });

  it('keeps apart corrections that say different things', () => {
    const texts = new Map([
      ['c1', TEST_ASK],
      ['c2', 'Update RUNBOOK.md and README.md for the new endpoint as well.'],
    ]);

    expect(
      twinFoldsOf(
        [
          watching('change-without-test', ['c1', 1]),
          watching('docs-not-updated', ['c2', 2]),
        ],
        texts,
      ),
    ).toEqual([]);
  });

  it('folds nothing when one twin names a second mistake besides the pattern both share', () => {
    const texts = new Map([
      ['c1', TEST_ASK],
      ['c2', TEST_ASK],
    ]);

    expect(
      twinFoldsOf(
        [
          watching('change-without-test', ['c1', 1], ['c2', 2]),
          watching('branch-conflicts', ['c2', 2]),
        ],
        texts,
      ),
    ).toEqual([]);
  });

  it('keeps apart twins when one names two mistakes the other does not', () => {
    const texts = new Map([
      ['c1', TEST_ASK],
      ['c2', TEST_ASK],
    ]);

    expect(
      twinFoldsOf(
        [
          watching('change-without-test', ['c1', 1]),
          watching('missing-test', ['c2', 2]),
          watching('branch-conflicts', ['c2', 2]),
        ],
        texts,
      ),
    ).toEqual([]);
  });

  it('keeps apart short corrections that read alike', () => {
    const texts = new Map([
      ['c1', 'Please fix this.'],
      ['c2', 'Please fix this.'],
    ]);

    expect(
      twinFoldsOf(
        [watching('null-check', ['c1', 1]), watching('typo', ['c2', 2])],
        texts,
      ),
    ).toEqual([]);
  });

  it('folds a watching twin into a pattern already being fixed', () => {
    const fixing = aFixingPattern('fixing', new Date(Date.UTC(2026, 11, 4)));
    const texts = new Map([
      ['fixing_1', TEST_ASK],
      ['c2', TEST_ASK],
    ]);

    expect(
      twinFoldsOf([fixing, watching('change-without-test', ['c2', 2])], texts),
    ).toEqual([
      { key: 'change-without-test', into: fixing.key, why: TWIN_REASON },
    ]);
  });

  it('folds into what absorption keeps, so every fold names the same pattern', () => {
    const at = new Date(Date.UTC(2026, 11, 3));
    const texts = new Map([
      ['old', TEST_ASK],
      ['one_1', TEST_ASK],
      ['two_1', `${TEST_ASK}!`],
    ]);
    const one = aFixingPattern('one', new Date(Date.UTC(2026, 11, 5)));

    expect(
      twinFoldsOf(
        [
          Pattern.ofCorrection({
            id: PatternId.of('pattern_old'),
            workspaceId: WorkspaceId.of('ws_1'),
            teamId: TeamId.of('team_1'),
            lineId: LineId.of('line_1'),
            key: 'old-watching',
            summary: 'The change comes without a test',
            type: 'station',
            member: { ...member('old', 0), at },
            surfaces: false,
          }),
          one,
          watching('newer', ['two_1', 9]),
        ],
        texts,
      ),
    ).toEqual([
      { key: 'old-watching', into: one.key, why: TWIN_REASON },
      { key: 'newer', into: one.key, why: TWIN_REASON },
    ]);
  });

  it('folds nothing when neither twin can take the other in', () => {
    const at = new Date(Date.UTC(2026, 11, 4));
    const texts = new Map([
      ['one_1', TEST_ASK],
      ['two_1', TEST_ASK],
    ]);

    expect(
      twinFoldsOf(
        [aFixingPattern('one', at), aFixingPattern('two', at)],
        texts,
      ),
    ).toEqual([]);
  });
});
