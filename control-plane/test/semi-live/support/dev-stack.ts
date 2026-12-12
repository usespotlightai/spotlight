import { readFileSync } from 'node:fs';

import { nonEmpty } from '@shared-kernel/domain/non-empty';

import type { SemiLiveSettings } from './settings';

/**
 * What the semi-live suite takes from the dev stack: its database, opened read-only, and the harness credential its
 * runners use. Neither value is ever printed, logged or written to a report.
 */
export interface DevStack {
  readonly databaseUrl: string;
  readonly oauthToken: string;
}

const ENV_FILE = 'SPOTLIGHT_SEMI_LIVE_ENV_FILE';

const DATABASE_URL = 'SPOTLIGHT_SEMI_LIVE_DATABASE_URL';

const valuesOf = (file: string): ReadonlyMap<string, string> =>
  new Map(
    readFileSync(file, 'utf8')
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !line.startsWith('#'))
      .flatMap((line) => {
        const at = line.indexOf('=');

        return at > 0
          ? [
              [
                line.slice(0, at).trim(),
                line
                  .slice(at + 1)
                  .trim()
                  .replace(/^(['"])(.*)\1$/, '$2'),
              ] as const,
            ]
          : [];
      }),
  );

// The compose file names the database host `db`; from the machine it is the published port on localhost.
const fromTheMachine = (url: string): string => {
  const parsed = new URL(url);

  if (parsed.hostname === 'db') {
    parsed.hostname = 'localhost';
  }

  return parsed.toString();
};

/** Every transaction on the connection is read-only: the suite cannot write to the dev stack's database. */
const readOnly = (url: string): string => {
  const parsed = new URL(url);

  parsed.searchParams.set('options', '-c default_transaction_read_only=on');

  return parsed.toString();
};

export const devStackOf = (settings: SemiLiveSettings): DevStack => {
  const file = settings.envFile;

  if (!nonEmpty(file)) {
    throw new Error(
      `Set ${ENV_FILE} to the dev stack's .env file (it holds DATABASE_URL and CLAUDE_CODE_OAUTH_TOKEN)`,
    );
  }

  const values = valuesOf(file);
  const database = settings.databaseUrl ?? values.get('DATABASE_URL');
  const token = values.get('CLAUDE_CODE_OAUTH_TOKEN');

  if (!nonEmpty(database)) {
    throw new Error(`${file} has no DATABASE_URL; set ${DATABASE_URL}`);
  }
  if (!nonEmpty(token)) {
    throw new Error(`${file} has no CLAUDE_CODE_OAUTH_TOKEN`);
  }

  return {
    databaseUrl: readOnly(fromTheMachine(database)),
    oauthToken: token,
  };
};
