import { randomUUID } from 'node:crypto';

import { TeamDirectory } from '@identity/application/services/team-directory.service';
import { WorkspaceAccess } from '@identity/application/services/workspace-access.service';
import { WorkspaceReader } from '@identity/application/services/workspace-reader.service';
import { DrizzlePersonReader } from '@identity/infrastructure/persistence/drizzle/readers/person.reader';
import { DrizzleTeamJoinDatesReader } from '@identity/infrastructure/persistence/drizzle/readers/team-join-dates.reader';
import { DrizzleWorkspaceRecords } from '@identity/infrastructure/persistence/drizzle/readers/workspace-records.reader';
import { DrizzleWorkspaceRoles } from '@identity/infrastructure/persistence/drizzle/readers/workspace-roles.reader';
import { DrizzleTeamRepository } from '@identity/infrastructure/persistence/drizzle/repositories/team.repository';
import { DrizzleWorkspaceRepository } from '@identity/infrastructure/persistence/drizzle/repositories/workspace.repository';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { RunnerReadiness } from '@runners/application/services/runner-readiness.service';
import { DrizzleRunnerHostRepository } from '@runners/infrastructure/persistence/drizzle/repositories/runner-host.repository';
import { DrizzleRunnerPoolRepository } from '@runners/infrastructure/persistence/drizzle/repositories/runner-pool.repository';
import { DrizzleRunnerTrustRepository } from '@runners/infrastructure/persistence/drizzle/repositories/runner-trust.repository';
import { firstOf } from '@shared-kernel/domain/item-at';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { InboxItemDto } from '@work/application/dto/inbox.dto';
import { FIRST_PAGE } from '@work/application/dto/page.dto';
import { ListInboxHandler } from '@work/application/queries/handlers/list-inbox.handler';
import { ListInboxQuery } from '@work/application/queries/list-inbox.query';
import { WorkAccess } from '@work/application/services/work-access.service';
import { setupDoneNote } from '@work/domain/services/setup-list';
import { NotePosition } from '@work/domain/value-objects/note-position.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TeamMembers } from '@work/domain/value-objects/team-members.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { DrizzleInboxReader } from '@work/infrastructure/persistence/drizzle/readers/inbox.reader';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';
import * as schema from './support/schema';
import { createTeam as createTeamIn } from './support/team';

const access = (db: DrizzleDatabase) =>
  new WorkspaceAccess(
    new DrizzleWorkspaceRoles(db),
    new DrizzleWorkspaceRepository(new DrizzleContext(db), {
      dispatch: async () => {},
    }),
    new DrizzleTeamRepository(new DrizzleContext(db), {
      dispatch: async () => {},
    }),
  );

const NOW = new Date('2026-01-02T03:04:05.000Z');

const DONE = {
  connectedToGitHub: true,
  hasHarness: true,
  needsModelKey: true,
  hasModelKey: true,
  configured: true,
};

let database: TestDatabase;
let db: DrizzleDatabase;
let tasks: DrizzleTaskRepository;

const createTeam = (slug: string) => createTeamIn(db, tasks, slug);

beforeAll(async () => {
  database = await openDatabase('setup');
  db = database.db;
  tasks = new DrizzleTaskRepository(new DrizzleContext(db), {
    dispatch: async () => {},
  });
}, 60_000);

afterAll(async () => {
  await database.close();
});

