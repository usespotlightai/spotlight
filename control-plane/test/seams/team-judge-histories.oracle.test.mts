// The harness profiles of a team and its judge, changed by several people: what is in force afterwards?
//
//   ada and bo both read the judge at version 1, and each changes it   // → the first counts, the second is told of 2
//   ada removes a profile, while bo makes it the judge's               // → whoever comes second is refused
//   ada changes the judge's profile, which now signs in by its sandbox // → the judge is there, and cannot judge
import { CreateHarnessProfileCommand } from '@configuration/application/commands/create-harness-profile.command';
import { DeleteHarnessProfileCommand } from '@configuration/application/commands/delete-harness-profile.command';
import { CreateHarnessProfileHandler } from '@configuration/application/commands/handlers/create-harness-profile.handler';
import { DeleteHarnessProfileHandler } from '@configuration/application/commands/handlers/delete-harness-profile.handler';
import {
  CreateTeamJudgeHandler,
  DeleteTeamJudgeHandler,
  UpdateTeamJudgeHandler,
} from '@configuration/application/commands/handlers/team-judge.handlers';
import { UpdateHarnessProfileHandler } from '@configuration/application/commands/handlers/update-harness-profile.handler';
import {
  CreateTeamJudgeCommand,
  DeleteTeamJudgeCommand,
  UpdateTeamJudgeCommand,
} from '@configuration/application/commands/team-judge.commands';
import { UpdateHarnessProfileCommand } from '@configuration/application/commands/update-harness-profile.command';
import { StationReferences } from '@configuration/application/services/station-references.service';
import { TeamJudgeReadings } from '@configuration/application/services/team-judge-readings.service';
import type { JudgeHarnessCheck } from '@configuration/domain/services/judge-harness-check';
import { KnownSecrets } from '@configuration/domain/value-objects/known-secrets.vo';
import { HarnessProfileCompiler } from '@configuration/infrastructure/profiles/harness-profile.compile';
import { teamAccess } from '@identity/application/ports/workspace-access.fake-spec';
import { actorFor } from '@shared-kernel/domain/value-objects/change-actor.fake-spec';
import { SecretName } from '@shared-kernel/domain/value-objects/secret-name.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';
import {
  type JudgeTable,
  type ProfileTable,
  TeamTables,
} from './team-profiles-in-memory';

type Key = 'careful' | 'fast';
type Kind = 'plain' | 'asking' | 'signing in by its sandbox';

const KEYS = ['careful', 'fast'] as const;

type Request =
  | { readonly does: 'add'; readonly key: Key }
  | { readonly does: 'change'; readonly key: Key; readonly to: Kind }
  | { readonly does: 'rename'; readonly key: Key }
  | { readonly does: 'remove'; readonly key: Key }
  | { readonly does: 'set the judge'; readonly on: Key }
  | {
      readonly does: 'change the judge';
      readonly on: Key;
      readonly model: string;
    }
  | { readonly does: 'remove the judge' };

const MODEL = 'claude-opus-5-5';
const OTHER_MODEL = 'claude-sonnet-5-5';
// Whatever is newest, which a judge never runs on.
const ALIAS = 'opus';

const REQUESTS: readonly Request[] = [
  { does: 'add', key: 'careful' },
  { does: 'add', key: 'fast' },
  { does: 'change', key: 'careful', to: 'asking' },
  { does: 'change', key: 'careful', to: 'signing in by its sandbox' },
  { does: 'rename', key: 'careful' },
  { does: 'remove', key: 'careful' },
  { does: 'remove', key: 'fast' },
  { does: 'set the judge', on: 'careful' },
  { does: 'set the judge', on: 'fast' },
  { does: 'change the judge', on: 'careful', model: MODEL },
  { does: 'change the judge', on: 'careful', model: OTHER_MODEL },
  { does: 'change the judge', on: 'careful', model: ALIAS },
  { does: 'change the judge', on: 'fast', model: MODEL },
  { does: 'remove the judge' },
];

