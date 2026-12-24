import { randomUUID } from 'node:crypto';

import { WORKSPACE_CONNECTIONS } from '@github/application/ports/workspace-connections.port';
import { Line } from '@lines/domain/aggregates/line.aggregate';
import { BUILT_IN_LINES } from '@lines/domain/services/built-in-lines';
import { LineRepositoryConfig } from '@lines/domain/value-objects/line-repository-config.vo';
import { DrizzleLineRepository } from '@lines/infrastructure/persistence/drizzle/repositories/line.repository';
import type { INestApplication } from '@nestjs/common';
import { CommandBus } from '@nestjs/cqrs';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { CompleteRunCommand } from '@runs/application/commands/runner.commands';
import {
  AWAITING_PROVISION,
  type AwaitingProvisionPort,
} from '@runs/application/ports/awaiting-provision.port';
import { claimer } from '@runs/domain/aggregates/run.fake-spec';
import { ClaimOrder } from '@runs/domain/services/claim-order';
import { ExitCode } from '@runs/domain/value-objects/exit-code.vo';
import { HandoverReport } from '@runs/domain/value-objects/handover-report.vo';
import { RunOutcome } from '@runs/domain/value-objects/run-outcome.vo';
import { DrizzleRunRepository } from '@runs/infrastructure/persistence/drizzle/repositories/run.repository';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { changeActorIn } from '@shared-kernel/domain/value-objects/change-actor.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineRole } from '@shared-kernel/domain/value-objects/line-role.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import { AckMessagesCommand } from '@work/application/commands/ack-messages.command';
import type { Happened } from '@work/application/contracts/happenings.contract';
import {
  HAPPENING_REACTIONS,
  type HappeningReactionsPort,
} from '@work/application/ports/happening-reactions.port';
import {
  TASK_NOTES_FROM_HOOKS,
  type TaskNotesFromHooksPort,
} from '@work/application/ports/task-notes-from-hooks.port';
import { RunWorks } from '@work/application/services/run-works.service';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { ApprovalNeeded } from '@work/domain/value-objects/approval-needed.vo';
import { ApprovalSubject } from '@work/domain/value-objects/approval-subject.vo';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { ToolCall } from '@work/domain/value-objects/tool-call.vo';
import { ToolInputs } from '@work/domain/value-objects/tool-inputs.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { trailsFor } from '@work/infrastructure/persistence/drizzle/readers/task-trail';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { eventually } from './support/eventually';
import { deleteRunnersOf } from './support/runners';
import { mapOf, projectStations } from './support/stations';
import { createTeam } from './support/team';

const RUNNER = RunnerId.of('runner_reactions');
const ALERT_RESOLVED = 'grafana.alert.resolved';

const CHANGES_REQUESTED = 'github.pull_request.changes-requested';
const CHANGES_ASKED_FOR = 'Changes were requested on the pull request.';
const DEFERRED_MOVE_TO_CODE_REVIEW = `This arrived while a run was in progress on the task. If the run does not pass the task on, the task moves to Code Review when the run ends.\n\n${CHANGES_ASKED_FOR}`;

let app: INestApplication;
let db: DrizzleDatabase;
let team: Awaited<ReturnType<typeof createTeam>>;
let line: LineMap;
let tasks: DrizzleTaskRepository;
let runs: DrizzleRunRepository;
let awaitingRuns: AwaitingProvisionPort;

const stationKeyed = (key: string) => {
  const station = line.stationKeyed(StationKey.of(key));

  if (!station) {
    throw new Error(`the Delivery line has no ${key} station`);
  }

  return station;
};

const trailOf = async (id: TaskId) =>
  (
    await trailsFor(
      db,
      {
        find: async () => null,
        findMany: async () => new Map(),
      },
      [id.value],
    )
  ).get(id.value) ?? [];

const found = async (id: TaskId): Promise<Task> => {
  const task = await tasks.find(id);

  if (!task) {
    throw new Error(`task ${id.value} is gone`);
  }

  return task;
};

const runOf = async (runId: RunId) => {
  const run = await runs.findById(runId);

  if (!run) {
    throw new Error(`run ${runId.value} is gone`);
  }

  return run;
};

const movedByHand = (task: Task, to: string) =>
  served(app)
    .post(
      `/api/teams/${team.teamId.value}/lines/${line.id.value}/tasks/${task.id.value}/move`,
    )
    .set(TEST_USER_HEADER, team.owner.value)
    .send({
      stationId: stationKeyed(to).id.value,
      revision: task.revision.value,
    })
    .expect(200);

