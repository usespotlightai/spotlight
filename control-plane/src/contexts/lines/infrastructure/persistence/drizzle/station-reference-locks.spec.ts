import { DrizzleStationReferenceLocks } from '@lines/infrastructure/persistence/drizzle/station-reference-locks';
import type { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { describe, expect, it, vi } from 'vitest';

const contextWith = (transacting: boolean) => {
  const execute = vi.fn().mockResolvedValue({ rows: [] });

  return {
    execute,
    locks: new DrizzleStationReferenceLocks(
      partial<DrizzleContext>({
        transacting,
        db: partial<DrizzleContext['db']>({ execute }),
      }),
    ),
  };
};

describe('DrizzleStationReferenceLocks', () => {
  it('takes the team’s lock inside a transaction', async () => {
    const { execute, locks } = contextWith(true);

    await locks.lock(TeamId.of('team_1'));

    expect(execute).toHaveBeenCalledTimes(1);
  });

  it('refuses to lock outside a transaction, where the lock would end at once', async () => {
    const { execute, locks } = contextWith(false);

    await expect(locks.lock(TeamId.of('team_1'))).rejects.toThrow(
      'A lock on what stations name needs a transaction',
    );
    expect(execute).not.toHaveBeenCalled();
  });
});