const [ADD_CAREFUL, ADD_FAST, , SIGNS_IN, , , , JUDGE_CAREFUL, JUDGE_FAST] =
  REQUESTS;

const STARTS: Readonly<Record<string, readonly Request[]>> = {
  'a team with nothing': [],
  'a team with a profile': [ADD_CAREFUL],
  'a team with two profiles': [ADD_CAREFUL, ADD_FAST],
  'a team with a judge': [ADD_CAREFUL, JUDGE_CAREFUL],
  'a team with a judge and another profile': [
    ADD_CAREFUL,
    ADD_FAST,
    JUDGE_CAREFUL,
  ],
  'a team whose judge has the other profile': [
    ADD_CAREFUL,
    ADD_FAST,
    JUDGE_FAST,
  ],
  'a team whose judge cannot judge': [
    ADD_CAREFUL,
    ADD_FAST,
    JUDGE_CAREFUL,
    SIGNS_IN,
  ],
};

const WAYS = [
  'one after the other',
  'both from what they read before',
  'the first while the second waits',
  'the first once the second has read',
] as const;

interface History {
  readonly start: string;
  readonly first: Request;
  readonly second: Request;
  readonly way: (typeof WAYS)[number];
  readonly stationNames: Key | null;
}

// Who changes a profile keeps the uses of secrets as they are, and everyone else what stations name. To remove the judge
// takes no lock.
const lockOf = (request: Request): 'secret uses' | 'names' | null => {
  switch (request.does) {
    case 'add':
    case 'change':
    case 'rename':
      return 'secret uses';
    case 'remove':
    case 'set the judge':
    case 'change the judge':
      return 'names';
    case 'remove the judge':
      return null;
  }
};

// One that takes the same lock waits until the other is through.
const canHappen = ({ first, second, way }: History): boolean =>
  way !== 'the first once the second has read' ||
  lockOf(first) === null ||
  lockOf(first) !== lockOf(second);

const HISTORIES: readonly History[] = Object.keys(STARTS)
  .flatMap((start) =>
    REQUESTS.flatMap((first) =>
      REQUESTS.flatMap((second) =>
        WAYS.flatMap((way) =>
          [null, 'careful' as const].map((stationNames) => ({
            start,
            first,
            second,
            way,
            stationNames,
          })),
        ),
      ),
    ),
  )
  .filter(canHappen);

const said = (request: Request): string => {
  switch (request.does) {
    case 'add':
    case 'remove':
      return `${request.does} ${request.key}`;
    case 'change':
      return `make ${request.key} ${request.to}`;
    case 'rename':
      return `rename ${request.key}`;
    case 'set the judge':
      return `set the judge on ${request.on}`;
    case 'change the judge':
      return `change the judge to ${request.on} with ${request.model}`;
    case 'remove the judge':
      return request.does;
  }
};

// What a person read of a thing: which one it is, and at what version.
interface Read {
  readonly id: string;
  readonly version: number;
}

type Reads = Readonly<Record<Key | 'judge', Read | null>>;

interface OwedProfile extends Read {
  readonly kind: Kind;
}

interface OwedJudge extends Read {
  readonly on: Key;
  readonly model: string;
}

interface Owed {
  readonly careful: OwedProfile | null;
  readonly fast: OwedProfile | null;
  readonly judge: OwedJudge | null;
  readonly made: { readonly profile: number; readonly judge: number };
  readonly told: readonly string[];
}

const NOTHING: Owed = {
  careful: null,
  fast: null,
  judge: null,
  made: { profile: 0, judge: 0 },
  told: [],
};

type Answer = Readonly<Record<string, unknown>> | null;

interface Step {
  readonly answers: readonly Answer[];
  readonly after: Owed;
}

const readsOf = ({ careful, fast, judge }: Owed): Reads => ({
  careful: careful && { id: careful.id, version: careful.version },
  fast: fast && { id: fast.id, version: fast.version },
  judge: judge && { id: judge.id, version: judge.version },
});

