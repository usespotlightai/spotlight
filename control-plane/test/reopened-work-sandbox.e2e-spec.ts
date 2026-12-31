import { randomUUID } from 'node:crypto';

import { Line } from '@lines/domain/aggregates/line.aggregate';
import { BUILT_IN_LINES } from '@lines/domain/services/built-in-lines';
import { DrizzleLineRepository } from '@lines/infrastructure/persistence/drizzle/repositories/line.repository';
import type { INestApplication } from '@nestjs/common';
import { EventDelivery } from '@platform/events/event-delivery';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { RandomTokenIssuer } from '@platform/tokens/random-token-issuer.service';
import {
  SANDBOX_RETIREMENT,
  type SandboxRetirementPort,
} from '@runners/application/ports/sandbox-retirement.port';
import { SandboxServers } from '@runners/application/services/sandbox-servers.service';
import { Sandboxes } from '@runners/application/services/sandboxes.service';
import { RunnerHost } from '@runners/domain/aggregates/runner-host.aggregate';
import { Sandbox } from '@runners/domain/aggregates/sandbox.aggregate';
import { BootId } from '@runners/domain/value-objects/boot-id.vo';
import { CredentialSource } from '@runners/domain/value-objects/credential-source.vo';
import { HostId } from '@runners/domain/value-objects/host-id.vo';
import { HostReport } from '@runners/domain/value-objects/host-report.vo';
import { LeaseHolder } from '@runners/domain/value-objects/lease-holder.vo';
import { SandboxKey } from '@runners/domain/value-objects/sandbox-key.vo';
import { SandboxReport } from '@runners/domain/value-objects/sandbox-report.vo';
import { DrizzleRunnerHostRepository } from '@runners/infrastructure/persistence/drizzle/repositories/runner-host.repository';
import { DrizzleSandboxRepository } from '@runners/infrastructure/persistence/drizzle/repositories/sandbox.repository';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { changeActorIn } from '@shared-kernel/domain/value-objects/change-actor.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineRole } from '@shared-kernel/domain/value-objects/line-role.vo';
import { PoolId } from '@shared-kernel/domain/value-objects/pool-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { SandboxId } from '@shared-kernel/domain/value-objects/sandbox-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TokenHash } from '@shared-kernel/domain/value-objects/token-hash.vo';
import { RetireTaskSandbox } from '@work/application/events/handlers/retire-task-sandbox.handler';
import { WorkRequesters } from '@work/application/services/work-requesters';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { TaskFinished } from '@work/domain/events/task-finished.event';
import { TaskReopened } from '@work/domain/events/task-reopened.event';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { everybodyActs } from '@work/domain/value-objects/team-actors.fake-spec';
import { TeamStanding } from '@work/domain/value-objects/team-standing.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { DrizzleChatRepository } from '@work/infrastructure/persistence/drizzle/repositories/chat.repository';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { agentOn } from './support/agent';
import { openApp } from './support/app';
import { eventually } from './support/eventually';
import { deleteRunnersOf } from './support/runners';
import { mapOf, projectStations } from './support/stations';
import { createTeam } from './support/team';

const NOW = new Date();

const VITE = {
  port: 5173,
  address: '127.0.0.1',
  process: 'node',
  command: ['node', 'vite'],
  cwd: '/workspace',
  title: null,
  label: null,
};

let app: INestApplication;
let db: DrizzleDatabase;
let context: DrizzleContext;
let tasks: DrizzleTaskRepository;
let sandboxes: DrizzleSandboxRepository;
let servers: SandboxServers;
let team: Awaited<ReturnType<typeof createTeam>>;
let line: LineMap;

const by = (run: RunId | null) => ({
  line,
  body: TaskNoteBody.of(run ? 'Reviewed.' : 'One more thing.'),
  at: new Date(),
  voice: run ? Voice.station(run) : Voice.person(team.owner),
});

const openTask = (): Task => {
  const station = line.stationKeyed(StationKey.of('code-review'));

  if (!station) {
    throw new Error('the Delivery line has no code-review station');
  }

  return Task.add({
    line,
    at: station.id,
    title: TaskTitle.of('Add a nosniff header'),
    rank: TaskRank.of('i'),
    now: NOW,
    newId: () => randomUUID(),
  });
};

