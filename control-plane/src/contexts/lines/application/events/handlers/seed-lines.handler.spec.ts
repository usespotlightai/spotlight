import type { TeamDirectoryPort } from '@identity/application/ports/team-directory.port';
import {
  type SeededTeam,
  SeedLines,
} from '@lines/application/events/handlers/seed-lines.handler';
import { Line } from '@lines/domain/aggregates/line.aggregate';
import { LineRoleTakenError } from '@lines/domain/exceptions/line-role-taken.error';
import type { LineRepository } from '@lines/domain/repositories/line.repository';
import { BUILT_IN_LINES } from '@lines/domain/services/built-in-lines';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { changeActorIn } from '@shared-kernel/domain/value-objects/change-actor.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { LineRole } from '@shared-kernel/domain/value-objects/line-role.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it, vi } from 'vitest';

const ids = (): IdGeneratorPort => {
  let next = 0;
  return { generate: () => `id_${++next}` };
};

const created: SeededTeam = {
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_1'),
  origin: 'sign-up',
};

const seeding = (existing: Line[] = [], over: { teamGone?: boolean } = {}) => {
  const seeded: Line[] = [...existing];
  const add = vi.fn(async (line: Line) => void seeded.push(line));
  const info = vi.fn();
  const seeder = new SeedLines(
    partial<LineRepository>({
      add,
      ofTeam: vi.fn(async () => [...seeded]),
    }),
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
    ids(),
    HarnessId.of('claude-code'),
    partial<LoggerPort>({ info }),
  );

  return { seeder, seeded, add, info };
};

const [DELIVERY] = BUILT_IN_LINES;

// A line that a person made before the seeding, under its own key.
const shipping = (): Line =>
  Line.create({
    by: changeActorIn(),
    workspaceId: created.workspaceId,
    teamId: created.teamId,
    line: { ...DELIVERY, key: LineKey.of('shipping') },
    harness: HarnessId.of('claude-code'),
    newId: ids().generate,
  });

describe('SeedLines', () => {
  it('opens every line a team starts with, for that team', async () => {
    const { seeder, seeded } = seeding();

    await seeder.seed(created);

    expect(seeded.map((line) => line.key.value)).toEqual(
      BUILT_IN_LINES.map((line) => line.key.value),
    );
    expect(seeded.every((line) => line.teamId.equals(created.teamId))).toBe(
      true,
    );
  });

  it('opens no line for a team made by configuration', async () => {
    const { seeder, seeded } = seeding();

    await seeder.seed({ ...created, origin: 'configuration' });

    expect(seeded).toEqual([]);
  });

  it('opens no line twice when told again', async () => {
    const { seeder, seeded } = seeding();

    await seeder.seed(created);
    await seeder.seed(created);

    expect(seeded).toHaveLength(BUILT_IN_LINES.length);
  });

  it('opens no line for a team that was deleted before it heard of it', async () => {
    const { seeder, seeded } = seeding([], { teamGone: true });

    await seeder.seed(created);

    expect(seeded).toEqual([]);
  });

  it('leaves out a line whose role another line of the team has, and opens the others', async () => {
    const { seeder, seeded, add } = seeding([shipping()]);

    await seeder.seed(created);

    expect(seeded.map((line) => line.key.value)).toEqual([
      'shipping',
      'review',
    ]);
    expect(add).toHaveBeenCalledTimes(1);
  });

  it('logs a line it left out once, and none when it is told again of lines it opened', async () => {
    const leaving = seeding([shipping()]);
    const opening = seeding();

    await leaving.seeder.seed(created);
    await opening.seeder.seed(created);
    await opening.seeder.seed(created);

    expect(leaving.info.mock.calls).toEqual([
      [
        { teamId: 'team_1', line: 'delivery', role: 'delivery' },
        expect.any(String),
      ],
    ]);
    expect(opening.info).not.toHaveBeenCalled();
  });

  it('opens the others where a line takes the role in the meantime', async () => {
    const { seeder, seeded, add } = seeding();

    add.mockRejectedValueOnce(
      new LineRoleTakenError({
        line: DELIVERY.key,
        role: LineRole.DELIVERY,
        others: [],
      }),
    );

    await seeder.seed(created);

    expect(seeded.map((line) => line.key.value)).toEqual(['review']);
  });

  it('opens every worked station on the seeding harness, and the rest on none', async () => {
    const { seeder, seeded } = seeding();

    await seeder.seed(created);

    for (const line of seeded) {
      for (const station of line.stations) {
        expect(station.harness?.value ?? null).toBe(
          station.kind === 'work' ? 'claude-code' : null,
        );
      }
    }
  });

  it('opens the delivery and review lines and nothing else', async () => {
    const { seeder, seeded } = seeding();

    await seeder.seed(created);

    expect(seeded.map((line) => line.key.value)).toEqual([
      'delivery',
      'review',
    ]);
  });

  it('opens a review line that waits to be mentioned on a pull request', async () => {
    const { seeder, seeded } = seeding();

    await seeder.seed(created);

    const review = seeded.find(
      (line) => line.role?.equals(LineRole.REVIEW) === true,
    );

    expect(review?.name.value).toBe('Review');
    expect(review?.reviews?.start).toBe('mentioned');
  });
});
