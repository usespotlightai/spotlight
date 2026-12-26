// Which search settings hold at a station, of those that its line and its own block write.
//
//   the line writes a month of 5, the station only an objective   // → taken: Spotlight sizes the ceiling within the month
//   the line writes a month of 5, the station a ceiling of 6      // → refused at the station's ceiling
//   the line writes a ceiling of 20, the station one of 3         // → 3 holds, and it is the station's
import { LineViewMapper } from '@lines/application/mappers/line-view.mapper';
import { canaryTermsFor } from '@lines/application/ports/canary-terms.fake-spec';
import { createLine } from '@lines/domain/services/reconcile-line';
import { renderLine } from '@lines/infrastructure/lines/line-definition.render';
import { LineCompiler } from '@lines/infrastructure/lines/line.compile';
import { changeActorIn } from '@shared-kernel/domain/value-objects/change-actor.fake-spec';
import { dottedOf } from '@shared-kernel/domain/value-objects/field-path.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

const HOUR = 60 * 60_000;

const DAY = 24 * HOUR;

// What a line and a station can both write. A setting that is left out is not there.
interface Written {
  readonly ceiling?: number;
  readonly period?: string;
  readonly cooldown?: string;
  readonly enabled?: boolean;
  readonly onAlert?: boolean;
  readonly requestsPerDay?: number;
}

interface OfLine extends Written {
  readonly monthlyCeiling?: number;
  readonly canaryMonthlyCeiling?: number;
}

interface OfStation extends Written {
  readonly objective: 'cost';
}

interface Settings {
  readonly line: OfLine;
  // Null where the station has no search block at all.
  readonly station: OfStation | null;
}

const LINE_CEILINGS = [{}, { ceiling: 4 }, { ceiling: 20 }] as const;

// A ceiling may equal its month: 6 and 8 are ceilings of the station too.
const MONTHS = [
  {},
  { monthlyCeiling: 5 },
  { monthlyCeiling: 6 },
  { monthlyCeiling: 50 },
] as const;

const CANARY_MONTHS = [{}, { canaryMonthlyCeiling: 8 }] as const;

const STATION_CEILINGS = [
  {},
  { ceiling: 3 },
  { ceiling: 6 },
  { ceiling: 8 },
  { ceiling: 30 },
] as const;

const TIMES = [
  {},
  { period: '1d' },
  { cooldown: '12h' },
  { cooldown: '10d' },
  { period: '2d', cooldown: '48h' },
] as const;

const LENGTHS = new Map(
  Object.entries({
    '12h': 12 * HOUR,
    '1d': DAY,
    '48h': 2 * DAY,
    '2d': 2 * DAY,
    '3d': 3 * DAY,
    '7d': 7 * DAY,
    '10d': 10 * DAY,
  }),
);

const TOGGLES = [
  { line: {}, station: {} },
  {
    line: { enabled: false, onAlert: false, requestsPerDay: 5 },
    station: {},
  },
  {
    line: {},
    station: { enabled: false, onAlert: false, requestsPerDay: 7 },
  },
  {
    line: { enabled: false, onAlert: false, requestsPerDay: 5 },
    station: { enabled: true, onAlert: true, requestsPerDay: 2 },
  },
] as const;

const LINES: readonly OfLine[] = LINE_CEILINGS.flatMap((ceiling) =>
  MONTHS.flatMap((month) =>
    CANARY_MONTHS.flatMap((canaryMonth) =>
      TIMES.map((times) => ({
        ...ceiling,
        ...month,
        ...canaryMonth,
        ...times,
      })),
    ),
  ),
);

const STATIONS: readonly OfStation[] = STATION_CEILINGS.flatMap((ceiling) =>
  TIMES.map((times) => ({ objective: 'cost' as const, ...ceiling, ...times })),
);

const HISTORIES: readonly Settings[] = LINES.flatMap((line) => [
  { line, station: null },
  ...TOGGLES.flatMap((toggles) =>
    STATIONS.map((station) => ({
      line: { ...line, ...toggles.line },
      station: { ...station, ...toggles.station },
    })),
  ),
]);

