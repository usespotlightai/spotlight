import { GenerateChangeStackAgainCommand } from '@change-review/application/commands/generate-change-stack-again.command';
import { GenerateChangeStackAgainHandler } from '@change-review/application/commands/handlers/generate-change-stack-again.handler';
import type { TeamWorkAccess } from '@change-review/application/services/team-work-access.service';
import type { ChangeStack } from '@change-review/domain/aggregates/change-stack.aggregate';
import { ChangeStackVersionConflictError } from '@change-review/domain/exceptions/change-stack-version-conflict.error';
import type { ChangeStackRepository } from '@change-review/domain/repositories/change-stack.repository';
import type { StackVisibility } from '@change-review/domain/value-objects/stack-visibility.vo';
import { TeamStanding } from '@change-review/domain/value-objects/team-standing.vo';
import { heldStack } from '@change-review/testing/held-stacks.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { describe, expect, it } from 'vitest';

const NOON = new Date(Date.UTC(2026, 11, 3, 12));

const failed = () => heldStack('stack').want().stopUndrafted(NOON);

const asking = (
  over: {
    seen?: boolean;
    onTeam?: boolean;
    stack?: ChangeStack;
    /** What somebody else saves just before. */
    meanwhile?: ChangeStack;
  } = {},
) => {
  const saved: ChangeStack[] = [];
  let stored = over.stack ?? failed();
  let { meanwhile } = over;
  const handler = new GenerateChangeStackAgainHandler(
    partial<TeamWorkAccess>({
      actingOnStack: async (
        _teamId: string,
        visibility: StackVisibility | null,
        _viewerId: string,
        unseen: () => Error,
      ) => {
        TeamStanding.of({ actsOnTeam: over.onTeam !== false }).actingOn(
          over.seen === false ? null : visibility,
          unseen,
        );
      },
    }),
    partial<ChangeStackRepository>({
      find: async (id) => (stored.id.equals(id) ? stored : null),
      save: async (stack) => {
        if (meanwhile) {
          stored = meanwhile;
          meanwhile = undefined;
          throw new ChangeStackVersionConflictError(stack.id.value);
        }
        saved.push(stack);
      },
    }),
  );

  return {
    saved,
    ask: (stackId = 'stack') =>
      handler.execute(
        new GenerateChangeStackAgainCommand('team_1', stackId, 'user_1'),
      ),
  };
};

describe('GenerateChangeStackAgainHandler', () => {
  it('drafts a failed stack again', async () => {
    const { ask, saved } = asking();

    await ask();

    expect(saved.map((each) => each.state)).toEqual(['generating']);
  });

  it('refuses who may only read, and tells who sees nothing that there is none', async () => {
    const reader = asking({ onTeam: false });
    const stranger = asking({ seen: false, onTeam: false });

    await expect(reader.ask()).rejects.toMatchObject({ kind: 'not-allowed' });
    await expect(stranger.ask()).rejects.toMatchObject({ kind: 'not-found' });
    await expect(asking().ask('other')).rejects.toMatchObject({
      kind: 'not-found',
    });
    expect([...reader.saved, ...stranger.saved]).toEqual([]);
  });

  it('tells the second of two who ask at the same time that it generates already', async () => {
    const { ask, saved } = asking({ meanwhile: failed().generateAgain() });

    await expect(ask()).rejects.toMatchObject({
      kind: 'conflict',
      message: 'Spotlight is already generating this change stack.',
    });
    expect(saved).toEqual([]);
  });
});
