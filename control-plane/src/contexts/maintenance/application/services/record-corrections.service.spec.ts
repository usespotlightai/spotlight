import { AgentPushNotKeptError } from '@maintenance/application/errors/agent-push-not-kept.error';
import type { CorrectionsWithoutRunPort } from '@maintenance/application/ports/corrections-without-run.port';
import type {
  LinesPort,
  MaintainedLine,
} from '@maintenance/application/ports/lines.port';
import type {
  PeoplePort,
  TeamViewer,
} from '@maintenance/application/ports/people.port';
import type {
  PersonNote,
  ProducingRun,
  WorkPort,
} from '@maintenance/application/ports/work.port';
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
import type { AnsweredStop } from '@maintenance/domain/services/outside-cause';
import type { CorrectionWithoutRun } from '@maintenance/domain/value-objects/correction-without-run';
import type { RunTrigger } from '@maintenance/domain/value-objects/run-trigger';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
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
  approves: false,
  outside: false,
  reviewedHead: 'abc1234',
  at: AT,
};

const IMPLEMENTATION = StationId.of('implementation');
const CODE_REVIEW = StationId.of('code-review');
const REVIEWING_RUN = RunId.of('run_review');

const run = (
  id: string,
  stationId: StationId,
  minutesBefore: number,
  commits: { started: string; ended: string; changed?: readonly string[] },
): ProducingRun => ({
  runId: RunId.of(id),
  lineId: LINE,
  stationId,
  orderedAt: new Date(AT.getTime() - minutesBefore * 60_000),
  heads: [{ folder: 'api', started: commits.started, ended: commits.ended }],
  changed: commits.changed ?? [],
  pullRequestWrites: [],
});

const SPEC_RUN = run('run_spec', StationId.of('spec'), 50, {
  started: 'aaa0000',
  ended: 'aaa1111',
  changed: ['api/SPEC.md'],
});

const BUILD_RUN = run('run_build', IMPLEMENTATION, 40, {
  started: 'aaa1111',
  ended: 'abc1234',
  changed: ['api/src/a.ts', 'api/CHANGELOG.md'],
});

const REVIEW_RUN = run('run_review', CODE_REVIEW, 30, {
  started: 'abc1234',
  ended: 'abc1234',
});

const LATER_BUILD_RUN = run('run_build_again', IMPLEMENTATION, 20, {
  started: 'abc1234',
  ended: 'bcd2345',
  changed: ['api/src/b.ts'],
});

const RUNS = [SPEC_RUN, BUILD_RUN, REVIEW_RUN, LATER_BUILD_RUN];