const about = (request: Request): Key | 'judge' =>
  'key' in request ? request.key : 'judge';

const INVALID: Answer = { outcome: 'invalid' };
const IN_USE: Answer = { outcome: 'in-use' };

// What the judge could not start with, whoever asks.
const unfit = (owed: Owed, on: Key, model: string): boolean => {
  const profile = owed[on];

  return (
    profile === null ||
    profile.kind === 'signing in by its sandbox' ||
    model === ALIAS
  );
};

const refusal = (
  request: Request,
  owed: Owed,
  stationNames: Key | null,
): Answer => {
  switch (request.does) {
    case 'add':
    case 'change':
    case 'remove the judge':
      return null;
    case 'rename':
      return INVALID;
    case 'remove':
      return stationNames === request.key || owed.judge?.on === request.key
        ? IN_USE
        : null;
    case 'set the judge':
      return unfit(owed, request.on, MODEL) ? INVALID : null;
    case 'change the judge':
      return unfit(owed, request.on, request.model) ? INVALID : null;
  }
};

const applied = (
  request: Request,
  owed: Owed,
  reads: Reads,
  stationNames: Key | null,
): Step => {
  const thing = about(request);
  const refused = refusal(request, owed, stationNames);
  const told = (what: string) => [...owed.told, what];

  if (request.does === 'add' || request.does === 'set the judge') {
    const kind = request.does === 'add' ? 'profile' : 'judge';
    const id = `${kind}_${owed.made[kind] + 1}`;
    const counted = { ...owed.made, [kind]: owed.made[kind] + 1 };
    const there = owed[thing] !== null;

    if (there || refused) {
      return {
        answers: [
          ...(there ? [{ outcome: 'already-exists' }] : []),
          ...(refused ? [refused] : []),
        ],
        after: owed,
      };
    }

    const made = { id, version: 1 };

    return {
      answers: [{ outcome: 'created', id }],
      after:
        request.does === 'add'
          ? {
              ...owed,
              [request.key]: { ...made, kind: 'plain' },
              made: counted,
              told: told(`HarnessProfileCreated ${id}`),
            }
          : {
              ...owed,
              judge: { ...made, on: request.on, model: MODEL },
              made: counted,
              told: told(`TeamJudgeCreated ${id}`),
            },
    };
  }

  const read = reads[thing];
  const now = owed[thing];

  if (read === null) {
    return { answers: [null], after: owed };
  }
  if (now?.id !== read.id || now.version !== read.version) {
    // Someone who is late and refused anyway may be told either.
    return {
      answers: [
        now?.id === read.id
          ? { outcome: 'version-conflict', currentVersion: now.version }
          : null,
        ...(refused ? [refused] : []),
      ],
      after: owed,
    };
  }
  if (refused) {
    return { answers: [refused], after: owed };
  }

  const { id, version } = now;
  const next = { id, version: version + 1 };

  switch (request.does) {
    case 'change':
      return {
        answers: [{ outcome: 'updated', id }],
        after: {
          ...owed,
          [request.key]: { ...next, kind: request.to },
          told: told(`HarnessProfileUpdated ${id}`),
        },
      };
    case 'change the judge': {
      const same =
        owed.judge?.on === request.on && owed.judge.model === request.model;

      return {
        answers: [{ outcome: 'updated', id }],
        after: {
          ...owed,
          judge: { ...next, on: request.on, model: request.model },
          told: same ? owed.told : told(`TeamJudgeUpdated ${id}`),
        },
      };
    }
    case 'rename':
    case 'remove':
      return {
        answers: [{ outcome: 'deleted' }],
        after: {
          ...owed,
          [thing]: null,
          told: told(`HarnessProfileDeleted ${id}`),
        },
      };
    case 'remove the judge':
      return {
        answers: [{ outcome: 'deleted' }],
        after: { ...owed, judge: null, told: told(`TeamJudgeDeleted ${id}`) },
      };
  }
};

