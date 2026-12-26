import type {
  AgreedDestinations,
  Settled,
} from '@integrations/application/services/agreed-destinations.service';
import { IntegrationsStartup } from '@integrations/integrations.startup';
import type { OnApplicationBootstrap } from '@nestjs/common';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { describe, expect, it, vi } from 'vitest';

const starting = () => {
  let now = 1000;
  const info = vi.fn();
  const error = vi.fn();
  let settle: (as: Settled) => void = () => {};
  let fail: (as: Error) => void = () => {};
  const settling = new Promise<Settled>((resolve, reject) => {
    settle = resolve;
    fail = reject;
  });
  const startup = new IntegrationsStartup(
    partial<AgreedDestinations>({ settleAll: () => settling }),
    partial<ClockPort>({ now: () => new Date(now) }),
    partial<LoggerPort>({ info, error }),
  );

  return {
    startup,
    info,
    error,
    settled: async (as: Settled) => {
      now = 1250;
      settle(as);
      await new Promise(setImmediate);
    },
    failed: async (as: Error) => {
      fail(as);
      await new Promise(setImmediate);
    },
  };
};

describe('IntegrationsStartup', () => {
  it('does not hold up the start, and says how many it decided and how long it took', async () => {
    const { startup, info, settled } = starting();

    // Nest waits for what this returns before it takes requests.
    const hook: OnApplicationBootstrap = startup;
    await hook.onApplicationBootstrap();
    expect(info).not.toHaveBeenCalled();

    await settled({ decided: 3, left: 1 });

    expect(info).toHaveBeenCalledExactlyOnceWith(
      { decided: 3, left: 1, ms: 250 },
      expect.any(String),
    );
  });

  it('says nothing where all is decided', async () => {
    const { startup, info, settled } = starting();

    startup.onApplicationBootstrap();
    await settled({ decided: 0, left: 0 });

    expect(info).not.toHaveBeenCalled();
  });

  it('starts also when it cannot decide', async () => {
    const { startup, error, failed } = starting();

    startup.onApplicationBootstrap();
    await failed(new Error('the database is away'));

    expect(error).toHaveBeenCalledOnce();
  });
});
