import { StopCanaryHandler } from '@replays/application/commands/handlers/stop-canary.handler';
import { StopCanaryCommand } from '@replays/application/commands/stop-canary.command';
import {
  canaryOf,
  InMemoryCanaries,
  readAs,
} from '@replays/application/services/canaries.fake-spec';
import type { ReplaysAccess } from '@replays/application/services/replays-access.service';
import type { TeamAccess } from '@replays/application/services/team-access';
import type { CanaryRepository } from '@replays/domain/repositories/canary.repository';
import type { CanaryId } from '@replays/domain/value-objects/canary-id.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import type { Actor } from '@shared-kernel/domain/value-objects/actor.vo';
import type { Principal } from '@shared-kernel/domain/value-objects/principal.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { describe, expect, it } from 'vitest';

const PERSON = UserId.of('user_1');

const ACTOR = partial<Actor>({
  principal: partial<Principal>({ userId: PERSON }),
});

// A person stops the canary, and something else happens to it once they loaded it.
const stopping = (
  store: InMemoryCanaries,
  meanwhile: () => Promise<void> = async () => undefined,
) => {
  let loads = 0;
  const handler = new StopCanaryHandler(
    partial<ReplaysAccess>({
      forTeam: async () =>
        partial<TeamAccess>({ mayPlan: true, sees: () => true }),
    }),
    partial<CanaryRepository>({
      find: async (id: CanaryId) => {
        const found = await store.find(id);

        loads += 1;
        if (loads === 1) {
          await meanwhile();
        }
        return found;
      },
      save: (canary) => store.save(canary),
    }),
    {
      now: () => new Date('2026-12-16T12:00:00Z'),
      sleep: async () => undefined,
    },
  );

  return handler.execute(new StopCanaryCommand('team_1', 'one', ACTOR));
};

describe('StopCanaryHandler', () => {
  it('stops a canary that a timed read saved after the person loaded it', async () => {
    const store = new InMemoryCanaries(canaryOf('one'));

    expect(await stopping(store, () => store.touch('one'))).toEqual({
      outcome: 'updated',
      id: 'one',
    });
    expect(store.at('one').end).toMatchObject({
      because: 'stopped-by-person',
      by: PERSON,
    });
  });

  it('refuses one that ended after the person loaded it as it refuses one that had ended before', async () => {
    const passed = async (store: InMemoryCanaries) =>
      store.save(readAs(store.at('one'), { kind: 'pass', confidence: 'high' }));
    const before = new InMemoryCanaries(canaryOf('one'));
    const meanwhile = new InMemoryCanaries(canaryOf('one'));

    await passed(before);

    const refusal = {
      kind: 'conflict',
      message: 'Canary one has already ended.',
    };

    await expect(stopping(before)).rejects.toMatchObject(refusal);
    await expect(
      stopping(meanwhile, () => passed(meanwhile)),
    ).rejects.toMatchObject(refusal);
    expect(meanwhile.endings()).toEqual({ one: 'no-worse' });
  });

  it('says a canary deleted after the person loaded it is not found', async () => {
    const store = new InMemoryCanaries(canaryOf('one'));

    await expect(
      stopping(store, () => store.save(store.at('one').delete())),
    ).rejects.toMatchObject({ kind: 'not-found' });
  });
});
