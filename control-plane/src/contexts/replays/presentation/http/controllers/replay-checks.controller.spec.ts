import type { CommandBus, QueryBus } from '@nestjs/cqrs';
import type { ReplayCheckStartedOutcome } from '@replays/application/dto/replay-outcomes.dto';
import { ACTOR } from '@replays/application/services/replays.fake-spec';
import { ReplayChecksController } from '@replays/presentation/http/controllers/replay-checks.controller';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { describe, expect, it, vi } from 'vitest';

const overtaken: ReplayCheckStartedOutcome = {
  outcome: 'not-newest-push',
  commit: '4f7c2a9e1b3d5f8a0c6e2b4d7f9a1c3e5b8d0f2a',
  pullRequest: 42,
};

const problemFor = (knownProblems: string | undefined) =>
  new ReplayChecksController(
    partial<QueryBus>({}),
    partial<CommandBus>({
      execute: vi.fn(async (_command: unknown) => overtaken),
    }),
  ).start(
    'team_1',
    'key-1',
    { lineId: 'line_1', stationKey: 'build', station: {} },
    knownProblems,
    ACTOR,
    { status: () => undefined },
  );

describe('ReplayChecksController', () => {
  it.each([
    ['a client that knows it, by its own type', 'not-newest-push'],
    ['one that knows others too', 'one-more , not-newest-push'],
  ])('tells %s that a push was overtaken', async (_, known) => {
    await expect(problemFor(known)).rejects.toMatchObject({
      problem: {
        type: 'urn:spotlight:problem:not-newest-push',
        status: 409,
        detail:
          'Commit 4f7c2a9 is not the newest push of PR #42. There is a newer push, so Spotlight started no check for this commit.',
      },
    });
  });

  it.each([
    ['names none', undefined],
    ['names only others', 'one-more,not-newest-push-of-all'],
  ])(
    'uses a type that the first CLI knows when a client %s',
    async (_, known) => {
      await expect(problemFor(known)).rejects.toMatchObject({
        problem: {
          type: 'urn:spotlight:problem:no-runs-to-replay',
          status: 409,
          detail:
            'Commit 4f7c2a9 is not the newest push of PR #42. There is a newer push, so Spotlight started no check for this commit.',
        },
      });
    },
  );
});
