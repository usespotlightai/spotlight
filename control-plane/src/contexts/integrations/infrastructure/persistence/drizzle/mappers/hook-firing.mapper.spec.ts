import { toFiring } from '@integrations/infrastructure/persistence/drizzle/mappers/hook-firing.mapper';
import type { hookFiring } from '@integrations/infrastructure/persistence/drizzle/schemas/hook.schema';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { describe, expect, it } from 'vitest';

type Row = typeof hookFiring.$inferSelect;

const AT = new Date('2026-12-01T09:00:00.000Z');

const aRow = (over: Partial<Row> = {}): Row => ({
  id: 'firing_1',
  hookId: 'hook_1',
  workspaceId: 'ws_1',
  teamId: 'team_1',
  taskId: 'task_1',
  runId: null,
  runAttempt: null,
  stationKey: 'build',
  on: 'task.opened',
  occurrence: 'task_1',
  event: {},
  matched: true,
  cause: { links: [], depth: 0 },
  link: { kind: 'event', key: 'task_1', description: 'Task opened' },
  steps: [],
  state: 'pending',
  attempts: 0,
  dueAt: AT,
  claimedAt: null,
  failure: null,
  failed: null,
  skipped: null,
  firedAt: AT,
  handledAt: null,
  version: 1,
  ...over,
});

describe('toFiring', () => {
  it('reads a superseded firing with its failure', () => {
    const firing = toFiring(
      aRow({
        state: 'superseded',
        handledAt: AT,
        failure: 'superseded',
        failed: 'The task moved on.',
      }),
    );

    expect(firing.progress.kind).toBe('superseded');
    expect(firing.failure?.code).toBe('superseded');
  });

  it('takes the changed paths of a row from before it kept whether they are all for all of them', () => {
    const merged = (event: Record<string, unknown>) =>
      toFiring(
        aRow({
          on: 'pull-request.merged',
          event: {
            url: 'https://github.com/acme/api/pull/7',
            repository: 'acme/api',
            mergeCommit: 'abc123',
            ...event,
          },
        }),
      ).event.mayHaveChangedMore;

    expect(merged({})).toBe(false);
    expect(merged({ changed: ['a.ts'] })).toBe(false);
    expect(merged({ changed: ['a.ts'], changedComplete: true })).toBe(false);
    expect(merged({ changed: ['a.ts'], changedComplete: false })).toBe(true);
    expect(() => merged({ changed: ['a.ts'], changedComplete: 'no' })).toThrow(
      InconsistentStateError,
    );
  });

  it('rejects a failed firing without a failure', () => {
    expect(() => toFiring(aRow({ state: 'failed', handledAt: AT }))).toThrow(
      new InconsistentStateError(
        'hook firing',
        'failed for no reason (firing_1)',
      ),
    );
  });

  it('rejects a superseded firing without a failure', () => {
    expect(() =>
      toFiring(aRow({ state: 'superseded', handledAt: AT })),
    ).toThrow(
      new InconsistentStateError(
        'hook firing',
        'was superseded without saying so (firing_1)',
      ),
    );
  });
});
