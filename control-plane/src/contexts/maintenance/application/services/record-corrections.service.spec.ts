import { AgentPushNotKeptError } from '@maintenance/application/errors/agent-push-not-kept.error';
import type {
  LinesPort,
  MaintainedLine,
} from '@maintenance/application/ports/lines.port';
import type { PeoplePort } from '@maintenance/application/ports/people.port';
import type { WorkPort } from '@maintenance/application/ports/work.port';
import {
  AGENT_PUSH_KEPT_WITHIN_MS,
  type AgentPush,
  type ReviewComment,
  RecordCorrections,
  type SubmittedReview,
} from '@maintenance/application/services/record-corrections.service';
import type { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { TaskGroupingRepository } from '@maintenance/domain/repositories/task-grouping.repository';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it, vi } from 'vitest';

const WORKSPACE = WorkspaceId.of('ws_1');
const TASK = TaskId.of('task_1');
const LINE = LineId.of('line_1');
const PULL_REQUEST = 'https://github.com/acme/api/pull/7';
const AT = new Date('2026-11-20T10:00:00.000Z');

const COMMENT: ReviewComment = {
  workspaceId: WORKSPACE,
  pullRequest: PULL_REQUEST,
  repository: 'acme/api',
  commentId: 300,
  body: 'Check the timeout for null first',
  path: 'src/a.ts',
  lines: { start: 9, end: 12 },
  outside: false,
  reviewedHead: 'abc1234',
  at: AT,
};

const AGENT_PUSH: AgentPush = {
  workspaceId: WORKSPACE,
  pullRequest: PULL_REQUEST,
  repository: 'acme/api',
  head: 'bcd2345',
  at: AT,
};

const REVIEW: SubmittedReview = {
  workspaceId: WORKSPACE,
  pullRequest: PULL_REQUEST,
  repository: 'acme/api',
  reviewId: 900,
  body: 'The README must list every page and endpoint',
  outside: false,
  reviewedHead: 'abc1234',
  at: AT,
};

const recording = (
  over: {
    task?: boolean;
    repositories?: readonly string[];
    pushedHead?: () => string | null;
    now?: Date;
  } = {},
) => {
  const added: Correction[] = [];
  const saved: Correction[] = [];
  const info = vi.fn();
  const service = new RecordCorrections(
    partial<WorkPort>({
      taskWithPullRequest: async () => (over.task === false ? null : TASK),
      task: async (id) => ({
        id,
        workspaceId: WORKSPACE,
        teamId: TeamId.of('team_1'),
        lineId: LINE,
        title: 'Write the README',
        pullRequests: [],
      }),
      pushedHead: async () => (over.pushedHead ?? (() => null))(),
      agentRunBefore: async () => ({
        runId: RunId.of('run_1'),
        lineId: LINE,
        stationId: StationId.of('station_1'),
      }),
    }),
    partial<PeoplePort>({}),
    partial<LinesPort>({
      line: async () =>
        partial<MaintainedLine>({
          id: LINE,
          repositories: over.repositories ?? ['acme/api'],
        }),
    }),
    partial<CorrectionRepository>({
      withKey: async (_, key) => added.find((each) => each.key === key) ?? null,
      add: async (correction) => {
        added.push(correction);
      },
      awaitingAgentPush: async () =>
        added.filter((each) => each.reviewedHead !== null),
      save: async (correction) => {
        saved.push(correction);
      },
    }),
    partial<TaskGroupingRepository>({ ofTask: async () => null }),
    { generate: () => 'correction_1' },
    { inTransaction: (work) => work() },
    partial<LoggerPort>({ info }),
    { now: () => over.now ?? AT, sleep: async () => {} },
  );

  return { service, added, saved, info };
};

