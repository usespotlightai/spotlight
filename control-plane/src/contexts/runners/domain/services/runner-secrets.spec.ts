import {
  aPlatformPool,
  aPullPool,
  aPushPool,
  aRunner,
  aTrust,
} from '@runners/domain/aggregates/runner-pool.fake-spec';
import { runnerMayUseSecrets } from '@runners/domain/services/runner-secrets';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { describe, expect, it } from 'vitest';

describe('runnerMayUseSecrets', () => {
  it('lets a runner of the platform pool use secrets only while the operator allows it and the deployment sets the platform provisioner', () => {
    for (const allowsSecrets of [false, true]) {
      for (const platformPoolSet of [false, true]) {
        const pool = aPlatformPool({ allows: { allowsSecrets } });
        const runner = aRunner({ through: pool, host: null });

        expect(runnerMayUseSecrets({ runner, pool, platformPoolSet })).toBe(
          allowsSecrets && platformPoolSet,
        );
      }
    }
  });

  it('lets a runner of a disabled platform pool that allows secrets use them, and one of a platform pool that is gone none', () => {
    const pool = aPlatformPool({
      disabled: true,
      allows: { allowsSecrets: true },
    });
    const runner = aRunner({ through: pool, host: null });

    expect(runnerMayUseSecrets({ runner, pool, platformPoolSet: true })).toBe(
      true,
    );
    expect(
      runnerMayUseSecrets({ runner, pool: null, platformPoolSet: true }),
    ).toBe(false);
  });

  it('lets a runner of a pool or trust of the workspace use secrets, also once that is gone or while the deployment sets no platform provisioner', () => {
    for (const pool of [aPullPool(), aPushPool()]) {
      const runner = aRunner({ through: pool });

      for (const found of [
        pool,
        pool.delete(ChangeActor.spotlight(pool.workspaceId)),
        null,
      ]) {
        expect(
          runnerMayUseSecrets({ runner, pool: found, platformPoolSet: false }),
        ).toBe(true);
      }
    }

    expect(
      runnerMayUseSecrets({
        runner: aRunner({ through: aTrust() }),
        pool: null,
        platformPoolSet: false,
      }),
    ).toBe(true);
  });
});
