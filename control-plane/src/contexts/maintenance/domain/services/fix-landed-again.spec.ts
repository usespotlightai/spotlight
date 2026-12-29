import { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import { aFixingPattern } from '@maintenance/domain/aggregates/pattern.fake-spec';
import { fixLandedAgainOf } from '@maintenance/domain/services/fix-landed-again';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import {
  revertKeyOf,
  revertTextOf,
} from '@maintenance/domain/value-objects/correction-revert';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { describe, expect, it } from 'vitest';

const FIXED_AT = new Date('2026-12-01T10:00:00.000Z');
const LANDED_AT = new Date('2026-12-03T10:00:00.000Z');

const urlOf = (number: number) =>
  PullRequestUrl.of(`https://github.com/acme/api/pull/${number}`);

const mergedAt = (number: number, at: Date) => ({
  url: urlOf(number),
  merged: true,
  closed: true,
  mergedAt: at,
});

const fixing = aFixingPattern('pattern_1', LANDED_AT);

const revertOf = (fix: number, by: number): Correction =>
  Correction.rehydrate({
    id: CorrectionId.of(`corr_${by}`),
    workspaceId: fixing.workspaceId,
    teamId: fixing.teamId,
    lineId: fixing.lineId,
    stationId: fixing.mainStation,
    taskId: TaskId.of('fix_pattern_1'),
    runId: RunId.of('run_1'),
    source: 'revert',
    key: revertKeyOf(urlOf(by)),
    text: revertTextOf({ by: urlOf(by), reason: 'It hides slow tests.' }),
    reverted: urlOf(fix),
    place: null,
    pair: null,
    reviewedHead: null,
    notePosition: null,
    author: null,
    at: FIXED_AT,
    classification: null,
    outside: null,
    retraction: null,
    restoration: null,
    version: 1,
  });

const MERGED = [mergedAt(155, FIXED_AT), mergedAt(170, LANDED_AT)];

describe('fixLandedAgainOf', () => {
  it('names the revert and the pull request that landed the fix again', () => {
    expect(
      fixLandedAgainOf(fixing, [revertOf(155, 162)], MERGED),
    ).toMatchObject({
      revert: {
        by: urlOf(162),
        fix: urlOf(155),
        reason: 'It hides slow tests.',
      },
      pullRequest: urlOf(170),
    });
  });

  it('names the last merge after the reverted fix, though the fix counts from another moment', () => {
    const later = aFixingPattern(
      'pattern_1',
      new Date(LANDED_AT.getTime() + 60_000),
    );

    expect(
      fixLandedAgainOf(
        later,
        [revertOf(155, 162)],
        [...MERGED, mergedAt(150, new Date(FIXED_AT.getTime() - 60_000))],
      )?.pullRequest,
    ).toEqual(urlOf(170));
  });

  it('names the revert of the later fix, whichever was recorded last, and none that the team took back', () => {
    const landedAt = new Date(LANDED_AT.getTime() + 60_000);
    const merged = [...MERGED, mergedAt(180, landedAt)];
    const again = aFixingPattern('pattern_1', landedAt);

    expect(
      fixLandedAgainOf(again, [revertOf(170, 171), revertOf(155, 162)], merged),
    ).toMatchObject({
      revert: { by: urlOf(171), fix: urlOf(170) },
      pullRequest: urlOf(180),
    });
    expect(
      fixLandedAgainOf(
        fixing,
        [revertOf(155, 162).retractedBy(null, LANDED_AT)],
        MERGED,
      ),
    ).toBeNull();
  });

  it('is null without a revert, for the reverted fix itself, and while the pattern is not fixed', () => {
    expect(fixLandedAgainOf(fixing, [], MERGED)).toBeNull();
    expect(fixLandedAgainOf(fixing, [revertOf(170, 171)], MERGED)).toBeNull();
    expect(
      fixLandedAgainOf(
        fixing.fixReverted(
          { by: urlOf(171), reason: null, fix: urlOf(170) },
          new Date(LANDED_AT.getTime() + 60_000),
        ),
        [revertOf(155, 162)],
        MERGED,
      ),
    ).toBeNull();
  });
});
