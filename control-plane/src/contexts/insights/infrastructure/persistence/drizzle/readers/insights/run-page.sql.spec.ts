import {
  type RunFilterInput,
  runFilterOf,
} from '@insights/domain/services/run-filter';
import { runPageIn } from '@insights/infrastructure/persistence/drizzle/readers/insights/run-page.sql';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { drizzle } from 'drizzle-orm/pg-proxy';
import { describe, expect, it } from 'vitest';

const WINDOW = {
  from: new Date('2026-11-20T00:00:00.000Z'),
  to: new Date('2026-11-27T00:00:00.000Z'),
};

const ANY = { kind: 'any' } as const;

// The part of the listing's query that narrows it by outcome, with its values in place.
const narrowedBy = async (outcome: string): Promise<string> => {
  const queries: string[] = [];
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- reads the SQL it is asked to run
  const db = drizzle(async (query, values) => {
    queries.push(
      query.replaceAll(/\$(\d+)/g, (_, at) => `'${values[Number(at) - 1]}'`),
    );
    return { rows: [] };
  }) as unknown as DrizzleDatabase;

  await runPageIn(db, {
    window: {
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of('team_1'),
      ...WINDOW,
    },
    filter: runFilterOf(
      partial<RunFilterInput>({
        lineId: null,
        stationId: null,
        outcome,
        harness: null,
        model: ANY,
        repository: ANY,
        fingerprint: null,
        taskId: null,
        taskIds: null,
        personId: null,
        day: null,
        week: null,
        skillEnabled: null,
        skillUsed: null,
        server: null,
        serverFailed: null,
        failedAfter: null,
        dismissedTool: null,
        dismissedServer: ANY,
        pullRequestState: null,
        humanAction: null,
        resolution: null,
        asked: false,
      }),
      WINDOW,
    ),
    offset: 0,
    limit: 10,
  });

  const [counting = ''] = queries;
  const plain = counting.replaceAll('"run_fact".', '').replaceAll('"', '');

  return /ended_at < '[^']*'\) and (.*)\)$/.exec(plain)?.[1] ?? plain;
};

describe('the runs listed for an outcome', () => {
  it('lists as failed those that ended failed, and those that timed out however they then ended', async () => {
    expect(await narrowedBy('failed')).toBe(
      "(ending = 'failed' or (ending in ('failed', 'exhausted', 'cancelled') and failure = 'timed-out'))",
    );
  });

  it.each(['completed', 'stopped', 'exhausted', 'cancelled', 'superseded'])(
    'lists for %s only the runs that ended so',
    async (outcome) => {
      expect(await narrowedBy(outcome)).toBe(`ending = '${outcome}'`);
    },
  );
});