describe('recording review feedback as corrections', () => {
  it('records a review comment from a person inside the repository', async () => {
    const { service, added } = recording();

    await service.commented(COMMENT);

    expect(added.map((each) => [each.source, each.key, each.text])).toEqual([
      ['review-comment', 'comment:300', COMMENT.body],
    ]);
  });

  it('records the body of a submitted review', async () => {
    const { service, added } = recording();

    await service.reviewed(REVIEW);

    expect(
      added.map((each) => [
        each.source,
        each.key,
        each.text,
        each.place?.repository.value,
        each.place?.path,
      ]),
    ).toEqual([
      ['review-comment', 'review:900', REVIEW.body, 'acme/api', null],
    ]);
  });

  it('records a review body only once when GitHub sends it again', async () => {
    const { service, added } = recording();

    await service.reviewed(REVIEW);
    await service.reviewed(REVIEW);

    expect(added).toHaveLength(1);
  });

  it('says why it left out a comment from outside the repository', async () => {
    const { service, added, info } = recording();

    await service.commented({ ...COMMENT, outside: true });

    expect(added).toEqual([]);
    expect(info).toHaveBeenCalledWith(
      expect.objectContaining({ key: 'comment:300', reason: 'outside-author' }),
      'Did not record review feedback as a correction',
    );
  });

  it('says why it left out a comment on a pull request no task opened', async () => {
    const { service, added, info } = recording({ task: false });

    await service.commented(COMMENT);

    expect(added).toEqual([]);
    expect(info).toHaveBeenCalledWith(
      expect.objectContaining({
        reason: 'no-task-on-a-line-of-the-repository',
      }),
      'Did not record review feedback as a correction',
    );
  });

  it('leaves out a review body from outside the repository', async () => {
    const { service, added, info } = recording();

    await service.reviewed({ ...REVIEW, outside: true });

    expect(added).toEqual([]);
    expect(info).toHaveBeenCalledWith(
      expect.objectContaining({ key: 'review:900', reason: 'outside-author' }),
      'Did not record review feedback as a correction',
    );
  });

  it('leaves out a review with nothing written in its body', async () => {
    const { service, added, info } = recording();

    await service.reviewed({ ...REVIEW, body: '  ' });

    expect(added).toEqual([]);
    expect(info).toHaveBeenCalledWith(
      expect.objectContaining({ reason: 'empty-review-body' }),
      'Did not record review feedback as a correction',
    );
  });

  it('pairs a review comment and a review with the agent’s next push, from the commit each was on', async () => {
    const { service, added, saved } = recording({
      pushedHead: () => 'bcd2345',
    });

    await service.commented(COMMENT);
    await service.reviewed(REVIEW);
    expect(added.map((each) => each.uncheckable)).toEqual([
      'awaiting-agent-push',
      'awaiting-agent-push',
    ]);

    await service.agentPushed(AGENT_PUSH);

    expect(
      saved.map((each) => [each.key, each.pair?.before, each.pair?.after]),
    ).toEqual([
      ['comment:300', 'abc1234', 'bcd2345'],
      ['review:900', 'abc1234', 'bcd2345'],
    ]);
  });

  it('pairs from the commit the comment names, not the agent’s last push, after a person pushed', async () => {
    const { service, saved } = recording({ pushedHead: () => 'bcd2345' });

    await service.commented({ ...COMMENT, reviewedHead: 'fed9876' });
    await service.agentPushed(AGENT_PUSH);

    expect(saved.map((each) => each.pair?.before)).toEqual(['fed9876']);
  });

  it('asks to be tried again when the agent’s push arrives before the task kept it', async () => {
    const { service, saved } = recording({
      pushedHead: () => 'abc1234',
      now: new Date(AT.getTime() + 5_000),
    });

    await service.commented(COMMENT);

    await expect(service.agentPushed(AGENT_PUSH)).rejects.toThrow(
      AgentPushNotKeptError,
    );
    expect(saved).toEqual([]);
  });

  it('leaves a push the task never kept, once it is older than a task takes to keep one', async () => {
    const { service, saved } = recording({
      pushedHead: () => 'abc1234',
      now: new Date(AT.getTime() + AGENT_PUSH_KEPT_WITHIN_MS),
    });

    await service.commented(COMMENT);
    await service.agentPushed(AGENT_PUSH);

    expect(saved).toEqual([]);
  });

  it('records a review comment it cannot pair when the agent pushed nothing yet', async () => {
    const { service, added } = recording();

    await service.commented({ ...COMMENT, reviewedHead: null });

    expect(added.map((each) => each.uncheckable)).toEqual([
      'unknown-reviewed-commit',
    ]);
  });
});