const SECRETS: Readonly<Record<Kind, readonly string[]>> = {
  plain: [],
  asking: [],
  'signing in by its sandbox': ['KEY'],
};

const inForce = ({ judge, ...profiles }: Owed): unknown => {
  if (judge === null) {
    return { status: 'unset' };
  }

  const { on, model } = judge;
  const setting = {
    harness: 'claude-code',
    profile: on,
    model,
    effort: 'high',
  };

  return unfit({ judge, ...profiles }, on, model)
    ? { status: 'unusable', judge: setting }
    : {
        status: 'set',
        judge: setting,
        profile: on,
        asks: profiles[on]?.kind === 'asking',
      };
};

const kept = (owed: Owed) => ({
  profiles: KEYS.flatMap((key) => {
    const profile = owed[key];

    return profile
      ? [
          {
            key,
            id: profile.id,
            version: profile.version,
            sandbox: SECRETS[profile.kind],
          },
        ]
      : [];
  }),
  judge: owed.judge && { id: owed.judge.id, version: owed.judge.version },
});

const TEAM = TeamId.of('team_1');
const ADA = actorFor('user_1');

const definitionOf = (key: string, kind: Kind) => ({
  key,
  permissions: { allow: ['read'], ask: kind === 'asking' ? ['edit'] : [] },
  ...(kind === 'signing in by its sandbox'
    ? { env: { ANTHROPIC_API_KEY: 'KEY' } }
    : {}),
});

const judgeOn = (profile: Key, model: string) => ({
  harness: 'claude-code',
  profile,
  model,
  effort: 'high',
});

const HARNESSES: JudgeHarnessCheck = {
  problemOf: () => null,
  keysOf: () => ['ANTHROPIC_API_KEY'],
  toolsIn: () => [],
};

const compiler = new HarnessProfileCompiler({
  review: () => ({ problems: [], warnings: [] }),
});

const KEY = SecretName.of('KEY');

const teams = {
  find: async () => ({
    id: TEAM,
    workspaceId: WorkspaceId.of('ws_1'),
    key: 'core',
    name: 'Core',
    members: [],
  }),
  inWorkspace: async () => [],
};

const handlersOver = (
  tables: TeamTables,
  profiles: ProfileTable,
  judges: JudgeTable,
  stationNames: Key | null,
) => {
  const access = teamAccess(TEAM);
  const secrets = {
    ofTeam: async () => [KEY],
    known: async () =>
      KnownSecrets.of({ existing: [KEY], sandboxSecrets: [KEY] }),
  };
  const references = new StationReferences(
    {
      onTeam: async (_team, reference) =>
        reference === 'profile' && stationNames !== null
          ? [{ name: stationNames, line: 'delivery', station: 'build' }]
          : [],
    },
    tables.stationReferences,
  );

  return {
    add: new CreateHarnessProfileHandler(
      access,
      teams,
      compiler,
      secrets,
      tables.secretUses,
      profiles,
      tables.creates,
      tables,
      tables,
    ),
    change: new UpdateHarnessProfileHandler(
      access,
      compiler,
      secrets,
      tables.secretUses,
      profiles,
      tables,
    ),
    remove: new DeleteHarnessProfileHandler(
      access,
      profiles,
      references,
      judges,
      tables,
    ),
    judge: new CreateTeamJudgeHandler(
      access,
      teams,
      profiles,
      references,
      HARNESSES,
      judges,
      tables.creates,
      tables,
      tables,
    ),
    judgeAgain: new UpdateTeamJudgeHandler(
      access,
      profiles,
      references,
      HARNESSES,
      judges,
      tables,
    ),
    judgeNoMore: new DeleteTeamJudgeHandler(access, judges, tables),
  };
};

const NONE: Read = { id: 'id_none', version: 1 };