const finished = (task: Task): Task => {
  const run = RunId.of(randomUUID());

  return task.assignRun(run, line).finishHere(run, line, by(run));
};

const reopened = (task: Task): Task =>
  task.receiveMessage(null, by(null), null, {
    person: team.owner,
    team: TeamStanding.of({
      seesTeam: true,
      actsOnTeam: true,
      memberOfTeam: true,
    }),
    actors: everybodyActs,
  });

const changed = async (
  id: TaskId,
  change: (task: Task) => Task,
  repository = tasks,
): Promise<Task> => {
  const task = await repository.find(id);

  if (!task) {
    throw new Error(`task ${id.value} is gone`);
  }

  const next = change(task);
  await repository.save(next);

  return next;
};

const delivered = () => app.get(EventDelivery).drain(10_000);

// A sandbox that a run holds, or, once that run let go, only the editor of a person.
const sandboxFor = async (key: string, heldBy: 'run' | 'editor') => {
  const tag = randomUUID();
  const run = RunId.of(`run_${tag}`);
  const id = SandboxId.of(`sandbox_${tag}`);
  const host = RunnerHost.fromHeartbeat({
    id: HostId.of(`host_${tag}`),
    workspaceId: team.workspaceId,
    source: CredentialSource.ofId(PoolId.of(`pool_${tag}`)),
    bootId: BootId.of('boot_1'),
    report: HostReport.of({
      name: 'build-box',
      release: '0.9.0',
      containerRuntime: 'docker',
      capacity: 2,
      running: [],
      images: [
        {
          image: 'ghcr.io/acme/runner:main',
          isDefault: true,
          harnesses: [{ id: 'claude-code', models: [], version: '2.1.0' }],
        },
      ],
    }),
    sandboxes: SandboxReport.of({ sandboxes: [id.value], stopping: false }),
    at: NOW,
  });
  const held = Sandbox.startForRun({
    id,
    workspaceId: team.workspaceId,
    key: SandboxKey.of(key),
    host,
    tokenHash: TokenHash.of(new RandomTokenIssuer().hash(id.value)),
    workingCopies: null,
    runId: run,
    at: NOW,
  });

  await app.get(DrizzleRunnerHostRepository).add(host);
  await sandboxes.add(
    heldBy === 'run'
      ? held
      : held
          .releaseRun(run, NOW)
          .holdAttached(LeaseHolder.editor(`conn_${tag}`), NOW),
  );

  const stored = async () => {
    const sandbox = await sandboxes.find(id);

    if (!sandbox) {
      throw new Error('the sandbox is gone');
    }

    return sandbox;
  };

  return {
    state: async () => {
      const { current, isRetiring } = await stored();

      return isRetiring ? 'retiring' : current;
    },
    runLetsGo: () => app.get(Sandboxes).releaseRun(run.value, new Date()),
    editorLeaves: async () =>
      sandboxes.save(
        (await stored()).releaseAttached(
          LeaseHolder.editor(`conn_${tag}`),
          new Date(),
        ),
      ),
    keepsServers: () => servers.keep(id.value, id.value, [VITE]),
    ports: async () =>
      (await servers.serversIn(team.workspaceId.value, key)).map(
        (each) => each.port,
      ),
  };
};

const gate = () => {
  let open = () => {};
  const opened = new Promise<void>((done) => {
    open = done;
  });

  return { open: () => open(), opened };
};

const aLockIsAwaited = () =>
  eventually(async () => {
    const { rows } = await db.execute(
      sql`select 1 from pg_stat_activity where wait_event_type = 'Lock' and datname = current_database()`,
    );

    return rows.length > 0;
  });