describe('the open setup lists of a team', () => {
  it('finds a team’s own', async () => {
    const { teamId, list } = await createTeam('acme');

    const open = await tasks.settingUpFor(teamId);

    expect(open?.id).toEqual(list.id);
    expect(open?.notes.map((each) => each.form)).toEqual(['setup']);
  });

  it('finds nothing for a team that has none', async () => {
    await expect(
      tasks.settingUpFor(TeamId.of(randomUUID())),
    ).resolves.toBeNull();
  });

  it('finds every open one', async () => {
    const mine = await createTeam('borden');
    const theirs = await createTeam('cutter');

    const open = await tasks.settingUp();

    expect(open.map((each) => each.id.value)).toEqual(
      expect.arrayContaining([mine.list.id.value, theirs.list.id.value]),
    );
  });

  it('leaves a closed one out', async () => {
    const { teamId, list } = await createTeam('fallon');

    const newNote = setupDoneNote(list.notes, DONE, NOW, null);
    const gone = list.closeConversation(present(newNote));

    expect(gone.finishedAt).toBeNull();
    await tasks.save(gone);

    await expect(tasks.settingUpFor(teamId)).resolves.toBeNull();
    expect(
      (await tasks.settingUp()).map((each) => each.id.value),
    ).not.toContain(list.id.value);
  });

  it('stays within the workspace it is requested for', async () => {
    const mine = await createTeam('hendricks');
    const theirs = await createTeam('sarah');

    const open = await tasks.settingUpIn(mine.workspaceId);

    expect(open.map((each) => each.id.value)).toEqual([mine.list.id.value]);
    expect(open.map((each) => each.id.value)).not.toContain(
      theirs.list.id.value,
    );
  });

  it('keeps one somebody answered', async () => {
    const { teamId, line, list } = await createTeam('root');
    const answered = list.reactTo(
      {
        kind: 'answers',
        to: NotePosition.of(0),
        line,
        body: TaskNoteBody.of('Working on it.'),
        anchor: null,
        aside: null,
      },
      {
        at: NOW,
        voice: Voice.station(),
        fromOutside: false,
        attachments: [],
        ranksAtDestination: [],
        members: TeamMembers.of([]),
      },
    );

    if (!answered) {
      throw new Error('the station answered nothing');
    }

    await tasks.save(answered);

    await expect(tasks.settingUpFor(teamId)).resolves.not.toBeNull();
  });

  it('leaves out a task that never had a list', async () => {
    const { workspaceId, teamId, stationId, list } = await createTeam('angier');

    await db.insert(schema.task).values({
      id: randomUUID(),
      branch: `feat/test-${randomUUID()}`,
      openedFrom: 'person',
      workspaceId: workspaceId.value,
      stationId: stationId.value,
      title: 'Something else',
      rank: 'i',
    });

    await expect(tasks.settingUpFor(teamId)).resolves.toMatchObject({
      id: list.id,
    });
  });
});

describe('the inbox item of a setup list', () => {
  const inbox = (state: 'open' | 'resolved' = 'open') =>
    new ListInboxHandler(
      new DrizzleInboxReader(
        db,
        new DrizzlePersonReader(new DrizzleContext(db)),
        {
          progressOf: async () => [],
        },
      ),
      new WorkAccess(
        access(db),
        new WorkspaceReader(
          new DrizzleWorkspaceRecords(db),
          new DrizzleWorkspaceRepository(new DrizzleContext(db), {
            dispatch: async () => {},
          }),
          new DrizzleTeamRepository(new DrizzleContext(db), {
            dispatch: async () => {},
          }),
        ),
        new TeamDirectory(
          new DrizzleTeamRepository(new DrizzleContext(db), {
            dispatch: async () => {},
          }),
        ),
        new DrizzleTeamJoinDatesReader(db),
      ),
    )
      .execute(
        new ListInboxQuery(
          waiting.slug,
          waiting.owner.value,
          state,
          FIRST_PAGE,
        ),
      )
      .then((entries) =>
        (entries?.items ?? []).filter(
          (each): each is InboxItemDto => each.kind === 'task',
        ),
      );

  let waiting: Awaited<ReturnType<typeof createTeam>>;

  beforeAll(async () => {
    waiting = await createTeam('nolan');
  });

  it('stays unresolved while a step is still to be taken', async () => {
    const item = firstOf(await inbox());

    expect(item?.title).toBe('Set up your team');
    expect(item?.resolved).toBe(false);
  });

  it('reads as resolved once the list has been closed', async () => {
    const newNote = setupDoneNote(waiting.list.notes, DONE, NOW, null);

    await tasks.save(waiting.list.closeConversation(present(newNote)));

    const item = firstOf(await inbox('resolved'));

    expect(item?.resolved).toBe(true);
    expect(item?.lastNote?.body).toBe('Everything on this list is done.');
  });
});