const sent = async (
  handlers: ReturnType<typeof handlersOver>,
  request: Request,
  reads: Reads,
  by: string,
): Promise<Answer> => {
  const read = reads[about(request)] ?? NONE;
  const outcome = await (() => {
    switch (request.does) {
      case 'add':
        return handlers.add.execute(
          new CreateHarnessProfileCommand(
            TEAM.value,
            ADA,
            by,
            definitionOf(request.key, 'plain'),
          ),
        );
      case 'change':
        return handlers.change.execute(
          new UpdateHarnessProfileCommand(
            read.id,
            ADA,
            read.version,
            definitionOf(request.key, request.to),
          ),
        );
      case 'rename':
        return handlers.change.execute(
          new UpdateHarnessProfileCommand(
            read.id,
            ADA,
            read.version,
            definitionOf('renamed', 'plain'),
          ),
        );
      case 'remove':
        return handlers.remove.execute(
          new DeleteHarnessProfileCommand(read.id, ADA, read.version),
        );
      case 'set the judge':
        return handlers.judge.execute(
          new CreateTeamJudgeCommand(
            TEAM.value,
            ADA,
            by,
            judgeOn(request.on, MODEL),
          ),
        );
      case 'change the judge':
        return handlers.judgeAgain.execute(
          new UpdateTeamJudgeCommand(
            read.id,
            ADA,
            read.version,
            judgeOn(request.on, request.model),
          ),
        );
      case 'remove the judge':
        return handlers.judgeNoMore.execute(
          new DeleteTeamJudgeCommand(read.id, ADA, read.version),
        );
    }
  })();

  if (outcome === null) {
    return null;
  }

  return {
    outcome: outcome.outcome,
    ...('currentVersion' in outcome
      ? { currentVersion: outcome.currentVersion }
      : {}),
    ...('id' in outcome ? { id: outcome.id } : {}),
  };
};

const within = (answers: readonly Answer[], answer: unknown): unknown =>
  answers.some((each) => isSame(each, answer)) ? answer : answers[0];

// The ids as the model counts them, by the order in which their things were made.
const counted = (told: readonly string[]): ReadonlyMap<string, string> => {
  const made = { profile: 0, judge: 0 };

  return new Map(
    told.flatMap((each): [string, string][] => {
      const [event, id] = each.split(' ');

      if (!event.endsWith('Created')) {
        return [];
      }

      const kind = event === 'TeamJudgeCreated' ? 'judge' : 'profile';

      made[kind] += 1;

      return [[id, `${kind}_${made[kind]}`]];
    }),
  );
};

interface Expected {
  readonly first: readonly Answer[];
  readonly second: readonly Answer[];
  readonly kept: unknown;
  readonly inForce: unknown;
  readonly told: readonly string[];
}

// What may come out: of the first and then the second, and where nothing tells who came first, also the other way round.
type Orders = readonly Expected[];

const endOf = (
  first: readonly Answer[],
  second: readonly Answer[],
  after: Owed,
): Expected => ({
  first,
  second,
  kept: kept(after),
  inForce: inForce(after),
  told: [...after.told].sort(),
});

const isSame = (one: unknown, other: unknown): boolean =>
  JSON.stringify(one) === JSON.stringify(other);

