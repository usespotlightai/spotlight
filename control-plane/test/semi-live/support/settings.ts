import { nonEmpty } from '@shared-kernel/domain/non-empty';

/** Everything a semi-live run reads from its environment, read here only. See the suite's header for each. */
export interface SemiLiveSettings {
  readonly on: boolean;
  readonly freezing: boolean;
  readonly capUsd: number;
  readonly scratch: string | null;
  readonly claude: string;
  readonly repository: string | null;
  readonly team: string | null;
  readonly parts: ReadonlySet<string>;
  readonly sides: ReadonlySet<string>;
  readonly runsPerSide: number | null;
  readonly envFile: string | null;
  readonly databaseUrl: string | null;
  readonly home: string | null;
}

const text = (name: string): string | null => {
  const value = process.env[name];

  return nonEmpty(value) ? value : null;
};

export const semiLiveSettings = (): SemiLiveSettings => ({
  on: text('SPOTLIGHT_SEMI_LIVE') === '1',
  freezing: text('SPOTLIGHT_SEMI_LIVE_FREEZE') === '1',
  capUsd: Number(text('SPOTLIGHT_SEMI_LIVE_CAP_USD') ?? '5'),
  scratch: text('SPOTLIGHT_SEMI_LIVE_SCRATCH'),
  claude: text('SPOTLIGHT_SEMI_LIVE_CLAUDE') ?? 'claude',
  repository: text('SPOTLIGHT_SEMI_LIVE_REPOSITORY'),
  team: text('SPOTLIGHT_SEMI_LIVE_TEAM'),
  parts: new Set(
    (text('SPOTLIGHT_SEMI_LIVE_PARTS') ?? 'judge,proposals')
      .split(',')
      .map((each) => each.trim()),
  ),
  sides: new Set(
    (text('SPOTLIGHT_SEMI_LIVE_SIDES') ?? 'accepted,sent-back')
      .split(',')
      .map((each) => each.trim()),
  ),
  runsPerSide:
    text('SPOTLIGHT_SEMI_LIVE_RUNS_PER_SIDE') === null
      ? null
      : Number(text('SPOTLIGHT_SEMI_LIVE_RUNS_PER_SIDE')),
  envFile: text('SPOTLIGHT_SEMI_LIVE_ENV_FILE'),
  databaseUrl: text('SPOTLIGHT_SEMI_LIVE_DATABASE_URL'),
  home: text('HOME'),
});

/** The app's own configuration reads its database from the environment; the suite points it at the dev stack. */
export const pointDatabaseAt = (url: string): void => {
  process.env.DATABASE_URL = url;
};