describe('whether a workspace is ready to run', () => {
  const runners = (platformPool = false) =>
    new RunnerReadiness(
      new DrizzleRunnerPoolRepository(new DrizzleContext(db), {
        dispatch: async () => {},
      }),
      new DrizzleRunnerHostRepository(new DrizzleContext(db), {
        dispatch: async () => {},
      }),
      new DrizzleRunnerTrustRepository(new DrizzleContext(db), {
        dispatch: async () => {},
      }),
      {
        now: () => NOW,
        sleep: async () => {},
      },
      {
        platformEgressSet: true,
        platformPoolSet: platformPool,
        platformPoolStartsDisabled: false,
        platformPoolStartsAllowingSecrets: false,
        platformPoolEgressSet: false,
        platformPoolSelfService: false,
      },
    );

  const platformPooled = (
    workspaceId: WorkspaceId,
    over: {
      disabled?: boolean;
      egress?: string | null;
      allowsSecrets?: boolean;
    } = {},
  ) =>
    db.insert(schema.runnerPool).values({
      id: randomUUID(),
      workspaceId: workspaceId.value,
      key: 'spotlight',
      platform: true,
      disabled: over.disabled ?? false,
      provisionEgress: over.egress ?? null,
      allowsSecrets: over.allowsSecrets ?? false,
    });

  const pooled = async (workspaceId: WorkspaceId, mode: 'pull' | 'push') => {
    const id = randomUUID();

    await db.insert(schema.runnerPool).values({
      id,
      workspaceId: workspaceId.value,
      key: `pool-${randomUUID().slice(0, 8)}`,
      ...(mode === 'pull'
        ? { tokenHash: randomUUID().replaceAll('-', '').repeat(2) }
        : {
            provisionUrl: 'https://provision.example.com/runs',
            provisionSecret: 'sealed',
          }),
    });

    return id;
  };

  const trusted = (workspaceId: WorkspaceId) =>
    db.insert(schema.runnerTrust).values({
      id: randomUUID(),
      workspaceId: workspaceId.value,
      key: `trust-${randomUUID().slice(0, 8)}`,
      issuer: 'https://oidc.example.com/cluster',
      subject: 'system:serviceaccount:spotlight:runner',
      audience: 'spotlight',
    });

  const SERVING = {
    image: 'ghcr.io/usespotlightai/spotlight-runner:1.0.0',
    isDefault: true,
    harnesses: [{ id: 'claude-code', models: [] }],
  };

  const hosted = async (
    workspaceId: WorkspaceId,
    over: {
      images?: (typeof schema.runnerHost.$inferInsert)['images'];
      lastHeartbeatAt?: Date;
    } = {},
  ) =>
    db.insert(schema.runnerHost).values({
      id: randomUUID(),
      workspaceId: workspaceId.value,
      poolId: await pooled(workspaceId, 'pull'),
      bootId: 'boot_1',
      name: 'build-box',
      release: '1.0.0',
      containerRuntime: 'docker',
      capacity: 1,
      images: over.images ?? [SERVING],
      firstHeartbeatAt: over.lastHeartbeatAt ?? NOW,
      onlineSince: over.lastHeartbeatAt ?? NOW,
      lastHeartbeatAt: over.lastHeartbeatAt ?? NOW,
    });

  afterEach(async () => {
    await db.delete(schema.runnerHost);
    await db.delete(schema.runnerPool);
    await db.delete(schema.runnerTrust);
  });

  it('is not ready with neither a pool, a trust nor a host', async () => {
    await expect(
      runners().readyToRun(WorkspaceId.of(randomUUID())),
    ).resolves.toBe(false);
  });

  it('is not ready with only a pull pool or a runner trust, before any host sends a heartbeat', async () => {
    const workspace = WorkspaceId.of(randomUUID());

    await pooled(workspace, 'pull');
    await trusted(workspace);

    await expect(runners().readyToRun(workspace)).resolves.toBe(false);
  });

  it('is ready with a push pool, which starts its runners on demand', async () => {
    const workspace = WorkspaceId.of(randomUUID());

    await pooled(workspace, 'push');

    await expect(runners().readyToRun(workspace)).resolves.toBe(true);
  });

  it('is ready once a host sends a heartbeat that reports a harness', async () => {
    const workspace = WorkspaceId.of(randomUUID());

    await hosted(workspace);

    await expect(runners().readyToRun(workspace)).resolves.toBe(true);
  });

  it('is not ready with a host whose images serve no harness', async () => {
    const workspace = WorkspaceId.of(randomUUID());

    await hosted(workspace, {
      images: [
        { ...SERVING, unavailableReason: 'pull access denied' },
        {
          ...SERVING,
          image: 'ghcr.io/acme/bare:1',
          isDefault: false,
          harnesses: [],
        },
      ],
    });

    await expect(runners().readyToRun(workspace)).resolves.toBe(false);
  });

  it('is not ready with a host whose last heartbeat is more than a day old', async () => {
    const workspace = WorkspaceId.of(randomUUID());

    await hosted(workspace, {
      lastHeartbeatAt: new Date(NOW.getTime() - 24 * 60 * 60_000),
    });

    await expect(runners().readyToRun(workspace)).resolves.toBe(false);
  });

  it('is ready with the platform pool while the deployment sets its provisioner', async () => {
    const workspace = WorkspaceId.of(randomUUID());

    await platformPooled(workspace, {
      egress: 'spotlight',
      allowsSecrets: true,
    });

    await expect(runners(true).readyToRun(workspace)).resolves.toBe(true);
  });

  it('gives a workspace platform runners while the deployment sets the provisioner and the operator did not disable its pool, also before the pool is there', async () => {
    const fresh = WorkspaceId.of(randomUUID());
    const disabled = WorkspaceId.of(randomUUID());

    await platformPooled(disabled, { disabled: true });

    await expect(runners(true).hasPlatformRunners(fresh)).resolves.toBe(true);
    await expect(runners(true).hasPlatformRunners(disabled)).resolves.toBe(
      false,
    );
    await expect(runners(false).hasPlatformRunners(fresh)).resolves.toBe(false);
  });

  it('is not ready with only the platform pool while the deployment sets no provisioner for it, or once it is disabled', async () => {
    const unset = WorkspaceId.of(randomUUID());
    const disabled = WorkspaceId.of(randomUUID());

    await platformPooled(unset, { egress: 'spotlight' });
    await platformPooled(disabled, { disabled: true, egress: 'spotlight' });

    await expect(runners(false).readyToRun(unset)).resolves.toBe(false);
    await expect(runners(true).readyToRun(disabled)).resolves.toBe(false);
  });

  it('counts a pool as RunnerPool.canProvision does, for each kind of pool, with and without the platform provisioner', async () => {
    const pools = new DrizzleRunnerPoolRepository(new DrizzleContext(db), {
      dispatch: async () => {},
    });
    const kinds: Record<string, (workspace: WorkspaceId) => Promise<unknown>> =
      {
        push: (workspace) => pooled(workspace, 'push'),
        pull: (workspace) => pooled(workspace, 'pull'),
        platform: (workspace) => platformPooled(workspace),
        'disabled platform': (workspace) =>
          platformPooled(workspace, { disabled: true }),
      };

    for (const [kind, add] of Object.entries(kinds)) {
      for (const platformPool of [true, false]) {
        const workspace = WorkspaceId.of(randomUUID());
        await add(workspace);
        const pool = firstOf(await pools.inWorkspace(workspace));

        expect({
          kind,
          platformPool,
          ready: await runners(platformPool).readyToRun(workspace),
        }).toEqual({
          kind,
          platformPool,
          ready: pool?.canProvision(platformPool),
        });
      }
    }
  });

  it('does not count a host or push pool in another workspace', async () => {
    const mine = WorkspaceId.of(randomUUID());
    const theirs = WorkspaceId.of(randomUUID());

    await hosted(theirs);
    await pooled(theirs, 'push');

    await expect(runners().readyToRun(mine)).resolves.toBe(false);
  });
});