interface InForce {
  readonly enabled: boolean;
  readonly onAlert: boolean;
  readonly requestsPerDay: number;
  readonly period: number;
  readonly cooldown: number;
  // Null where nobody writes one: Spotlight sizes it.
  readonly ceiling: number | null;
  readonly ceilingOnStation: boolean;
  readonly monthlyCeiling: number | null;
  readonly canaryMonthlyCeiling: number | null;
  readonly objective: 'cost' | null;
}

type Expected =
  | { readonly refusedAt: readonly string[] }
  | { readonly holds: InForce };

const lengthOf = (written: string): number => {
  const length = LENGTHS.get(written);

  if (length === undefined) {
    throw new Error(`No length for ${written}`);
  }

  return length;
};

// The rule: the station's own setting, else the line's, else Spotlight's.
const holding = ({ line, station }: Settings): InForce => ({
  enabled: station?.enabled ?? line.enabled ?? true,
  onAlert: station?.onAlert ?? line.onAlert ?? true,
  requestsPerDay: station?.requestsPerDay ?? line.requestsPerDay ?? 3,
  period: lengthOf(station?.period ?? line.period ?? '7d'),
  cooldown: lengthOf(station?.cooldown ?? line.cooldown ?? '3d'),
  ceiling: station?.ceiling ?? line.ceiling ?? null,
  ceilingOnStation: station?.ceiling !== undefined,
  monthlyCeiling: line.monthlyCeiling ?? null,
  canaryMonthlyCeiling: line.canaryMonthlyCeiling ?? null,
  objective: station?.objective ?? null,
});

// The rule: a ceiling that somebody wrote fits in the months the line writes, and no cooldown is longer than its period.
const wrongIn = (held: InForce): readonly string[] => [
  ...(held.ceiling !== null &&
  held.ceiling >
    Math.min(
      held.monthlyCeiling ?? Infinity,
      held.canaryMonthlyCeiling ?? Infinity,
    )
    ? ['ceiling']
    : []),
  ...(held.cooldown > held.period ? ['cooldown'] : []),
];

const model = (settings: Settings): Expected => {
  const ofLine = wrongIn(holding({ line: settings.line, station: null }));

  if (ofLine.length > 0) {
    return { refusedAt: ofLine.map((field) => `search.${field}`) };
  }

  const holds = holding(settings);
  const ofStation = wrongIn(holds);

  return ofStation.length > 0
    ? { refusedAt: ofStation.map((field) => `stations.1.search.${field}`) }
    : { holds };
};

const compiler = new LineCompiler(canaryTermsFor());

const definitionOf = ({ line, station }: Settings) => ({
  key: 'delivery',
  name: 'Delivery',
  search: line,
  stations: [
    { key: 'backlog', name: 'Backlog', kind: 'backlog', passesTo: ['build'] },
    {
      key: 'build',
      name: 'Build',
      prompt: 'Do the work.',
      ends: true,
      ...(station ? { search: station } : {}),
    },
    { key: 'completed', name: 'Completed', kind: 'completed' },
  ],
});

const readOf = (definition: unknown) => {
  const compiled = compiler.compile(definition);

  if (!compiled.ok) {
    return {
      refusedAt: compiled.problems.map(({ field }) => dottedOf(field)),
      definition: null,
      stations: null,
    };
  }

  let ids = 0;
  const line = createLine({
    identity: {
      id: LineId.of('line_1'),
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of('team_1'),
    },
    plan: compiled.line,
    newId: () => `id_${(ids += 1)}`,
    by: changeActorIn(),
  });

  return {
    refusedAt: null,
    definition: renderLine(line),
    stations: LineViewMapper.of(line, { sha256: (text) => text }).stations.map(
      ({ search }) =>
        search && {
          enabled: search.enabled,
          onAlert: search.onAlert,
          requestsPerDay: search.requestsPerDay,
          period: search.periodMilliseconds,
          cooldown: search.cooldownMilliseconds,
          ceiling: search.ceilingSized ? null : search.ceiling,
          ceilingOnStation: search.ceilingOnStation,
          monthlyCeiling: search.monthlyCeiling,
          canaryMonthlyCeiling: search.canaryMonthlyCeiling,
          objective: search.objective,
        },
    ),
  };
};

