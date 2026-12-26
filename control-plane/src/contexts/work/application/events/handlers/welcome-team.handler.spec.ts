import type { TeamDirectoryPort } from '@identity/application/ports/team-directory.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { LinesNotOpenYetError } from '@work/application/errors/lines-not-open-yet.error';
import {
  type NewTeam,
  WelcomeTeam,
} from '@work/application/events/handlers/welcome-team.handler';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import { CLAUDE_CODE_KEY } from '@work/application/rendering/setup-steps.fake-spec';
import type { SetupStatus } from '@work/application/services/setup-status.service';
import type { Task } from '@work/domain/aggregates/task.aggregate';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import {
  deliveryLineOf,
  reviewLineOf,
} from '@work/domain/value-objects/line-map.fake-spec';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { describe, expect, it, vi } from 'vitest';

const ids = (): IdGeneratorPort => {
  let next = 0;
  return { generate: () => `id_${++next}` };
};

const created: NewTeam = {
  teamId: TeamId.of('team_1'),
  workspaceId: WorkspaceId.of('ws_1'),
  owner: UserId.of('user_1'),
  origin: 'sign-up',
};

const LINES = [
  deliveryLineOf({
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    newId: () => 'delivery',
  }),
  reviewLineOf({
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    newId: () => 'review',
  }),
];

const welcoming = (
  over: {
    lines?: readonly LineMap[];
    welcomed?: boolean;
    platform?: boolean;
    selfService?: boolean;
    needsModelKey?: boolean;
    teamGone?: boolean;
  } = {},
) => {
  const added: Task[] = [];
  const welcomed: TeamId[] = [];
  const welcomer = new WelcomeTeam(
    partial<TeamDirectoryPort>({
      find: vi.fn(async () =>
        over.teamGone
          ? null
          : {
              id: created.teamId,
              workspaceId: created.workspaceId,
              key: 'core',
              name: 'Core',
              members: [],
            },
      ),
    }),
    partial<LineMapsPort>({
      ofTeam: vi.fn(async () => over.lines ?? LINES),
    }),
    partial<TaskRepository>({
      add: vi.fn(async (task: Task) => void added.push(task)),
    }),
    {
      welcomed: vi.fn(async () => over.welcomed ?? false),
      record: vi.fn(async (teamId: TeamId) => void welcomed.push(teamId)),
      forget: vi.fn(),
    },
    partial<SetupStatus>({
      listFor: vi.fn(async () => ({
        needsModelKey: over.needsModelKey ?? false,
        facts: {
          runners: {
            platform: over.platform ?? false,
            selfService: over.selfService ?? false,
          },
          modelKey: CLAUDE_CODE_KEY,
        },
      })),
    }),
    ids(),
    { now: () => new Date('2026-09-03T09:00:00.000Z'), sleep: async () => {} },
  );

  return { welcomer, added, welcomed };
};

describe('WelcomeTeam', () => {
  it('lists the platform runners step for a workspace that the deployment gives platform runners', async () => {
    const { welcomer, added } = welcoming({ platform: true });

    await welcomer.welcome(created);

    expect(
      JSON.stringify(added[0]?.notes.map((each) => each.body.value)),
    ).toContain('Run agents on the platform runners');
  });

  it('lists the choice for a workspace that turns the platform runners on itself', async () => {
    const { welcomer, added } = welcoming({ selfService: true });

    await welcomer.welcome(created);

    expect(added[0]?.notes[0]?.body.value).toContain(
      '2. Choose where agents run.',
    );
  });

  it('lists the model key where the workspace needs one', async () => {
    const { welcomer, added } = welcoming({
      platform: true,
      needsModelKey: true,
    });

    await welcomer.welcome(created);

    expect(added[0]?.notes[0]?.body.value).toContain('3. Add a model key.');
  });

  it('welcomes whoever opened it in the backlog of the delivery line, waiting on them', async () => {
    const { welcomer, added } = welcoming();

    await welcomer.welcome(created);

    expect(added[0]?.createdBy).toEqual(UserId.of('user_1'));
    expect(added[0]?.title.value).toBe('Set up your team');
    expect(added[0]?.stationId).toEqual(LINES[0]?.backlog.id);
    expect(added[0]?.notes.map((each) => each.kind)).toEqual(['asked']);
    expect(added[0]?.notes[0]?.body.value).toContain('2. Connect a host.');
  });

  it('records that it welcomed the team, so the team reads as set up even after its setup task is gone', async () => {
    const { welcomer, welcomed } = welcoming();

    await welcomer.welcome(created);

    expect(welcomed).toEqual([TeamId.of('team_1')]);
  });

  it('welcomes no team made by configuration', async () => {
    const { welcomer, added } = welcoming();

    await welcomer.welcome({ ...created, origin: 'configuration' });

    expect(added).toHaveLength(0);
  });

  it('welcomes a team only once', async () => {
    const { welcomer, added } = welcoming({ welcomed: true });

    await welcomer.welcome(created);

    expect(added).toHaveLength(0);
  });

  it('welcomes on the delivery line that a person made under another key', async () => {
    const shipping = deliveryLineOf({
      workspaceId: created.workspaceId,
      teamId: created.teamId,
      newId: () => 'shipping',
      key: 'shipping',
    });
    const { welcomer, added, welcomed } = welcoming({
      lines: [...LINES.slice(1), shipping],
    });

    await welcomer.welcome(created);

    expect(added.map((each) => each.stationId)).toEqual([shipping.backlog.id]);
    expect(welcomed).toEqual([created.teamId]);
  });

  it('ends quietly when the team is gone', async () => {
    const { welcomer, added, welcomed } = welcoming({
      lines: [],
      teamGone: true,
    });

    await welcomer.welcome(created);

    expect(added).toHaveLength(0);
    expect(welcomed).toHaveLength(0);
  });

  it('waits until the team’s delivery line is open', async () => {
    const { welcomer, added, welcomed } = welcoming({ lines: [] });

    await expect(welcomer.welcome(created)).rejects.toBeInstanceOf(
      LinesNotOpenYetError,
    );
    expect(added).toHaveLength(0);
    expect(welcomed).toHaveLength(0);
  });
});
