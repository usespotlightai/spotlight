import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type {
  BoardChanges,
  BoardChangesPort,
} from '@work/application/ports/board-changes.port';
import type { ContentHashPort } from '@work/application/ports/content-hash.port';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type { TaskReaderPort } from '@work/application/ports/task-reader.port';
import { ReadBoardChangesHandler } from '@work/application/queries/handlers/read-board-changes.handler';
import { ReadBoardChangesQuery } from '@work/application/queries/read-board-changes.query';
import type { WorkAccess } from '@work/application/services/work-access.service';
import { TeamActors } from '@work/domain/value-objects/team-actors.vo';
import { TeamStanding } from '@work/domain/value-objects/team-standing.vo';
import { describe, expect, it, vi } from 'vitest';

const LEON = UserId.of('user_leon');
const MAYA = UserId.of('user_maya');
const HELD = '4.ab12.member.userleonusermaya';

const reading = ({
  changes,
  seesTeam = true,
  actors = [LEON, MAYA],
  since = HELD,
}: {
  readonly changes: BoardChanges;
  readonly seesTeam?: boolean;
  readonly actors?: readonly UserId[];
  readonly since?: string | null;
}) => {
  const calls: string[] = [];
  const onBoard = vi.fn<TaskReaderPort['onBoard']>(async () => {
    calls.push('tasks');
    return [];
  });
  const handler = new ReadBoardChangesHandler(
    partial<TaskReaderPort>({ onBoard }),
    partial<BoardChangesPort>({
      since: async () => {
        calls.push('position');
        return changes;
      },
    }),
    partial<WorkAccess>({
      viewerOn: async (_teamId, person) => {
        calls.push('standing');
        return {
          person,
          team: TeamStanding.of({
            seesTeam,
            actsOnTeam: seesTeam,
            memberOfTeam: seesTeam,
          }),
          actors: TeamActors.of(actors),
        };
      },
    }),
    partial<LineMapsPort>({
      ofTeam: async () => {
        calls.push('lines');
        return [];
      },
    }),
    // The ids themselves, in letters that a position may have.
    partial<ContentHashPort>({
      sha256: (text) => text.replaceAll(/[^a-z]/gu, ''),
    }),
  );

  return {
    calls,
    onBoard,
    answer: handler.execute(
      new ReadBoardChangesQuery('team_1', 'user_1', since),
    ),
  };
};

const CHANGED: BoardChanges = {
  sequences: [9],
  layout: 'ab12',
  taskIds: [TaskId.of('task_1')],
};

describe('ReadBoardChangesHandler', () => {
  it('reads the position before everything it covers', async () => {
    const { answer, calls } = reading({ changes: CHANGED });
    await answer;

    expect(calls[0]).toBe('position');
    expect(calls[calls.length - 1]).toBe('tasks');
  });

  it('gives a changed task that is not on the board as removed', async () => {
    await expect(reading({ changes: CHANGED }).answer).resolves.toEqual({
      whole: false,
      tasks: [],
      removed: ['task_1'],
      position: '9.ab12.member.userleonusermaya',
    });
  });

  it.each([
    ['no position', { changes: CHANGED, since: null }],
    ['other lines', { changes: { ...CHANGED, layout: 'cd34' } }],
    [
      'other rights',
      { changes: CHANGED, since: '4.ab12.reader.userleonusermaya' },
    ],
    ['a colleague who can no longer act', { changes: CHANGED, actors: [LEON] }],
    ['an incomplete log', { changes: { ...CHANGED, taskIds: null } }],
  ])('reads the whole board for %s', async (_why, given) => {
    const { answer, onBoard } = reading(given);

    expect(await answer).toMatchObject({ whole: true, removed: [] });
    expect(onBoard).toHaveBeenCalledWith(expect.anything(), null);
  });

  it('gives nothing to a person who does not see the team', async () => {
    const { answer, onBoard } = reading({ changes: CHANGED, seesTeam: false });

    await expect(answer).resolves.toBeNull();
    expect(onBoard).not.toHaveBeenCalled();
  });
});
