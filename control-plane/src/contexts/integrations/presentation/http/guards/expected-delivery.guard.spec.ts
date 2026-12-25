import { ExpectsDeliveryQuery } from '@integrations/application/queries/expects-delivery.query';
import { ExpectedDeliveryGuard } from '@integrations/presentation/http/guards/expected-delivery.guard';
import { UnauthorizedException } from '@nestjs/common';
import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host';
import type { QueryBus } from '@nestjs/cqrs';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { describe, expect, it, vi } from 'vitest';

const LARGE = {
  'content-type': 'application/json',
  'content-encoding': 'gzip',
};

const SMALL = { 'content-type': 'application/json', 'content-length': '2' };

const guarding = (expected: boolean) => {
  const execute = vi.fn(async () => expected);
  const guard = new ExpectedDeliveryGuard(partial<QueryBus>({ execute }));

  return {
    execute,
    lets: (headers: Record<string, string>, params: Record<string, string>) =>
      guard.canActivate(new ExecutionContextHost([{ headers, params }])),
  };
};

describe('ExpectedDeliveryGuard', () => {
  it('asks for whom a large delivery is, with its headers', async () => {
    const { lets, execute } = guarding(true);

    expect(
      await lets(LARGE, {
        slug: 'acme',
        teamKey: 'platform',
        integration: 'linear',
      }),
    ).toBe(true);
    expect(await lets(LARGE, { integration: 'github' })).toBe(true);
    expect(execute.mock.calls).toEqual([
      [
        new ExpectsDeliveryQuery(
          'linear',
          { slug: 'acme', teamKey: 'platform' },
          LARGE,
        ),
      ],
      [new ExpectsDeliveryQuery('github', null, LARGE)],
    ]);
  });

  it('keeps out a large delivery that nobody can have signed', async () => {
    await expect(
      guarding(false).lets(LARGE, { integration: 'github' }),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('asks nothing about a small one, which takes no place', async () => {
    const { lets, execute } = guarding(false);

    expect(await lets(SMALL, { integration: 'github' })).toBe(true);
    expect(execute).not.toHaveBeenCalled();
  });
});