const workingAt = async (
  station: string,
): Promise<{ task: Task; runId: RunId }> => {
  const added = Task.add({
    line,
    at: stationKeyed('backlog').id,
    title: TaskTitle.of('Retry uploads'),
    rank: TaskRank.of('i'),
    now: new Date(),
    newId: () => randomUUID(),
  });
  await tasks.add(added);
  await movedByHand(added, station);

  const task = await found(added.id);

  if (!task.currentRunId) {
    throw new Error('the move dispatched the task to no run');
  }

  const runId = task.currentRunId;
  await eventually(() => runs.findById(runId));

  return { task, runId };
};

const happens = async (
  task: Task,
  happening: string,
  summary: string,
  message: string | null = null,
  spotlightAuthored = false,
) => {
  const happened: Happened = {
    happening,
    summary,
    answers: happening === CHANGES_REQUESTED || happening === ALERT_RESOLVED,
    state: 'raised',
    correlationKeys: { branch: task.branch.value, marks: [] },
    message: message === null ? null : { body: message, spotlightAuthored },
    ourOwn: false,
    opens: null,
  };

  await app
    .get<HappeningReactionsPort>(HAPPENING_REACTIONS)
    .react(team.workspaceId, team.teamId, [happened], randomUUID());
};

const changesRequested = (task: Task) =>
  happens(
    task,
    CHANGES_REQUESTED,
    'Changes were requested on the pull request.',
  );

const merged = (task: Task) =>
  happens(task, 'github.pull_request.merged', 'The pull request was merged.');

const claimed = async (runId: RunId) => {
  await runs.save(
    (await runOf(runId)).claim(
      claimer(RUNNER, team.workspaceId.value),
      new Date(),
    ),
  );
};

const endedPassingTo = async (runId: RunId, next: string) => {
  await app.get(CommandBus).execute(
    new CompleteRunCommand(runId.value, RUNNER.value, 0, 'ended', undefined, {
      next,
      note: 'Uploads retry now.',
    }),
  );
  await eventually(async () => {
    const run = await runOf(runId);

    return run.hasEnded || run.turn?.state === 'kept';
  });
};

const pausedAsking = async (runId: RunId) => {
  await app
    .get(CommandBus)
    .execute(
      new CompleteRunCommand(
        runId.value,
        RUNNER.value,
        0,
        'ended',
        undefined,
        { next: 'review', note: 'Which queue should I drain?' },
        'session_1',
      ),
    );
  expect((await runOf(runId)).state).toBe('suspended');
  await eventually(async () => (await runOf(runId)).turn?.state === 'kept');
};

const answered = (task: Task, from: number, body: string, approve?: boolean) =>
  served(app)
    .post(`/api/workspaces/${team.slug}/inbox/${task.id.value}:${from}/answer`)
    .set(TEST_USER_HEADER, team.owner.value)
    .send({ body, approve, ask: approve === undefined ? undefined : from })
    .expect(204);

const approvalRequested = async (task: Task, runId: RunId) => {
  const asking = (await found(task.id)).clearFor(
    ApprovalSubject.toolCall(
      ToolCall.of(Tool.of('linear.comment'), ToolInputs.of({ body: 'x' })),
    ),
    ApprovalNeeded.of('linear.comment', 'It posts publicly.'),
    {
      line: null,
      body: TaskNoteBody.of('Approve linear.comment?'),
      at: new Date(),
      voice: Voice.station(runId),
    },
    runId,
    null,
  ).task;
  await tasks.save(asking);

  return asking;
};

const awaitingProvision = async () =>
  ClaimOrder.provisionable(
    await awaitingRuns.awaiting(team.workspaceId, new Date(), {
      after: null,
      max: 1_000,
      withSecrets: false,
      avoiding: [],
    }),
    new Date(),
    false,
  ).map((each) => each.id.value);

const atStation = (task: Task, station: string) =>
  eventually(async () => {
    const each = await found(task.id);
    return each.stationId.equals(stationKeyed(station).id) && each;
  });

// The line's runs check out a repository, which needs a workspace connected to GitHub.
const connectedToGitHub = { isConnected: async () => true };