oracleProperty({
  id: 'team-judge-histories',
  law: {
    statement:
      'Of two people who change a profile or the judge of a team, each is answered as though one came after the other, and what is kept is what that order leaves. A change or a removal counts only for the version that the person read: a later version is told, and a thing that is gone, also when another has its key by now, is not found. A team has one judge, and one profile of a key. A profile stays while a station names it or the judge has it, and its key never changes. A judge is set only on a profile that the team has, that does not sign in by its sandbox, and on a named model. After every order the judge in force is the one that was set last, with its profile as it is now, or it says that it cannot judge, or there is none. Each change is told once, and what was refused or changed nothing is not told.',
    authority:
      "The titles of team-judge.aggregate.spec.ts: 'refuses a profile the team does not have', 'refuses a profile whose harness sign-in only reaches the sandbox, which a judge does not get', 'refuses a model alias, which drifts to whatever model is newest', 'records a change of judge, and nothing for the same one', and 'checks the version it was read at'. team-judge-readings.service.spec.ts: 'reads no judge, and never a default, for a team that set none', and 'reads the judge with the profile it runs with'. station-reference-locks.port.ts: 'no other one changes what the stations, the judge or the hooks of the team name, or deletes what they can name'. harness-profile.aggregate.ts: 'Deletes the profile, unless a station names it or the team's judge runs with it.'",
    limits:
      'The tables are in memory, with the versions and the two locks that the database has: one on the uses of secrets, for who adds or changes a profile, and one on what stations name, for who removes a profile, or sets or changes the judge, and what is saved before a failure is not taken back. The first request comes while the second waits for its lock, or where its transaction starts if it takes none, and is through before the second goes on. Where they take different locks, or one takes none, it also comes once the second has read all that it goes by; then either may count as the first. It does not come between two reads of one request. Whether a change is late or refused for another reason may be said in either order. Secrets, permissions, repeated requests, what else a harness refuses, and what lines and runs do with a profile are not covered.',
  },
  owns: [
    'src/contexts/configuration/domain/aggregates/team-judge.aggregate.ts#TeamJudge',
    'src/contexts/configuration/domain/aggregates/harness-profile.aggregate.ts#HarnessProfile',
    'src/contexts/configuration/application/commands/handlers/team-judge.handlers.ts#CreateTeamJudgeHandler',
    'src/contexts/configuration/application/commands/handlers/team-judge.handlers.ts#UpdateTeamJudgeHandler',
    'src/contexts/configuration/application/commands/handlers/team-judge.handlers.ts#DeleteTeamJudgeHandler',
    'src/contexts/configuration/application/commands/handlers/create-harness-profile.handler.ts#CreateHarnessProfileHandler',
    'src/contexts/configuration/application/commands/handlers/update-harness-profile.handler.ts#UpdateHarnessProfileHandler',
    'src/contexts/configuration/application/commands/handlers/delete-harness-profile.handler.ts#DeleteHarnessProfileHandler',
    'src/contexts/configuration/application/services/team-judge-readings.service.ts#TeamJudgeReadings',
  ],
  histories: HISTORIES,
  label: ({ start, first, second, way, stationNames }) =>
    `${start}${stationNames ? `, a station naming ${stationNames}` : ''}: ${said(first)}, then ${said(second)}, ${way}`,
  resolve: (history: History) => history,
  model: ({ start, first, second, way, stationNames }): Orders => {
    const before = STARTS[start].reduce<Owed>(
      (owed, request) =>
        applied(request, owed, readsOf(owed), stationNames).after,
      NOTHING,
    );
    const one = applied(first, before, readsOf(before), stationNames);
    const two = applied(
      second,
      one.after,
      readsOf(way === 'one after the other' ? one.after : before),
      stationNames,
    );
    const inOrder = endOf(one.answers, two.answers, two.after);

    if (way !== 'the first once the second has read') {
      return [inOrder];
    }

    const early = applied(second, before, readsOf(before), stationNames);
    const late = applied(first, early.after, readsOf(before), stationNames);

    return [inOrder, endOf(late.answers, early.answers, late.after)];
  },
  driver: noting(
    async ({ start, first, second, way, stationNames }, observe) => {
      const tables = new TeamTables();
      const { profiles, judges } = tables;
      const handlers = handlersOver(tables, profiles, judges, stationNames);
      const reads = async (): Promise<Reads> => {
        const all = await profiles.ofTeam(TEAM);
        const of = (key: Key): Read | null => {
          const found = all.find((each) => each.key.value === key);

          return found ? { id: found.id.value, version: found.version } : null;
        };
        const judge = await judges.ofTeam(TEAM);

        return {
          careful: of('careful'),
          fast: of('fast'),
          judge: judge && { id: judge.id.value, version: judge.version },
        };
      };

      for (const [at, request] of STARTS[start].entries()) {
        await sent(handlers, request, await reads(), `start-${at}`);
      }

      const before = await reads();
      const answers: { first: Answer; second: Answer } = {
        first: null,
        second: null,
      };
      const goesFirst = async () => {
        answers.first = await sent(handlers, first, before, 'first');
      };

      if (
        way === 'one after the other' ||
        way === 'both from what they read before'
      ) {
        await goesFirst();
        answers.second = await sent(
          handlers,
          second,
          way === 'one after the other' ? await reads() : before,
          'second',
        );
      } else {
        const waits = lockOf(second) === null ? 'transaction' : 'lock';

        tables.meanwhile = {
          at: way === 'the first while the second waits' ? waits : 'save',
          comes: goesFirst,
        };
        answers.second = await sent(handlers, second, before, 'second');
        await tables.meetsNobody();
      }

      const now = await reads();
      const reading = await new TeamJudgeReadings(
        judges,
        profiles,
        HARNESSES,
      ).of(TEAM);

      const names = counted(tables.told);
      const named = (value: unknown): unknown =>
        JSON.parse(
          JSON.stringify(value).replace(
            /made_\d+/g,
            (id) => names.get(id) ?? id,
          ),
        );

      observe('first', named(answers.first));
      observe('second', named(answers.second));
      observe(
        'kept',
        named({
          profiles: (await profiles.ofTeam(TEAM))
            .map((each) => ({
              key: each.key.value,
              id: each.id.value,
              version: each.version,
              sandbox: each.settings.sandboxEnv.map(
                ({ secret }) => secret.value,
              ),
            }))
            .sort((one, other) => (one.key < other.key ? -1 : 1)),
          judge: now.judge,
        }),
      );
      observe(
        'in force',
        reading.status === 'set'
          ? {
              status: reading.status,
              judge: reading.judge,
              profile: reading.profile.key,
              asks: reading.profile.rules.some(
                ({ decision }) => decision === 'ask',
              ),
            }
          : reading.status === 'unusable'
            ? { status: reading.status, judge: reading.judge }
            : reading,
      );
      observe('told', named([...tables.told].sort()));
    },
  ),
  check: (_history, observations, orders: Orders): Verdict => {
    const isAsIn = (each: Expected): boolean =>
      each.first.some((one) => isSame(one, seen(observations, 'first'))) &&
      each.second.some((one) => isSame(one, seen(observations, 'second'))) &&
      isSame(each.kept, seen(observations, 'kept'));
    // Compared with the order that it looks like, or else with the first and then the second.
    const expected = orders.find(isAsIn) ?? orders[0];
    const first = seen(observations, 'first');
    const second = seen(observations, 'second');

    return (
      differs(
        'error',
        'no request breaks off',
        seen(observations, 'error'),
        null,
      ) ??
      differs(
        'first',
        'the first is answered by what is there',
        first,
        within(expected.first, first),
      ) ??
      differs(
        'second',
        'the second is answered as though it came after the first',
        second,
        within(expected.second, second),
      ) ??
      differs(
        'kept',
        'what is kept is what the order leaves',
        seen(observations, 'kept'),
        expected.kept,
      ) ??
      differs(
        'in force',
        'the judge in force is the last one set',
        seen(observations, 'in force'),
        expected.inForce,
      ) ??
      differs(
        'told',
        'each change is told once',
        seen(observations, 'told'),
        expected.told,
      ) ??
      pass
    );
  },
  calibrations: [
    {
      name: 'a late change is taken',
      law: 'the second is answered as though it came after the first',
      history: { enumerated: 0 },
      corrupt: saying('second', { outcome: 'updated', id: 'id_9' }),
    },
    {
      name: 'a judge nobody set',
      law: 'the judge in force is the last one set',
      history: { enumerated: 0 },
      corrupt: saying('in force', { status: 'set' }),
    },
    {
      name: 'a change is told twice',
      law: 'each change is told once',
      history: { enumerated: 0 },
      corrupt: saying('told', [
        'TeamJudgeCreated judge_1',
        'TeamJudgeCreated judge_1',
      ]),
    },
  ],
});
