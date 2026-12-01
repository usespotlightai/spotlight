import { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import { InvalidCorrectionError } from '@maintenance/domain/exceptions/invalid-correction.error';
import { NOT_A_PATTERN } from '@maintenance/domain/value-objects/correction-classification.vo';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { CorrectionPair } from '@maintenance/domain/value-objects/correction-pair.vo';
import { CorrectionPlace } from '@maintenance/domain/value-objects/correction-place.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-11-20T10:00:00.000Z');

const noted = (over: Partial<Parameters<typeof Correction.noted>[0]> = {}) =>
  Correction.noted({
    id: CorrectionId.of('corr_1'),
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    lineId: LineId.of('line_1'),
    stationId: StationId.of('station_build'),
    taskId: TaskId.of('task_1'),
    runId: RunId.of('run_1'),
    source: 'message',
    key: 'note:3',
    text: 'Use the shared date helper, not a new one',
    place: null,
    pair: null,
    reviewedHead: null,
    notePosition: 3,
    author: UserId.of('user_1'),
    at: NOW,
    ...over,
  });

const REPOSITORY = Repository.of('acme/api');

describe('a correction', () => {
  it('says something when it comes from a person’s words', () => {
    expect(() => noted({ text: '   ' })).toThrow(InvalidCorrectionError);
    expect(() =>
      noted({ source: 'review-comment', text: null, key: 'comment:1' }),
    ).toThrow(InvalidCorrectionError);
  });

  it('pairs the agent commit with the corrected one when it is a push', () => {
    expect(() =>
      noted({ source: 'push', text: null, key: 'push:acme/api:abc1234' }),
    ).toThrow(InvalidCorrectionError);

    const push = noted({
      source: 'push',
      text: null,
      key: 'push:acme/api:bcd2345',
      pair: CorrectionPair.of({
        repository: REPOSITORY,
        before: 'abc1234',
        after: 'bcd2345',
      }),
    });

    expect(push.pair?.after).toBe('bcd2345');
  });

  it('refuses a pair of one commit', () => {
    expect(() =>
      CorrectionPair.of({
        repository: REPOSITORY,
        before: 'abc1234',
        after: 'ABC1234',
      }),
    ).toThrow(InvalidCorrectionError);
  });

  it('pairs commits only for a push or a review comment', () => {
    expect(() =>
      noted({
        pair: CorrectionPair.of({
          repository: REPOSITORY,
          before: 'abc1234',
          after: 'bcd2345',
        }),
      }),
    ).toThrow(InvalidCorrectionError);
  });

  it('pairs a review comment with the agent’s next push, from the commit the comment was on', () => {
    const comment = noted({
      source: 'review-comment',
      key: 'comment:7',
      text: 'Split this function',
      notePosition: null,
      place: CorrectionPlace.of({ repository: REPOSITORY, path: 'src/a.ts' }),
      reviewedHead: 'ABC1234',
    });

    expect(comment.reviewedHead).toBe('abc1234');
    expect(comment.uncheckable).toBe('awaiting-agent-push');
    expect(comment.answered(REPOSITORY, 'abc1234')).toBe(comment);
    expect(comment.answered(Repository.of('acme/web'), 'bcd2345')).toBe(
      comment,
    );

    const answered = comment.answered(REPOSITORY, 'bcd2345');

    expect(answered.pair).toEqual(
      CorrectionPair.of({
        repository: REPOSITORY,
        before: 'abc1234',
        after: 'bcd2345',
      }),
    );
    expect(answered.reviewedHead).toBeNull();
    expect(answered.uncheckable).toBeNull();
    expect(answered.answered(REPOSITORY, 'cde3456')).toBe(answered);
  });

  it('says why a history check cannot check it', () => {
    expect(noted().uncheckable).toBe('message');
    expect(noted().as('held').uncheckable).toBe('message');
    expect(
      noted({
        source: 'revert',
        key: 'revert:octocat',
        text: 'The change was reverted by octocat',
      }).uncheckable,
    ).toBe('revert');
    expect(
      noted({ source: 'review-comment', key: 'comment:8' }).uncheckable,
    ).toBe('unknown-reviewed-commit');
  });

  it('waits for the agent’s next push only as a review comment on a known commit', () => {
    expect(() => noted({ reviewedHead: 'abc1234' })).toThrow(
      InvalidCorrectionError,
    );
    expect(() =>
      noted({
        source: 'review-comment',
        key: 'comment:9',
        reviewedHead: 'not a commit',
      }),
    ).toThrow(InvalidCorrectionError);
  });

  it('becomes the send-back its message was written with', () => {
    const message = noted();

    expect(message.as('sent-back').source).toBe('sent-back');
    expect(message.as('sent-back').as('sent-back').source).toBe('sent-back');
    expect(() => message.as('sent-back').as('held')).toThrow(
      InvalidCorrectionError,
    );
  });

  it('is classified once', () => {
    const classified = noted().classifiedAs(NOT_A_PATTERN);

    expect(classified.classified).toBe(true);
    expect(() => classified.classifiedAs(NOT_A_PATTERN)).toThrow(
      InvalidCorrectionError,
    );
  });
});