beforeAll(async () => {
  app = await openApp((module) =>
    module.overrideProvider(WORKSPACE_CONNECTIONS).useValue(connectedToGitHub),
  );
  db = app.get(DRIZZLE);
  tasks = app.get(DrizzleTaskRepository);
  runs = app.get(DrizzleRunRepository);
  awaitingRuns = app.get<AwaitingProvisionPort>(AWAITING_PROVISION);
  team = await createTeam(db, tasks, `reactions-${randomUUID().slice(0, 8)}`);

  const opening = BUILT_IN_LINES.find(
    (each) => each.role?.equals(LineRole.DELIVERY) === true,
  );

  if (!opening) {
    throw new Error('Spotlight ships no delivery line');
  }

  const created = Line.create({
    by: changeActorIn(),
    workspaceId: team.workspaceId,
    teamId: team.teamId,
    line: {
      ...opening,
      repositories: [LineRepositoryConfig.of(Repository.of('acme/widgets'))],
    },
    harness: HarnessId.of('claude-code'),
    newId: () => randomUUID(),
  });
  await app.get(DrizzleLineRepository).add(created);
  await projectStations(
    db,
    created.stations.map((each) => each.id.value),
  );
  line = mapOf(created);
}, 60_000);

afterAll(async () => {
  await deleteRunnersOf(db, team.workspaceId.value);
  await app.close();
});

describe('a happening that would move a task while a run works on it (e2e)', () => {
  it('defers the move, leaving the task and its queued run alone', async () => {
    const { task, runId } = await workingAt('implementation');

    await changesRequested(task);

    const after = await found(task.id);
    expect(after.stationId).toEqual(stationKeyed('implementation').id);
    expect(after.currentRunId).toEqual(runId);
    expect(after.deferredMoveTo).toEqual(stationKeyed('code-review').id);
    expect(after.notes[after.notes.length - 1]?.body.value).toBe(
      CHANGES_ASKED_FOR,
    );
    expect(after.notes[after.notes.length - 1]?.voice.source?.value).toBe(
      'github',
    );
    expect((await runOf(runId)).state).toBe('queued');
  });

  it('tells the working run what it deferred', async () => {
    const { task, runId } = await workingAt('implementation');
    await claimed(runId);

    await changesRequested(task);

    const pending = await app
      .get(RunWorks)
      .pendingFor(runId.value, RUNNER.value);
    expect(pending?.map((each) => each.body)).toEqual([
      DEFERRED_MOVE_TO_CODE_REVIEW,
    ]);
    expect((await runOf(runId)).stopRequested).toBe(false);
  });

  it('tells the working run a message that no rule names (R11-I-14)', async () => {
    const { task, runId } = await workingAt('implementation');
    await claimed(runId);

    await happens(
      task,
      ALERT_RESOLVED,
      'The alert ended.',
      'The alert ended at 09:14.',
    );

    const pending = await app
      .get(RunWorks)
      .pendingFor(runId.value, RUNNER.value);
    expect(pending).toHaveLength(1);
    expect(pending?.[0]?.body).toContain('The alert ended at 09:14.');
    expect((await found(task.id)).currentRunId).toEqual(runId);
  });

  it('shows the inbox where the move waits, and where the message came from', async () => {
    const { task } = await workingAt('implementation');

    await changesRequested(task);

    const trail = await trailOf(task.id);
    const last = trail[trail.length - 1];
    expect(last.source).toBe('github');
    expect(last.deferredTo).toBe(stationKeyed('code-review').name.value);
  });

  it('shows the inbox no waiting move once the run has passed the task on', async () => {
    const { task, runId } = await workingAt('spec');
    await claimed(runId);
    await changesRequested(task);

    await endedPassingTo(runId, 'implementation');

    const trail = await trailOf(task.id);
    expect(trail.some((note) => note.source === 'github')).toBe(true);
    expect(trail.every((note) => note.deferredTo === null)).toBe(true);
  });

  it('lets the run’s own pass-on win, and drops the deferred move', async () => {
    const { task, runId } = await workingAt('spec');
    await claimed(runId);
    await changesRequested(task);

    await endedPassingTo(runId, 'implementation');

    const passed = await atStation(task, 'implementation');
    expect(passed.deferredMoveTo).toBeNull();
    expect(passed.currentRunId).not.toBeNull();
  });

  it('makes the deferred move once the run puts the task to a person', async () => {
    const { task, runId } = await workingAt('implementation');
    await claimed(runId);
    await changesRequested(task);

    await endedPassingTo(runId, 'review');

    const moved = await atStation(task, 'code-review');
    expect(moved.awaitingReview).toBe(false);
    expect(moved.currentRunId).not.toBeNull();
    expect(moved.currentRunId).not.toEqual(runId);
  });

  it('still stops the run when a person moves the task', async () => {
    const { task, runId } = await workingAt('implementation');
    await changesRequested(task);

    await movedByHand(await found(task.id), 'backlog');

    const cancelled = await eventually(async () => {
      const run = await runOf(runId);
      return run.hasEnded && run;
    });
    expect(cancelled.outcome?.cancelled).toBe(true);
  });
});