const isOnly = (refused: unknown, at: string): boolean =>
  Array.isArray(refused) && refused.length === 1 && refused[0] === at;

const onlyAtBuild = (holds: InForce) => [null, holds, null];

oracleProperty({
  id: 'lines-search-in-force',
  law: {
    statement:
      "Of each search setting of a work station, the station's own holds, else the one of its line, else Spotlight's. A ceiling that the line or the station writes is refused where it is above a month that the line writes, and a cooldown where it is longer than the period that holds with it, each at the block that brings it about. A ceiling that nobody writes is never refused, however small the months: Spotlight sizes it. The backlog and the completed station have no search. The config that Spotlight writes of a line says the same again.",
    authority:
      "search-policy.vo.spec.ts: 'resolves a work station’s policy, the station’s own settings first', 'refuses a written search ceiling above the monthly ceiling, but not one it leaves out to be sized within the month (R11 F1)', 'finds a resolved cooldown longer than the resolved period at its cooldown' and 'resolves no policy for a backlog or the completed station'. line.response.dto.ts, on the ceiling: 'Null when left out: Spotlight sizes each search’s ceiling from what its plan prices, within the monthly ceiling'. line-definition.render.spec.ts: 'renders back the definition it was compiled from'.",
    limits:
      'One work station. The three switches are written together or not at all, and of the settings only a station has, just the objective. Where both a ceiling and a cooldown are wrong, one of them is named, and either will do. Left out are amounts, times and currencies that are wrong by themselves, the margin and the gate of a pattern search, and what a sized ceiling comes to, which is for Replays.',
  },
  owns: [
    'src/contexts/lines/domain/value-objects/search-policy.vo.ts#LineSearchPolicy.of',
    'src/contexts/lines/domain/value-objects/search-policy.vo.ts#LineSearchPolicy.overrideProblem',
    'src/contexts/lines/domain/value-objects/search-policy.vo.ts#LineSearchPolicy.resolvedFor',
    'src/contexts/lines/domain/value-objects/search-policy.vo.ts#LineSearchPolicy.resolved',
    'src/contexts/lines/domain/value-objects/search-policy.vo.ts#LineSearchPolicy.toPrimitives',
    'src/contexts/lines/domain/value-objects/search-policy.vo.ts#roomProblem',
    'src/contexts/lines/domain/services/line-layout.ts#searchProblem',
  ],
  histories: HISTORIES,
  label: ({ line, station }) =>
    `line ${JSON.stringify(line)}, station ${JSON.stringify(station)}`,
  resolve: (settings) => settings,
  model,
  driver: noting((settings, observe) => {
    const first = readOf(definitionOf(settings));

    observe('refused at', first.refusedAt);
    observe('stations', first.stations);
    observe(
      'read again',
      first.definition && readOf(first.definition).stations,
    );
  }),
  check: (_history, observations, expected): Verdict => {
    const refused = seen(observations, 'refused at');
    const stations = 'holds' in expected ? onlyAtBuild(expected.holds) : null;

    return (
      differs('error', 'no errors', seen(observations, 'error'), null) ??
      differs(
        'refused at',
        'a config is refused exactly where a written setting does not fit',
        'refusedAt' in expected
          ? expected.refusedAt.some((at) => isOnly(refused, at))
          : refused,
        'refusedAt' in expected ? true : null,
      ) ??
      differs(
        'stations',
        'the setting nearest to the station holds',
        seen(observations, 'stations'),
        stations,
      ) ??
      differs(
        'read again',
        'the config Spotlight writes says the same',
        seen(observations, 'read again'),
        stations,
      ) ??
      pass
    );
  },
  calibrations: [
    {
      name: 'a line without any setting is refused',
      law: 'a config is refused exactly where a written setting does not fit',
      history: { enumerated: 0 },
      corrupt: saying('refused at', ['stations.1.search.ceiling']),
    },
    {
      name: 'no station has a search',
      law: 'the setting nearest to the station holds',
      history: { enumerated: 0 },
      corrupt: saying('stations', [null, null, null]),
    },
    {
      name: 'the search is lost in the config that is written',
      law: 'the config Spotlight writes says the same',
      history: { enumerated: 0 },
      corrupt: saying('read again', [null, null, null]),
    },
  ],
});
