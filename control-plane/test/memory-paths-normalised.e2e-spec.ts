import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';

const NORMALISATION = join(
  __dirname,
  '..',
  'drizzle',
  '20261203043434_normalise_stored_memory_paths.sql',
);

let database: TestDatabase;

const run = async (statement: string): Promise<void> => {
  await database.db.execute(sql.raw(statement));
};

const BEFORE_CHECKS = "'2026-12-01 12:00+00'";

interface Stored {
  readonly repository?: string | null;
  readonly source?: 'run' | 'person';
  readonly at?: string;
  readonly runId?: string | null;
}

const memory = (
  id: string,
  paths: readonly string[],
  {
    repository = 'usespotlightai/qa-tidepool',
    source = 'run',
    at = BEFORE_CHECKS,
    runId = null,
  }: Stored = {},
): string => `
  INSERT INTO "memory" (
    "id", "workspace_id", "kind", "body", "team_id", "repository", "paths", "source",
    "approved_by_id", "approved_at", "run_id"
  ) VALUES (
    '${id}', 'ws_paths', 'rationale', 'A lesson', 'team_paths',
    ${repository === null ? 'NULL' : `'${repository}'`}, '${JSON.stringify(paths)}'::jsonb,
    '${source}', 'user_paths', ${at}, ${runId === null ? 'NULL' : `'${runId}'`}
  )`;

const proposal = (
  id: string,
  position: number,
  paths: readonly string[],
  {
    state = 'proposed',
    at = BEFORE_CHECKS,
  }: { readonly state?: 'proposed' | 'rejected'; readonly at?: string } = {},
): string => `
  INSERT INTO "memory_proposal" (
    "id", "set_id", "position", "kind", "body", "team_id", "repository", "paths", "task_id",
    "run_id", "steps", "notes", "source", "recorded_at", "state", "decided_by_id", "decided_at"
  ) VALUES (
    '${id}', 'set_paths', ${position}, 'rationale', 'A lesson', 'team_paths',
    'usespotlightai/qa-tidepool', '${JSON.stringify(paths)}'::jsonb, 'task_paths', 'run_paths',
    '[]'::jsonb, '[]'::jsonb, 'run', ${at}, '${state}',
    ${state === 'proposed' ? 'NULL, NULL' : `'user_paths', now()`}
  )`;

const stored = async (
  table: 'memory' | 'memory_proposal',
  id: string,
): Promise<{ paths: unknown; version?: number }> => {
  const result = await database.db.execute<{
    paths: unknown;
    version?: number;
  }>(
    sql.raw(
      `SELECT "paths"${table === 'memory' ? ', "version"' : ''} FROM "${table}" WHERE "id" = '${id}'`,
    ),
  );

  return result.rows[0] ?? { paths: null };
};

beforeAll(async () => {
  database = await openDatabase('memory_paths_normalised');

  await run(memory('m_clone', ['qa-tidepool/api/src/rate-limit.ts']));
  await run(memory('m_spliced', ['ingest/usespotlightai/qa-tidepool/ingest']));
  await run(
    memory('m_deep', [
      'probe/repositories/usespotlightai/qa-tidepool/probe/internal/runner/runner.go',
    ]),
  );
  await run(
    memory('m_layout', ['repositories/usespotlightai/qa-tidepool/web']),
  );
  await run(memory('m_workspace', ['workspace/qa-tidepool/cli/src']));
  await run(memory('m_case', ['Qa-Tidepool/api/src/db.ts']));
  await run(
    memory('m_repeat', [
      'qa-tidepool/api',
      'api',
      'repositories/usespotlightai/qa-tidepool',
    ]),
  );
  await run(memory('m_clean', ['api/src/db.ts', 'docs']));
  await run(memory('m_bare', ['qa-tidepool']));
  await run(memory('m_lib', ['lib/qa-tidepool/api/src']));
  await run(
    memory('m_dotted', ['my.app/src/x.ts'], { repository: 'acme/my.app' }),
  );
  await run(
    memory('m_dot_free', ['myxapp/src/x.ts'], { repository: 'acme/my.app' }),
  );
  await run(
    memory('m_checked', ['qa-tidepool/api', 'src/src'], { at: 'now()' }),
  );
  await run(
    memory(
      'm_checked_layout',
      ['repositories/usespotlightai/qa-tidepool/web'],
      {
        at: 'now()',
      },
    ),
  );
  await run(memory('m_person', ['qa-tidepool/api'], { source: 'person' }));
  await run(memory('m_team', [], { repository: null }));
  await run(
    memory('m_approved_later', ['qa-tidepool/api/src/db.ts'], {
      at: 'now()',
      runId: 'run_paths',
    }),
  );

  await run(`
    INSERT INTO "memory_proposal_set" ("id", "task_id", "workspace_id")
    VALUES ('set_paths', 'task_paths', 'ws_paths')`);
  await run(proposal('p_doubled', 0, ['api/api/test']));
  await run(proposal('p_cwd', 1, ['api/qa-tidepool/api/src']));
  await run(
    proposal('p_owner', 2, [
      'usespotlightai/qa-tidepool/web/src/api/client.ts',
    ]),
  );
  await run(
    proposal('p_whole', 3, ['repositories/usespotlightai/qa-tidepool']),
  );
  await run(
    proposal('p_decided', 4, ['qa-tidepool/api'], { state: 'rejected' }),
  );
  await run(proposal('p_checked', 5, ['api/api/test'], { at: 'now()' }));

  for (const statement of (await readFile(NORMALISATION, 'utf8')).split(
    '--> statement-breakpoint',
  )) {
    if (statement.trim()) {
      await run(statement);
    }
  }
});