beforeAll(async () => {
  app = await openApp();
  db = app.get(DRIZZLE);
  context = app.get(DrizzleContext);
  tasks = app.get(DrizzleTaskRepository);
  sandboxes = app.get(DrizzleSandboxRepository);
  servers = app.get(SandboxServers);
  team = await createTeam(db, tasks, `reopened-${randomUUID().slice(0, 8)}`);

  const delivery = BUILT_IN_LINES.find(
    (each) => each.role?.equals(LineRole.DELIVERY) === true,
  );

  if (!delivery) {
    throw new Error('Spotlight ships no delivery line');
  }

  const created = Line.create({
    by: changeActorIn(),
    workspaceId: team.workspaceId,
    teamId: team.teamId,
    line: delivery,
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

describe('the sandbox of work that is finished and then reopened (e2e)', () => {
  it('stays open after the run of a reopened task, which brings back the servers forgotten at the finish, and closes once it is finished again', async () => {
    const task = openTask();
    await tasks.add(task);
    const sandbox = await sandboxFor(
      WorkRequesters.taskWorkingCopyKey(task.id),
      'run',
    );
    await sandbox.keepsServers();
    expect(await sandbox.ports()).toEqual([5173]);

    await changed(task.id, finished);
    await delivered();
    expect(await sandbox.state()).toBe('retiring');
    expect(await sandbox.ports()).toEqual([]);

    await changed(task.id, reopened);
    await delivered();
    expect(await sandbox.state()).toBe('open');

    // The runner sends its whole list when the run ends.
    await sandbox.keepsServers();
    await sandbox.runLetsGo();
    expect(await sandbox.state()).toBe('open');
    expect(await sandbox.ports()).toEqual([5173]);

    await changed(task.id, finished);
    await delivered();
    expect(await sandbox.state()).toBe('draining');
    expect(await sandbox.ports()).toEqual([]);

    await changed(task.id, reopened);
    await delivered();
    expect(await sandbox.state()).toBe('draining');
  });

  it('stays open after the editor of a person who has the reopened task open leaves', async () => {
    const task = finished(openTask());
    await tasks.add(task);
    const sandbox = await sandboxFor(
      WorkRequesters.taskWorkingCopyKey(task.id),
      'editor',
    );
    await delivered();
    expect(await sandbox.state()).toBe('retiring');

    await changed(task.id, reopened);
    await delivered();
    await sandbox.editorLeaves();

    expect(await sandbox.state()).toBe('open');
  });

  it('stays open after the editor of a person who has the reopened chat open leaves', async () => {
    const chats = app.get(DrizzleChatRepository);
    const chat = Chat.start({
      agent: AgentId.of(
        await agentOn(app, team.teamId.value, team.owner.value),
      ),
      lines: [],
      workspaceId: team.workspaceId,
      teamId: team.teamId,
      startedBy: team.owner,
      harness: HarnessId.of('claude-code'),
      repositories: [],
      body: ChatMessageBody.fromInput('Plan how retries back off.'),
      now: NOW,
      newId: () => randomUUID(),
    }).resolve(team.owner, NOW);
    await chats.add(chat);
    const sandbox = await sandboxFor(
      WorkRequesters.chatWorkingCopyKey(chat.id),
      'editor',
    );
    await delivered();
    expect(await sandbox.state()).toBe('retiring');

    const resolved = await chats.find(chat.id);
    if (!resolved) {
      throw new Error('the chat is gone');
    }
    await chats.save(resolved.reopen(team.owner, new Date()));
    await delivered();
    await sandbox.editorLeaves();

    expect(await sandbox.state()).toBe('open');
  });

  it('stays open when the task reopens while its finish is still being handled', async () => {
    const quiet = new DrizzleTaskRepository(context, {
      dispatch: async () => {},
    });
    const task = finished(openTask());
    await quiet.add(task);
    const sandbox = await sandboxFor(
      WorkRequesters.taskWorkingCopyKey(task.id),
      'run',
    );
    const real = app.get<SandboxRetirementPort>(SANDBOX_RETIREMENT, {
      strict: false,
    });
    const read = gate();
    const goesOn = gate();
    const slow = new RetireTaskSandbox(quiet, {
      retire: async (...of) => {
        read.open();
        await goesOn.opened;
        await real.retire(...of);
      },
      keepOpen: (...of) => real.keepOpen(...of),
      replace: (...of) => real.replace(...of),
    });

    const finish = context.inTransaction(() =>
      slow.onFinishedOrReopened(
        new TaskFinished(task.id, team.workspaceId, task.stationId, NOW),
      ),
    );
    await read.opened;
    const reopening = (async () => {
      await changed(task.id, reopened, quiet);
      await context.inTransaction(() =>
        new RetireTaskSandbox(quiet, real).onFinishedOrReopened(
          new TaskReopened(task.id, team.workspaceId),
        ),
      );
    })();
    await Promise.race([reopening, aLockIsAwaited()]);
    goesOn.open();
    await Promise.all([finish, reopening]);

    expect(await sandbox.state()).toBe('open');
  });
});