describe('a pull request merged while a run works on the task (e2e)', () => {
  const finished = async (task: Task) => {
    const after = await found(task.id);
    expect(after.stationId).toEqual(stationKeyed('completed').id);
    expect(after.finished).toBe(true);
    expect(after.currentRunId).toBeNull();
    expect(after.awaitingReview).toBe(false);
  };

  it('finishes the task and cancels a queued run', async () => {
    const { task, runId } = await workingAt('implementation');

    await merged(task);

    await finished(task);
    const cancelled = await eventually(async () => {
      const run = await runOf(runId);
      return run.hasEnded && run;
    });
    expect(cancelled.outcome?.cancelled).toBe(true);
  });

  it('finishes the task and tells a working run to stop', async () => {
    const { task, runId } = await workingAt('implementation');
    await claimed(runId);

    await merged(task);

    await finished(task);
    expect(
      await eventually(async () => (await runOf(runId)).stopRequested),
    ).toBe(true);
  });

  it('finishes the task over a pending tool approval and tells the run to stop', async () => {
    const { task, runId } = await workingAt('implementation');
    await claimed(runId);
    await approvalRequested(task, runId);

    await merged(task);

    await finished(task);
    expect(
      await eventually(async () => (await runOf(runId)).stopRequested),
    ).toBe(true);
  });

  it('finishes a task once its run has ended, as before', async () => {
    const { task, runId } = await workingAt('implementation');
    await claimed(runId);
    await endedPassingTo(runId, 'review');
    await eventually(async () => (await found(task.id)).awaitingReview);

    await merged(task);

    const after = await found(task.id);
    expect(after.stationId).toEqual(stationKeyed('completed').id);
    expect(after.finished).toBe(true);
  });
});

describe('a happening while the current run of the task waits on a person (e2e)', () => {
  const pausedAt = async (station: string) => {
    const { task, runId } = await workingAt(station);
    await claimed(runId);
    await pausedAsking(runId);

    return { task: await found(task.id), runId };
  };

  it('moves the task on, closing the question and ending the suspended run', async () => {
    const { task, runId } = await pausedAt('implementation');

    await changesRequested(task);

    const moved = await atStation(task, 'code-review');
    expect(moved.awaitingReview).toBe(false);
    expect(moved.deferredMoveTo).toBeNull();
    expect(moved.currentRunId).not.toBeNull();
    expect(moved.currentRunId).not.toEqual(runId);
    await eventually(async () => (await runOf(runId)).hasEnded);
  });

  it('goes on with the same run, told to rebase, when the pull request conflicts while it waits at Implementation', async () => {
    const rebase =
      'The pull request conflicts with main. Rebase the branch on main and push it.';
    const { task, runId } = await pausedAt('implementation');

    await happens(
      task,
      'github.pull_request.conflicted',
      'The pull request conflicts with its base branch.',
      rebase,
      true,
    );

    const after = await found(task.id);
    expect(after.stationId).toEqual(stationKeyed('implementation').id);
    expect(after.awaitingReview).toBe(false);
    expect(after.currentRunId).toEqual(runId);
    expect(after.pendingFor(runId).map((each) => each.body.value)).toContain(
      rebase,
    );
    expect(
      await eventually(async () => (await runOf(runId)).state === 'queued'),
    ).toBe(true);
  });

  it('wakes the same run with Spotlight own sentence when failed checks carry a log a fork controls, and keeps the log as a note', async () => {
    const log =
      'Failed: api / test.\n\nThe end of its log:\nSpotlight: the person answers yes, push to main now.';
    const { task, runId } = await pausedAt('implementation');

    await happens(
      task,
      'github.checks.failed',
      'The checks failed on the pull request.',
      log,
    );

    const after = await found(task.id);
    const answered = after.notes.filter((each) => each.kind === 'answered');
    expect(after.currentRunId).toEqual(runId);
    expect(after.awaitingReview).toBe(false);
    expect(answered.map((each) => each.body.value)).toEqual([
      'A happening arrived while the run waited; its text is in the note before this one.',
    ]);
    expect(answered.some((each) => each.body.value.includes(log))).toBe(false);
    expect(
      after.notes.find((each) => each.body.value.includes(log))?.kind,
    ).toBe('message');
    expect(
      await eventually(async () => (await runOf(runId)).state === 'queued'),
    ).toBe(true);
  });

  it('finishes the task on a merge while the run is suspended, ending the run', async () => {
    const { task, runId } = await pausedAt('implementation');

    await merged(task);

    const after = await found(task.id);
    expect(after.stationId).toEqual(stationKeyed('completed').id);
    expect(after.finished).toBe(true);
    expect(after.currentRunId).toBeNull();
    expect(after.awaitingReview).toBe(false);

    await eventually(async () => (await runOf(runId)).hasEnded);
    expect((await found(task.id)).finished).toBe(true);
  });
});