const recording = (
  over: {
    task?: boolean;
    repositories?: readonly string[];
    pushedHead?: () => string | null;
    now?: Date;
    trigger?: RunTrigger;
    handoverNote?: string | null;
    note?: PersonNote | null;
    said?: PersonNote | null;
    saidWhenHeld?: PersonNote | null;
    runs?: readonly ProducingRun[];
    runBefore?: StationId;
    noRunBefore?: boolean;
    stationGone?: () => boolean;
    stopAnswered?: AnsweredStop | null;
    merges?: ReadonlyMap<string, Date>;
  } = {},
) => {
  const added: Correction[] = [];
  const saved: Correction[] = [];
  const queued: string[] = [];
  const info = vi.fn();
  const warn = vi.fn();
  const withoutRun: CorrectionWithoutRun[] = [];
  const readLater: string[] = [];
  const service = new RecordCorrections(
    partial<WorkPort>({
      taskWithPullRequest: async () => (over.task === false ? null : TASK),
      task: async (id) => ({
        id,
        workspaceId: WORKSPACE,
        teamId: TeamId.of('team_1'),
        lineId: LINE,
        title: 'Write the README',
        finishedAt: null,
        pullRequests: [{ url: PULL_REQUEST, merged: false, closed: false }],
      }),
      pushedHead: async () => (over.pushedHead ?? (() => null))(),
      message: async () => over.note ?? null,
      saidWith: async () => over.said ?? null,
      personNoteAt: async () => over.saidWhenHeld ?? null,
      producingRuns: async () => [...(over.runs ?? [])],
      stopAnswered: async () => over.stopAnswered ?? null,
      agentRunBefore: async () =>
        over.noRunBefore === true
          ? null
          : {
              runId: RunId.of('run_1'),
              lineId: over.stationGone?.() === true ? null : LINE,
              stationId: over.runBefore ?? StationId.of('station_1'),
            },
      triggersOf: async (runIds) =>
        new Map(
          runIds
            .filter((each) => each.equals(REVIEWING_RUN))
            .map((each) => [
              each.value,
              over.trigger ?? {
                kind: 'hand-over',
                runId: RunId.of('run_built'),
                stationId: IMPLEMENTATION,
              },
            ]),
        ),
      handoverNotes: async (runIds) =>
        over.handoverNote === null
          ? []
          : runIds.map((runId) => ({
              runId,
              position: 4,
              text:
                over.handoverNote ??
                'medium: the endpoint has no tests, though SPEC.md asks for them',
              at: AT,
            })),
    }),
    partial<PeoplePort>({
      viewerOf: async () => partial<TeamViewer>({}),
    }),
    partial<LinesPort>({
      line: async () =>
        partial<MaintainedLine>({
          id: LINE,
          repositories: over.repositories ?? ['acme/api'],
          stations: [
            {
              id: StationId.of('spec'),
              name: 'Spec',
              prompt: null,
              delivers: 'itself' as const,
              deliveryNote: null,
            },
            {
              id: IMPLEMENTATION,
              name: 'Implementation',
              prompt: null,
              delivers: 'itself' as const,
              deliveryNote: null,
            },
            {
              id: CODE_REVIEW,
              name: 'Code Review',
              prompt: null,
              delivers: 'itself' as const,
              deliveryNote: null,
            },
          ],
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
      attributeAgain: async (ids) => {
        queued.push(...ids.map((each) => each.value));
      },
      readCauseLater: async (id) => {
        readLater.push(id.value);
      },
    }),
    partial<CorrectionsWithoutRunPort>({
      add: async (said) => {
        withoutRun.push(said);
      },
      remove: async (of) => {
        const key = 'key' in of ? of.key : undefined;
        const kept = withoutRun.filter((each) => each.key !== key);
        withoutRun.splice(0, withoutRun.length, ...kept);
      },
    }),
    partial<TaskGroupingRepository>({ ofTaskLocked: async () => null }),
    { generate: () => 'correction_1' },
    { inTransaction: (work) => work() },
    partial<LoggerPort>({ info, warn }),
    { now: () => over.now ?? AT, sleep: async () => {} },
    { mergedAt: async () => over.merges ?? new Map<string, Date>() },
  );

  return { service, added, saved, queued, readLater, info, warn, withoutRun };
};

describe('recording review feedback as corrections', () => {
  it('records a review comment from a person inside the repository', async () => {
    const { service, added } = recording();

    await service.commented(COMMENT);

    expect(added.map((each) => [each.source, each.key, each.text])).toEqual([
      ['review-comment', 'comment:300', COMMENT.body],
    ]);
  });

  it('records a revert of the task’s change with the reason the revert gives, so the grouper can judge it', async () => {
    const { service, added } = recording();
    const revert = {
      workspaceId: WORKSPACE,
      pullRequest: PULL_REQUEST,
      repository: 'acme/api',
      revertedBy: 'https://github.com/acme/api/pull/9',
      at: AT,
    };

    await service.reverted({
      ...revert,
      reason: 'It hides slow tests instead of fixing them.',
    });
    await service.reverted({ ...revert, reason: null });

    expect(added.map((each) => [each.source, each.key, each.text])).toEqual([
      [
        'revert',
        'revert:https://github.com/acme/api/pull/9',
        'The change was reverted by https://github.com/acme/api/pull/9. The reason: It hides slow tests instead of fixing them.',
      ],
    ]);
    expect(added[0]?.revert).toEqual({
      by: PullRequestUrl.of('https://github.com/acme/api/pull/9'),
      reason: 'It hides slow tests instead of fixing them.',
      fix: PullRequestUrl.of(PULL_REQUEST),
    });
  });

  it('dates a revert no later than it was made, though Spotlight first hears of it at a much later update of the reverted pull request', async () => {
    const by = 'https://github.com/acme/api/pull/9';
    const made = new Date(AT.getTime() - 60_000);
    const datedWhenHeardAt = async (at: Date) => {
      const { service, added } = recording({ merges: new Map([[by, made]]) });

      await service.reverted({
        workspaceId: WORKSPACE,
        pullRequest: PULL_REQUEST,
        repository: 'acme/api',
        revertedBy: by,
        reason: null,
        at,
      });

      return added[0]?.at;
    };

    expect(await datedWhenHeardAt(AT)).toEqual(made);
    // The reverted pull request was last updated before the revert merged, as is usual.
    const updated = new Date(made.getTime() - 60_000);
    expect(await datedWhenHeardAt(updated)).toEqual(updated);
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

  it('queues a person’s review for its cause by commit order, as an agent review’s, since the base may have moved under the run’s push (R11-P3-30)', async () => {
    const { service, added, readLater } = recording();

    await service.reviewed(REVIEW);
    await service.commented(COMMENT);

    expect(readLater).toEqual(added.map((each) => each.id.value));
    expect(readLater).toHaveLength(2);
  });

  it('records a review body only once when GitHub sends it again', async () => {
    const { service, added } = recording();

    await service.reviewed(REVIEW);
    await service.reviewed(REVIEW);

    expect(added).toHaveLength(1);
  });

  it('gives a review comment to the run that last changed its file up to the commit reviewed, not the run it was said during (R8-22)', async () => {
    const { service, added } = recording({ runs: RUNS });

    await service.commented(COMMENT);
    await service.commented({
      ...COMMENT,
      commentId: 301,
      path: 'SPEC.md',
      lines: null,
    });

    expect(
      added.map((each) => [each.key, each.runId.value, each.stationId.value]),
    ).toEqual([
      ['comment:300', 'run_build', 'implementation'],
      ['comment:301', 'run_spec', 'spec'],
    ]);
  });

  it('gives a review of the whole pull request to the last run that committed to it (R8-22)', async () => {
    const { service, added } = recording({ runs: RUNS });

    await service.reviewed({ ...REVIEW, reviewedHead: null });

    expect(added.map((each) => each.runId.value)).toEqual(['run_build_again']);
  });

  it('keeps review feedback with the run it was said during when no run committed (R8-22)', async () => {
    const { service, added } = recording({ runs: [REVIEW_RUN] });

    await service.commented(COMMENT);

    expect(added.map((each) => each.runId.value)).toEqual(['run_1']);
  });

  it('gives a review to the run that made the reviewed commit, though GitHub stamped it before every run (R11-P3-3)', async () => {
    const { service, added, withoutRun } = recording({
      runs: RUNS,
      noRunBefore: true,
    });

    await service.reviewed({
      ...REVIEW,
      at: new Date(AT.getTime() - 24 * 60 * 60_000),
    });

    expect(added.map((each) => each.runId.value)).toEqual(['run_build']);
    expect(withoutRun).toEqual([]);
  });

  it('keeps a review no run could take, with why, and says so (R11-P3-3)', async () => {
    const { service, added, withoutRun, warn } = recording({
      runs: RUNS,
      noRunBefore: true,
    });

    await service.reviewed({
      ...REVIEW,
      reviewedHead: 'fff9999',
      at: new Date(AT.getTime() - 24 * 60 * 60_000),
    });

    expect(added).toEqual([]);
    expect(
      withoutRun.map((each) => [each.key, each.reason, each.reviewedHead]),
    ).toEqual([['review:900', 'unknown-commit', 'fff9999']]);
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ reason: 'unknown-commit' }),
      'Kept a correction no run could take',
    );
  });

  it('drops the kept review once a run that made its commit takes it (R11-P3-3)', async () => {
    const { service, added, withoutRun } = recording({
      runs: [],
      noRunBefore: true,
    });

    await service.reviewed(REVIEW);
    expect(withoutRun.map((each) => each.reason)).toEqual(['unknown-commit']);

    const retried = recording({ runs: RUNS, noRunBefore: true });
    retried.withoutRun.push(...withoutRun);
    await retried.service.reviewed(REVIEW);

    expect(added).toEqual([]);
    expect(retried.added.map((each) => each.runId.value)).toEqual([
      'run_build',
    ]);
    expect(retried.withoutRun).toEqual([]);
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

  it('leaves out an approving review, whatever its body says', async () => {
    const { service, added, info } = recording();

    await service.reviewed({ ...REVIEW, body: 'Looks good.', approves: true });

    expect(added).toEqual([]);
    expect(info).toHaveBeenCalledWith(
      expect.objectContaining({ key: 'review:900', reason: 'approval' }),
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

describe('recording what a reviewing agent sent back as a correction', () => {
  const SENT_BACK = {
    taskId: TASK,
    runId: REVIEWING_RUN,
    from: CODE_REVIEW,
    to: IMPLEMENTATION,
    at: AT,
  };

  it('records the note of a station that sends work back to the station whose run it reviewed', async () => {
    const { service, added } = recording();

    await service.passed(SENT_BACK);

    expect(
      added.map((each) => [
        each.source,
        each.key,
        each.text,
        each.runId.value,
        each.stationId.value,
        each.author,
        each.notePosition,
      ]),
    ).toEqual([
      [
        'agent-review',
        'agent-review:run_review',
        'medium: the endpoint has no tests, though SPEC.md asks for them',
        'run_built',
        'implementation',
        null,
        4,
      ],
    ]);
  });

  describe('a send-back for a conflict with the base (R11-P3-6)', () => {
    const BUILT = run('run_built', IMPLEMENTATION, 40, {
      started: 'aaa1111',
      ended: 'abc1234',
    });

    it('is recorded without asking GitHub, as the station’s until commit order is read, and queued to be read (R11-P3-13)', async () => {
      const { service, added, readLater } = recording({ runs: [BUILT] });

      await service.passed(SENT_BACK);

      // An agent's review counts against its run once grouping finds a mistake in it.
      expect(
        added.map((each) => [
          each.outside,
          each.awaitsClassification,
          each.classified,
        ]),
      ).toEqual([[null, true, false]]);
      expect(readLater).toEqual(added.map((each) => each.id.value));
    });
  });

  it('records a send-back only once when the event comes again', async () => {
    const { service, added } = recording();

    await service.passed(SENT_BACK);
    await service.passed(SENT_BACK);

    expect(added).toHaveLength(1);
  });

  it('leaves out a pass forward along the line', async () => {
    const { service, added } = recording({
      trigger: {
        kind: 'hand-over',
        runId: RunId.of('run_reviewed'),
        stationId: CODE_REVIEW,
      },
    });

    await service.passed({
      ...SENT_BACK,
      from: IMPLEMENTATION,
      to: CODE_REVIEW,
    });

    expect(added).toEqual([]);
  });

  it('leaves out a send-back of a run ordered on a request, such as a pull request comment, that it relays', async () => {
    const { service, added } = recording({ trigger: { kind: 'request' } });

    await service.passed(SENT_BACK);

    expect(added).toEqual([]);
  });

  it('leaves out a send-back of a run whose start is unknown', async () => {
    const { service, added } = recording();

    await service.passed({ ...SENT_BACK, runId: RunId.of('run_unknown') });

    expect(added).toEqual([]);
  });

  it('leaves out a send-back to a station that did not make the reviewed work', async () => {
    const { service, added } = recording();

    await service.passed({ ...SENT_BACK, to: StationId.of('spec') });

    expect(added).toEqual([]);
  });

  it('leaves out a send-back with no note', async () => {
    const { service, added } = recording({ handoverNote: '  ' });

    await service.passed(SENT_BACK);

    expect(added).toEqual([]);
  });
});

describe('recording what a person writes on a task as a correction', () => {
  const NOTE: PersonNote = {
    position: 3,
    voice: 'person',
    author: UserId.of('user_1'),
    text: 'Write it as the glossary says: run, not job',
    at: AT,
    movedTo: null,
  };

  it('keeps a message about the run of a deleted station as one no run can take', async () => {
    const { service, added, withoutRun, warn } = recording({
      note: NOTE,
      stationGone: () => true,
    });

    await service.noted(TASK, NOTE.position, 'message');

    expect(added).toEqual([]);
    expect(withoutRun.map((each) => [each.key, each.reason])).toEqual([
      ['note:3', 'station-deleted'],
    ]);
    expect(warn).toHaveBeenCalledOnce();
  });

  it('gives a review to no earlier run when the station of the run that wrote the code is deleted', async () => {
    const { service, added, withoutRun } = recording({
      runs: [SPEC_RUN, { ...BUILD_RUN, lineId: null }, REVIEW_RUN],
    });

    await service.reviewed(REVIEW);

    expect(added).toEqual([]);
    expect(withoutRun.map((each) => each.reason)).toEqual(['station-deleted']);
  });

  it('counts a message once, though its station is deleted before Spotlight hears it again', async () => {
    let gone = false;
    const { service, added, withoutRun, warn } = recording({
      note: NOTE,
      stationGone: () => gone,
    });

    await service.noted(TASK, NOTE.position, 'message');
    gone = true;
    await service.noted(TASK, NOTE.position, 'message');

    expect(added).toHaveLength(1);
    expect(withoutRun).toEqual([]);
    expect(warn).not.toHaveBeenCalled();
  });

  it.each(['message', 'answered'])(
    'records a %s, so the classifier decides whether it corrects the agent (R8-7)',
    async (kind) => {
      const { service, added } = recording({ note: NOTE });

      await service.noted(TASK, 3, kind);

      expect(added.map((each) => [each.key, each.text])).toEqual([
        ['note:3', NOTE.text],
      ]);
    },
  );

  it.each(['infrastructure', 'setup'] as const)(
    'keeps an answer to a run that stopped in its %s out of what corrects the station (R11-P3-7)',
    async (stop) => {
      const { service, added } = recording({
        note: { ...NOTE, text: 'The limit has reset; try again.' },
        stopAnswered: stop,
      });

      await service.noted(TASK, 3, 'answered');

      expect(
        added.map((each) => [each.outside, each.faultsItsRun, each.classified]),
      ).toEqual([['infrastructure-stop', false, true]]);
    },
  );

  it('still records an answer to a run that failed in its own work, for the classifier (R11-P3-7)', async () => {
    const { service, added } = recording({
      note: NOTE,
      stopAnswered: 'work',
    });

    await service.noted(TASK, 3, 'answered');

    expect(added.map((each) => [each.outside, each.classified])).toEqual([
      [null, false],
    ]);
  });

  it.each([
    ['message', 'Try again.'],
    ['message', 'Limit’s back, continue.'],
    ['answered', 'Ok, re-run it please'],
  ])(
    'keeps a %s that only asks the run to try again out of what corrects the station, whatever stopped it (R11-P3-18)',
    async (kind, text) => {
      const { service, added } = recording({
        note: { ...NOTE, text },
        stopAnswered: kind === 'answered' ? 'work' : null,
      });

      await service.noted(TASK, 3, kind);

      expect(
        added.map((each) => [each.outside, each.faultsItsRun, each.classified]),
      ).toEqual([['retry', false, true]]);
    },
  );

  it('still records a retry that says what to change, for the classifier (R11-P3-18)', async () => {
    const { service, added } = recording({
      note: { ...NOTE, text: 'Try again, and add a CHANGELOG line.' },
    });

    await service.noted(TASK, 3, 'message');

    expect(added.map((each) => [each.outside, each.classified])).toEqual([
      [null, false],
    ]);
  });

  it('leaves out a note of any other kind', async () => {
    const { service, added } = recording({ note: NOTE });

    await service.noted(TASK, 3, 'passed');

    expect(added).toEqual([]);
  });
});

describe('recording a person’s send-back as a correction (DOP-31)', () => {
  const PERSON = UserId.of('user_1');
  const REASON: PersonNote = {
    position: 6,
    voice: 'person',
    author: PERSON,
    text: 'RUNBOOK still describes the old endpoint, update it',
    at: AT,
    movedTo: null,
  };
  const sentBack = (notePosition: number | null, action = 'sent-back') => ({
    taskId: TASK,
    action,
    by: PERSON,
    at: AT,
    notePosition,
  });

  it('records the reason given with a move once, as said by the person who moved it', async () => {
    const { service, added } = recording({ said: REASON });

    await service.actedOn(sentBack(6));
    await service.actedOn(sentBack(6));

    expect(
      added.map((each) => [
        each.source,
        each.key,
        each.text,
        each.author,
        each.notePosition,
      ]),
    ).toEqual([['sent-back', 'note:6', REASON.text, PERSON, 6]]);
  });

  it('records a send-back by message once, as a send-back, whichever event comes first', async () => {
    const said = { ...REASON, position: 3 };
    const first = recording({ note: said, said });

    await first.service.noted(TASK, 3, 'message');
    await first.service.actedOn(sentBack(3));

    expect(first.added.map((each) => each.key)).toEqual(['note:3']);
    expect(first.saved.map((each) => each.source)).toEqual(['sent-back']);
    // A message that became a send-back is read for its cause by commit order too (R11-P3-30).
    expect(first.readLater).toEqual(first.saved.map((each) => each.id.value));

    const second = recording({ note: said, said });

    await second.service.actedOn(sentBack(3));
    await second.service.noted(TASK, 3, 'message');

    expect(second.added.map((each) => [each.key, each.source])).toEqual([
      ['note:3', 'sent-back'],
    ]);
  });

  it.each(['the message', 'the send-back'])(
    'keeps a message that only asks to try again out of what corrects the station when it sends the work back, also when Spotlight hears of %s first (R11-P3-18)',
    async (first) => {
      const said = {
        ...REASON,
        position: 3,
        text: 'The limit has reset; try again.',
      };
      const { service, added, saved } = recording({ note: said, said });

      if (first === 'the message') {
        await service.noted(TASK, 3, 'message');
        await service.actedOn(sentBack(3));
      } else {
        await service.actedOn(sentBack(3));
        await service.noted(TASK, 3, 'message');
      }

      expect(
        [...added, ...saved]
          .slice(-1)
          .map((each) => [each.source, each.outside, each.faultsItsRun]),
      ).toEqual([['sent-back', 'retry', false]]);
    },
  );

  it.each([
    ['Try again', 'retry', false],
    ['The limit has reset; try again.', 'retry', false],
    ['Try again, and add a CHANGELOG line.', null, true],
  ] as const)(
    'counts the reason given with a move back or a hold against the run unless it only asks to try again: “%s” (R11-P3-18)',
    async (text, outside, faults) => {
      const moved = recording({
        said: { ...REASON, text, movedTo: IMPLEMENTATION },
      });
      const held = recording({ saidWhenHeld: { ...REASON, text } });

      await moved.service.actedOn(sentBack(6));
      await held.service.held(TASK, PERSON, AT);

      expect(
        [...moved.added, ...held.added].map((each) => [
          each.source,
          each.outside,
          each.faultsItsRun,
        ]),
      ).toEqual([
        ['sent-back', outside, faults],
        ['held', outside, faults],
      ]);
    },
  );

  it('records nothing for a send-back without a reason', async () => {
    const { service, added } = recording({ said: null });

    await service.actedOn(sentBack(6));

    expect(added).toEqual([]);
  });

  it('records nothing for an approval or a plain answer, whatever note it wrote (R8-9)', async () => {
    const { service, added } = recording({ said: REASON });

    await service.actedOn(sentBack(6, 'approved'));
    await service.actedOn(sentBack(6, 'answered'));

    expect(added).toEqual([]);
  });
});

describe('giving a person’s send-back to the station that made the work (DOP-70)', () => {
  const PERSON = UserId.of('user_1');
  const REASON: PersonNote = {
    position: 6,
    voice: 'person',
    author: PERSON,
    text: 'RUNBOOK still describes the old endpoint, update it',
    at: AT,
    movedTo: IMPLEMENTATION,
  };
  const movedBack = { taskId: TASK, action: 'sent-back', by: PERSON, at: AT };
  const attributed = (corrections: readonly Correction[]) =>
    corrections.map((each) => [each.runId.value, each.stationId.value]);

  it('gives a send-back from Code Review to the last Implementation run before it', async () => {
    const { service, added } = recording({ said: REASON, runs: RUNS });

    await service.actedOn({ ...movedBack, notePosition: 6 });

    expect(attributed(added)).toEqual([['run_build_again', 'implementation']]);
  });

  it('gives a send-back several stations up the line to that station’s run', async () => {
    const { service, added } = recording({
      said: { ...REASON, movedTo: StationId.of('spec') },
      runs: RUNS,
    });

    await service.actedOn({ ...movedBack, notePosition: 6 });

    expect(attributed(added)).toEqual([['run_spec', 'spec']]);
  });

  it('gives a send-back to the reviewing station its own review run, when the review is what was wrong', async () => {
    const { service, added } = recording({
      said: { ...REASON, movedTo: CODE_REVIEW },
      runs: RUNS,
    });

    await service.actedOn({ ...movedBack, notePosition: 6 });

    expect(attributed(added)).toEqual([['run_review', 'code-review']]);
  });

  it('keeps a send-back to a station that never ran with the run before it', async () => {
    const { service, added } = recording({ said: REASON, runs: [REVIEW_RUN] });

    await service.actedOn({ ...movedBack, notePosition: 6 });

    expect(attributed(added)).toEqual([['run_1', 'station_1']]);
  });

  describe('words said at a review station that its run passed back', () => {
    const WORDS: PersonNote = { ...REASON, position: 3, movedTo: null };
    const PASSED_BACK = {
      taskId: TASK,
      runId: REVIEWING_RUN,
      from: CODE_REVIEW,
      to: IMPLEMENTATION,
      at: new Date(AT.getTime() + 5 * 60_000),
    };
    const saidThere = async (trigger: RunTrigger, runBefore = CODE_REVIEW) => {
      const recorded = recording({
        note: WORDS,
        said: WORDS,
        runs: RUNS,
        trigger,
        runBefore,
      });

      await recorded.service.noted(TASK, 3, 'message');
      await recorded.service.actedOn({ ...movedBack, notePosition: 3 });

      return recorded;
    };

    it('moves the correction to the run of the station it was passed back to, and queues its patterns to follow', async () => {
      const { service, added, saved, queued } = await saidThere({
        kind: 'said',
        notePosition: 3,
      });

      await service.passed(PASSED_BACK);

      expect(added.map((each) => each.key)).toEqual(['note:3']);
      expect(attributed(saved.slice(-1))).toEqual([
        ['run_build_again', 'implementation'],
      ]);
      expect(queued).toEqual(['correction_1']);
    });

    it('leaves words the station passed forward where they were said', async () => {
      const { service, saved, queued } = await saidThere({
        kind: 'said',
        notePosition: 3,
      });

      await service.passed({
        ...PASSED_BACK,
        from: IMPLEMENTATION,
        to: CODE_REVIEW,
      });

      expect(attributed(saved)).toEqual([['run_1', 'code-review']]);
      expect(queued).toEqual([]);
    });

    it('leaves a correction already given to another station', async () => {
      const { service, saved, queued } = await saidThere(
        { kind: 'said', notePosition: 3 },
        IMPLEMENTATION,
      );

      await service.passed(PASSED_BACK);

      expect(attributed(saved)).toEqual([['run_1', 'implementation']]);
      expect(queued).toEqual([]);
    });
  });
});