afterAll(async () => {
  await database.close();
});

describe('normalising stored memory paths', () => {
  it('rewrites a memory path to where it is in the repository', async () => {
    expect(await stored('memory', 'm_clone')).toEqual({
      paths: ['api/src/rate-limit.ts'],
      version: 1,
    });
    expect((await stored('memory', 'm_spliced')).paths).toEqual(['ingest']);
    expect((await stored('memory', 'm_deep')).paths).toEqual([
      'probe/internal/runner/runner.go',
    ]);
    expect((await stored('memory', 'm_layout')).paths).toEqual(['web']);
    expect((await stored('memory', 'm_workspace')).paths).toEqual(['cli/src']);
    expect((await stored('memory', 'm_case')).paths).toEqual(['api/src/db.ts']);
  });

  it('keeps one of each path in order, and drops a path that names the whole repository', async () => {
    expect((await stored('memory', 'm_repeat')).paths).toEqual(['api']);
  });

  it('leaves a clean path, and its version, alone', async () => {
    expect(await stored('memory', 'm_clean')).toEqual({
      paths: ['api/src/db.ts', 'docs'],
      version: 0,
    });
  });

  it('keeps a path that reading would leave empty, or that only looks like the repository spliced in', async () => {
    expect((await stored('memory', 'm_bare')).paths).toEqual(['qa-tidepool']);
    expect((await stored('memory', 'm_lib')).paths).toEqual([
      'lib/qa-tidepool/api/src',
    ]);
  });

  it('only strips <owner>/<name> from a path the runner checked or a person wrote', async () => {
    expect(await stored('memory', 'm_checked')).toEqual({
      paths: ['qa-tidepool/api', 'src/src'],
      version: 0,
    });
    expect((await stored('memory', 'm_checked_layout')).paths).toEqual(['web']);
    expect((await stored('memory', 'm_person')).paths).toEqual([
      'qa-tidepool/api',
    ]);
    expect((await stored('memory', 'm_team')).paths).toEqual([]);
  });

  it('reads a memory approved after the cut-off by when its run proposed it', async () => {
    expect((await stored('memory', 'm_approved_later')).paths).toEqual([
      'api/src/db.ts',
    ]);
  });

  it('reads a repository name literally', async () => {
    expect((await stored('memory', 'm_dotted')).paths).toEqual(['src/x.ts']);
    expect((await stored('memory', 'm_dot_free')).paths).toEqual([
      'myxapp/src/x.ts',
    ]);
  });

  it('rewrites the paths of proposals awaiting a decision only', async () => {
    expect((await stored('memory_proposal', 'p_doubled')).paths).toEqual([
      'api/test',
    ]);
    expect((await stored('memory_proposal', 'p_cwd')).paths).toEqual([
      'api/src',
    ]);
    expect((await stored('memory_proposal', 'p_owner')).paths).toEqual([
      'web/src/api/client.ts',
    ]);
    expect((await stored('memory_proposal', 'p_whole')).paths).toEqual([]);
    expect((await stored('memory_proposal', 'p_decided')).paths).toEqual([
      'qa-tidepool/api',
    ]);
    expect((await stored('memory_proposal', 'p_checked')).paths).toEqual([
      'api/api/test',
    ]);
  });
});