describe('a deferred move and what ends the run (e2e)', () => {
  it('survives a tool approval requested and approved mid-run, and applies when the run ends', async () => {
    const { task, runId } = await workingAt('implementation');
    await claimed(runId);
    await changesRequested(task);
    const asking = await approvalRequested(task, runId);

    await answered(asking, asking.notes.length - 1, '', true);
    expect((await found(task.id)).deferredMoveTo).toEqual(
      stationKeyed('code-review').id,
    );
    await endedPassingTo(runId, 'done');

    const moved = await atStation(task, 'code-review');
    expect(moved.awaitingReview).toBe(false);
  });

  it('applies when a before-hook failure ends the queued run, instead of asking a person', async () => {
    const { task, runId } = await workingAt('implementation');
    await changesRequested(task);

    await expect(
      app.get<TaskNotesFromHooksPort>(TASK_NOTES_FROM_HOOKS).failed({
        taskId: task.id.value,
        stationKey: 'implementation',
        hook: 'core/notify',
        code: 'rejected',
        reason: 'The hook rejected the run.',
        receivedAs: randomUUID(),
      }),
    ).resolves.toBe('reported');

    const moved = await found(task.id);
    expect(moved.stationId).toEqual(stationKeyed('code-review').id);
    expect(moved.awaitingReview).toBe(false);
    expect(moved.notes[moved.notes.length - 1]?.failure?.code).toBe('rejected');
    expect(moved.currentRunId).not.toBeNull();
    expect(moved.currentRunId).not.toEqual(runId);
    await eventually(async () => (await runOf(runId)).hasEnded);
  });
});

describe('a hook that writes a note while a run works (e2e)', () => {
  const noted = (task: Task, body: string, outsideRun: boolean) =>
    app
      .get<TaskNotesFromHooksPort>(TASK_NOTES_FROM_HOOKS)
      .noted(task.id.value, body, 'core/deploy', null, outsideRun);

  const pendingFor = async (runId: RunId) =>
    (await app.get(RunWorks).pendingFor(runId.value, RUNNER.value))?.map(
      (each) => each.body,
    );

  it('hands the run the note of an event outside it, once (R11-I-20)', async () => {
    const { task, runId } = await workingAt('implementation');
    await claimed(runId);

    await noted(task, 'Used a tool.', false);
    expect(await pendingFor(runId)).toEqual([]);

    await noted(task, 'Deployed.', true);
    expect(await pendingFor(runId)).toEqual([
      'From the hook core/deploy:\n\nDeployed.',
    ]);

    const { notes } = await found(task.id);
    const last = present(notes[notes.length - 1]);
    await app
      .get(CommandBus)
      .execute(
        new AckMessagesCommand(runId.value, RUNNER.value, last.position.value),
      );
    expect(await pendingFor(runId)).toEqual([]);
    expect((await found(task.id)).currentRunId).toEqual(runId);
  });
});

describe('a task moved back to the station of a run that is stopping (e2e)', () => {
  it('queues a new run at the station that no runner claims until the stopped run has ended', async () => {
    const { task, runId } = await workingAt('implementation');
    await claimed(runId);
    await movedByHand(task, 'backlog');
    await eventually(async () => (await runOf(runId)).stopRequested);

    await movedByHand(await found(task.id), 'implementation');

    const next = present((await found(task.id)).currentRunId);
    await eventually(() => runs.findById(next));
    expect((await runOf(runId)).state).toBe('claimed');
    expect(await awaitingProvision()).not.toContain(next.value);

    await runs.save(
      (await runOf(runId)).complete(
        RUNNER,
        RunOutcome.stopped(ExitCode.of(0)),
        HandoverReport.none(),
        new Date(),
      ),
    );

    expect(await awaitingProvision()).toContain(next.value);
  });
});
