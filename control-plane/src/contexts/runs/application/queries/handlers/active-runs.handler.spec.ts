import {
  leasing,
  NOW,
  runOf,
  SHARED_TOKEN,
  sharedEgress,
} from '@runs/application/commands/handlers/egress-handlers.fake-spec';
import type {
  ReviewWorkLease,
  ReviewWorkPort,
} from '@runs/application/ports/review-work.port';
import { ActiveRunsQuery } from '@runs/application/queries/egress.queries';
import {
  ActiveRunsHandler,
  MAX_RUNS_AT_ONCE,
} from '@runs/application/queries/handlers/active-runs.handler';
import type { EgressSecretFetches } from '@runs/application/services/egress-secret-fetches.service';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { describe, expect, it } from 'vitest';

const checker = (
  authorized: Record<string, ReturnType<typeof runOf>[1]>,
  leased: readonly string[],
  checksLeased: readonly string[] = [],
  withdrawn: readonly string[] = [],
) =>
  new ActiveRunsHandler(
    sharedEgress(authorized),
    partial<EgressSecretFetches>(leasing(leased, leased, withdrawn)),
    partial<ReviewWorkPort>({
      isLeasedBy: async (lease: ReviewWorkLease) =>
        checksLeased.includes(`${lease.kind}:${lease.id.value}`),
    }),
    partial<ClockPort>({ now: () => NOW }),
  );

describe('ActiveRunsHandler', () => {
  it('answers the credentials whose runner still leases its run or check, or has no work yet', async () => {
    const handler = checker(
      Object.fromEntries([
        runOf('leased', 'run_1'),
        runOf('ended', 'run_2'),
        runOf('waiting', 'run_3', null),
        runOf('checking', 'run_4', { kind: 'check', id: 'stack_1' }),
        runOf('checked', 'run_5', { kind: 'check', id: 'stack_2' }),
      ]),
      ['run_1'],
      ['check:stack_1'],
    );

    await expect(
      handler.execute(
        new ActiveRunsQuery(SHARED_TOKEN, [
          'leased',
          'ended',
          'waiting',
          'checking',
          'checked',
          'unknown',
          'leased',
        ]),
      ),
    ).resolves.toEqual({
      outcome: 'checked',
      active: ['leased', 'waiting', 'checking'],
    });
  });

  it('leaves out a run that may not use its secrets any more, so that egress drops them and asks again', async () => {
    const handler = checker(
      Object.fromEntries([
        runOf('allowed', 'run_1'),
        runOf('withdrawn', 'run_2'),
        runOf('waiting', 'run_2', null),
        runOf('checking', 'run_2', { kind: 'check', id: 'stack_1' }),
      ]),
      ['run_1', 'run_2'],
      ['check:stack_1'],
      ['runner_run_2'],
    );

    await expect(
      handler.execute(
        new ActiveRunsQuery(SHARED_TOKEN, [
          'allowed',
          'withdrawn',
          'waiting',
          'checking',
        ]),
      ),
    ).resolves.toEqual({
      outcome: 'checked',
      active: ['allowed', 'waiting', 'checking'],
    });
  });

  it('asks about a push diff as a diff, never as a check of the same id', async () => {
    const handler = checker(
      Object.fromEntries([
        runOf('diffing', 'run_1', { kind: 'diff', id: 'diff_1' }),
        runOf('diffed', 'run_2', { kind: 'diff', id: 'diff_2' }),
        runOf('checking', 'run_3', { kind: 'check', id: 'diff_1' }),
      ]),
      [],
      ['diff:diff_1', 'check:diff_2'],
    );

    await expect(
      handler.execute(
        new ActiveRunsQuery(SHARED_TOKEN, ['diffing', 'diffed', 'checking']),
      ),
    ).resolves.toEqual({ outcome: 'checked', active: ['diffing'] });
  });

  it('rejects an unknown egress token', async () => {
    await expect(
      checker({}, []).execute(new ActiveRunsQuery('other', ['leased'])),
    ).resolves.toEqual({ outcome: 'unauthorized' });
  });

  it('rejects more credentials than it allows at once, so egress sends them in batches', async () => {
    const many = Array.from(
      { length: MAX_RUNS_AT_ONCE + 1 },
      (_, at) => `credential_${at}`,
    );

    await expect(
      checker({}, []).execute(new ActiveRunsQuery(SHARED_TOKEN, many)),
    ).resolves.toEqual({ outcome: 'too-many', max: MAX_RUNS_AT_ONCE });
  });
});
