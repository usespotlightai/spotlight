import { ReadinessChecks } from '@platform/health/readiness-checks';
import { HealthController } from '@platform/http/controllers/health.controller';
import type { HostResolution } from '@platform/outbound/host-resolution';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import type { Response } from 'express';
import { describe, expect, it, vi } from 'vitest';

const probed = (stuck: () => boolean) => {
  const logger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  };
  const status = vi.fn();
  const controller = new HealthController(
    new ReadinessChecks(),
    partial<HostResolution>({ stuck }),
    logger,
  );
  const res = partial<Response>({ status });

  return { probe: () => controller.handle(res), status, logger };
};

describe('HealthController', () => {
  it('reports a live process as ok', () => {
    const { probe, status } = probed(() => false);

    expect(probe()).toEqual({ status: 'ok' });
    expect(status).toHaveBeenCalledWith(200);
  });

  // The incident: the long-lived process resolved no name for 40 minutes, and nothing restarted it (R11-P1-94).
  it('reports a process whose name lookups are stuck as unhealthy, so the orchestrator restarts it', () => {
    const { probe, status } = probed(() => true);

    expect(probe()).toEqual({ status: 'stuck' });
    expect(status).toHaveBeenCalledWith(503);
  });

  it('says why once, not at every probe', () => {
    const { probe, logger } = probed(() => true);

    probe();
    probe();

    expect(logger.error).toHaveBeenCalledTimes(1);
  });
});
