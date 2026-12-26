// What a line is after its config was changed again and again, by people who may not have seen each other's changes.
//
//   drop Testing, with a task at Testing                         // → refused, naming Testing; the line is as it was
//   drop Testing, made against an older version                 // → refused, naming the version the line has now
//   drop Testing, then bring it back                            // → a new station, which has none of the old one's tasks
import { teamAccess } from '@identity/application/ports/workspace-access.fake-spec';
import { DeleteLineCommand } from '@lines/application/commands/delete-line.command';
import { DeleteLineHandler } from '@lines/application/commands/handlers/delete-line.handler';
import { UpdateLineHandler } from '@lines/application/commands/handlers/update-line.handler';
import { UpdateLineCommand } from '@lines/application/commands/update-line.command';
import { canaryTermsFor } from '@lines/application/ports/canary-terms.fake-spec';
import { ApplyLines } from '@lines/application/services/apply-lines.service';
import { CatalogDenials } from '@lines/application/services/catalog-denials.service';
import { LineCreated } from '@lines/domain/events/line-created.event';
import { LineDeleted } from '@lines/domain/events/line-deleted.event';
import { LineUpdated } from '@lines/domain/events/line-updated.event';
import type { LinePlan } from '@lines/domain/value-objects/line-plan.vo';
import { LineCompiler } from '@lines/infrastructure/lines/line.compile';
import {
  actorFor,
  changeActorIn,
} from '@shared-kernel/domain/value-objects/change-actor.fake-spec';
import { dottedOf } from '@shared-kernel/domain/value-objects/field-path.fake-spec';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';
import { LinesInMemory } from './lines-in-memory';

const TEAM = TeamId.of('team_1');

const work = (key: string, name: string, passesTo: readonly string[] = []) => ({
  key,
  name,
  prompt: 'Do the work.',
  ...(passesTo.length > 0 ? { passesTo } : { ends: true }),
});

const configOf = (
  start: string,
  ...stations: readonly ReturnType<typeof work>[]
) => ({
  key: 'delivery',
  name: 'Delivery',
  stations: [
    { key: 'backlog', name: 'Backlog', kind: 'backlog', passesTo: [start] },
    ...stations,
    { key: 'completed', name: 'Completed', kind: 'completed' },
  ],
});

const CONFIGS = {
  'Build and Testing': configOf(
    'build',
    work('build', 'Build', ['testing']),
    work('testing', 'Testing'),
  ),
  'only Build': configOf('build', work('build', 'Build')),
  'Testing first, renamed': configOf(
    'testing',
    work('testing', 'Checks', ['build']),
    work('build', 'Build'),
  ),
  'a route to nowhere': configOf('build', work('build', 'Build', ['gone'])),
} as const;

type Config = keyof typeof CONFIGS;

// The work stations each of them lays out, by key and name, in their order, in which each passes to the next and the last one ends. None where it is not a config a line can have.
const LAID_OUT: Readonly<
  Record<Config, readonly (readonly [key: string, name: string])[] | null>
> = {
  'Build and Testing': [
    ['build', 'Build'],
    ['testing', 'Testing'],
  ],
  'only Build': [['build', 'Build']],
  'Testing first, renamed': [
    ['testing', 'Checks'],
    ['build', 'Build'],
  ],
  'a route to nowhere': null,
};

interface Change {
  // Null deletes the line.
  readonly to: Config | null;
  // Made against the version before the one the line has.
  readonly outdated?: boolean;
  // Another change that is saved after this one read the line, and before it is saved.
  readonly overtakenBy?: Config;
}

const CHANGES = {
  'lay out Build and Testing': { to: 'Build and Testing' },
  'lay out only Build': { to: 'only Build' },
  'put Testing first, renamed': { to: 'Testing first, renamed' },
  'lay out a route to nowhere': { to: 'a route to nowhere' },
  'lay out only Build, against an older version': {
    to: 'only Build',
    outdated: true,
  },
  'lay out Build and Testing, while only Build is saved': {
    to: 'Build and Testing',
    overtakenBy: 'only Build',
  },
  'lay out only Build, while Testing is renamed': {
    to: 'only Build',
    overtakenBy: 'Testing first, renamed',
  },
  'delete it': { to: null },
  'delete it, against an older version': { to: null, outdated: true },
  'delete it, while Testing is renamed': {
    to: null,
    overtakenBy: 'Testing first, renamed',
  },
} as const satisfies Record<string, Change>;

const STEPS = [
  'lay out Build and Testing',
  'lay out only Build',
  'put Testing first, renamed',
  'lay out a route to nowhere',
  'lay out only Build, against an older version',
  'lay out Build and Testing, while only Build is saved',
  'lay out only Build, while Testing is renamed',
  'delete it',
  'delete it, against an older version',
  'delete it, while Testing is renamed',
  'a task comes to Testing',
  'the tasks leave Testing',
] as const satisfies readonly (
  | keyof typeof CHANGES
  | 'a task comes to Testing'
  | 'the tasks leave Testing'
)[];

type Step = (typeof STEPS)[number];

const changeOf = (step: Step): Change | null =>
  step === 'a task comes to Testing' || step === 'the tasks leave Testing'
    ? null
    : CHANGES[step];

// A station by its key, its name, and how many stations of that key the line had before it.
type Laid = readonly (readonly [key: string, name: string, before: number])[];

interface Live {
  readonly version: number;
  readonly stations: Laid;
  readonly routes: readonly string[];
}

interface Expected {
  readonly answers: readonly string[];
  readonly lives: readonly (Live | null)[];
  readonly told: readonly string[];
  readonly released: readonly string[];
}

const routesOf = (stations: Laid): readonly string[] => {
  const names = [
    'backlog 0',
    ...stations.map(([key, , before]) => `${key} ${before}`),
  ];

  return names.map((name, at) =>
    at + 1 < names.length ? `${name} to ${names[at + 1]}` : `${name} ends`,
  );
};

const FIRST: Laid = [
  ['build', 'Build', 0],
  ['testing', 'Testing', 0],
];

const toldOf = (kind: string, version: number, stations: Laid | null) =>
  `${kind} ${version}: ${(stations ?? []).map((each) => each.join(' ')).join(', ')}`;

// The rule: a change is taken only against the version the line has, and never takes a station away from a task.
const model = (steps: readonly Step[]): Expected => {
  const made = new Map([
    ['build', 1],
    ['testing', 1],
  ]);
  const first: Live = {
    version: 0,
    stations: FIRST,
    routes: routesOf(FIRST),
  };
  const answers: string[] = [];
  const lives: (Live | null)[] = [];
  const told = [toldOf('created', 0, first.stations)];
  const released: string[] = [];
  const line: { live: Live | null } = { live: first };
  let atTesting = 0;

  // What the config makes of the line that its author read, or why it is refused.
  const change = (
    read: Live,
    { to, outdated, overtakenBy }: Change,
  ): string => {
    const layout = to === null ? [] : LAID_OUT[to];

    if (outdated) {
      return `the line is at ${read.version}`;
    }
    if (layout === null) {
      return 'invalid at stations.1.passesTo';
    }
    if (overtakenBy) {
      change(read, { to: overtakenBy });
    }

    const testing = read.stations.find(([key]) => key === 'testing');

    if (
      testing &&
      atTesting > 0 &&
      !layout.some(([key]) => key === 'testing')
    ) {
      return `in use at ${testing[1]} (${atTesting})`;
    }
    if (line.live !== read) {
      return line.live ? `the line is at ${line.live.version}` : 'no such line';
    }

    const dropped = read.stations.filter(
      ([key]) => !layout.some(([kept]) => kept === key),
    );

    const gone = dropped.map(([key, , before]) => `${key} ${before}`);

    released.push(
      ...(to === null ? ['backlog 0', ...gone, 'completed 0'] : gone),
    );

    if (to === null) {
      line.live = null;
      told.push(toldOf('deleted', read.version + 1, null));

      return 'deleted';
    }

    const stations: Laid = layout.map(([key, name]) => {
      const kept = read.stations.find((each) => each[0] === key);
      const before = kept ? kept[2] : (made.get(key) ?? 0);

      if (!kept) {
        made.set(key, before + 1);
      }

      return [key, name, before];
    });

    line.live = {
      version: read.version + 1,
      stations,
      routes: routesOf(stations),
    };
    told.push(toldOf('updated', line.live.version, line.live.stations));

    return 'updated';
  };

  for (const step of steps) {
    const changing = changeOf(step);

    if (changing) {
      answers.push(line.live ? change(line.live, changing) : 'no such line');
    } else if (step === 'the tasks leave Testing') {
      atTesting = 0;
    } else if (line.live?.stations.some(([key]) => key === 'testing')) {
      atTesting += 1;
    }

    lives.push(line.live);
  }

  return { answers, lives, told, released };
};

const compiler = new LineCompiler(canaryTermsFor());

const planOf = (config: Config): LinePlan => {
  const compiled = compiler.compile(CONFIGS[config]);

  if (!compiled.ok) {
    throw new Error(`${config}: ${JSON.stringify(compiled.problems)}`);
  }

  return compiled.line;
};

const catalog = new CatalogDenials({
  resolve: async () => ({ tools: [], skills: [], denied: [] }),
  call: async () => {
    throw new Error('Nothing here calls a catalog item');
  },
});

type Answer = Awaited<
  ReturnType<(UpdateLineHandler | DeleteLineHandler)['execute']>
>;

const said = (answer: Answer): string => {
  switch (answer?.outcome) {
    case undefined:
      return 'no such line';
    case 'version-conflict':
      return `the line is at ${answer.currentVersion}`;
    case 'invalid':
      return `invalid at ${answer.problems.map(({ field }) => dottedOf(field)).join(', ')}`;
    case 'in-use':
      return `in use at ${answer.reason.split('Stations with tasks: ')[1]}`;
    case 'forbidden':
      return 'forbidden';
    case 'updated':
    case 'deleted':
      return answer.outcome;
  }
};

const driver = async (
  steps: readonly Step[],
  observe: (checkpoint: string, value: unknown) => void,
): Promise<void> => {
  const lines = new LinesInMemory();
  let ids = 0;
  const applying = new ApplyLines(
    lines,
    lines,
    { lock: async () => {} },
    {
      generate: () => `id_${(ids += 1)}`,
    },
  );
  const created = await applying.create(
    {
      id: TEAM,
      workspaceId: WorkspaceId.of('ws_1'),
      key: 'core',
      name: 'Core',
      members: [],
    },
    planOf('Build and Testing'),
    changeActorIn(),
  );

  const apply = (
    { to, outdated, overtakenBy }: Change,
    version: number,
  ): Promise<Answer> => {
    // The other change is saved after the handler read the line, before its own transaction begins.
    const transaction = {
      inTransaction: async <T,>(work: () => Promise<T>): Promise<T> => {
        if (overtakenBy) {
          await apply({ to: overtakenBy }, version);
        }

        return lines.inTransaction(work);
      },
    };
    const expected = outdated ? version - 1 : version;

    return to === null
      ? new DeleteLineHandler(
          teamAccess(TEAM),
          lines,
          applying,
          transaction,
        ).execute(new DeleteLineCommand(created.id.value, actorFor(), expected))
      : new UpdateLineHandler(
          teamAccess(TEAM),
          compiler,
          lines,
          applying,
          transaction,
          catalog,
        ).execute(
          new UpdateLineCommand(
            created.id.value,
            actorFor(),
            expected,
            CONFIGS[to],
          ),
        );
  };

  const answers: string[] = [];
  const read: (Awaited<ReturnType<typeof lines.find>> | null)[] = [];
  const homeless: string[] = [];

  for (const step of steps) {
    const changing = changeOf(step);
    const before = await lines.find(created.id);
    const testing = before?.stations.find(({ key }) => key.value === 'testing');

    if (changing) {
      answers.push(said(await apply(changing, before?.version ?? 0)));
    } else if (step === 'the tasks leave Testing') {
      lines.tasks = [];
    } else if (testing) {
      lines.tasks = [...lines.tasks, testing.id];
    }

    const after = await lines.find(created.id);

    read.push(after);
    homeless.push(
      ...lines.tasks
        .filter((stationId) => !after?.stationAt(stationId))
        .map(() => step),
    );
  }

  // Each station by its key and how many of that key came before it, in the order they were first told of.
  const names = new Map<string, string>();
  const madeOf = new Map<string, number>();

  for (const event of lines.told) {
    if (event instanceof LineCreated || event instanceof LineUpdated) {
      for (const { id, key } of event.stations) {
        if (!names.has(id.value)) {
          const before = madeOf.get(key.value) ?? 0;

          names.set(id.value, `${key.value} ${before}`);
          madeOf.set(key.value, before + 1);
        }
      }
    }
  }

  const laid = (
    stations: readonly {
      readonly id: { readonly value: string };
      readonly key: { readonly value: string };
      readonly name: { readonly value: string };
      readonly kind: string;
    }[],
  ) =>
    stations
      .filter(({ kind }) => kind === 'work')
      .map(({ id, key, name }) => [
        key.value,
        name.value,
        Number((names.get(id.value) ?? '? NaN').split(' ')[1]),
      ]);

  const nameOf = ({ value }: { readonly value: string }) =>
    names.get(value) ?? value;

  observe('answers', answers);
  observe(
    'lives',
    read.map(
      (each) =>
        each && {
          version: each.version,
          stations: laid(each.stations),
          routes: each.stations.flatMap(({ id, routes }) => [
            ...routes.stations.map((to) => `${nameOf(id)} to ${nameOf(to)}`),
            ...(routes.ends ? [`${nameOf(id)} ends`] : []),
          ]),
        },
    ),
  );
  observe(
    'told',
    lines.told.map((event) =>
      event instanceof LineCreated
        ? `created ${event.version}: ${laid(event.stations)
            .map((each) => each.join(' '))
            .join(', ')}`
        : event instanceof LineUpdated
          ? `updated ${event.version}: ${laid(event.stations)
              .map((each) => each.join(' '))
              .join(', ')}`
          : event instanceof LineDeleted
            ? `deleted ${event.version}: `
            : event.kind,
    ),
  );
  observe(
    'released',
    lines.released.map((id) => names.get(id) ?? id),
  );
  observe('homeless', homeless);
};

const withoutRoutes = (line: unknown): unknown =>
  typeof line === 'object' && line !== null ? { ...line, routes: [] } : line;

oracleProperty({
  id: 'lines-config-changes',
  law: {
    statement:
      'A line is always as the last change that was taken left it. A change is taken only against the version the line has when it is saved, and only when it leaves every station that has tasks. One that is refused changes nothing, and says why: where the config is wrong, the version the line has now, the stations with tasks and how many, or that the line is gone. Each change that is taken is told once, under the next version, with the stations the line has from then on. A station that a config still describes stays the one it was, also under another name and in another place, and one that comes back after it was dropped is a new one. The stations a change drops, and no others, are released.',
    authority:
      "line-resource.handlers.spec.ts: 'names the current version to a change made against another' and 'rejects a change that would strand work, as the line being in use'. apply-lines.service.spec.ts: 'changes nothing where the plan would strand somebody’s work' and 'releases the stations it drops, and nothing it keeps'. reconcile-line.spec.ts: 'leaves a renamed station the same station it was', 'leaves a station the same station when the line is reordered' and 'gives a station nobody had before an identity of its own'. line-reconcile.e2e-spec.ts: 'says where a definition is wrong, and changes nothing'. line.aggregate.spec.ts: 'says it was updated when laid out again' and 'is deleted once no task is on it, and says so'.",
    limits:
      'One line of a team, of which Build stays in every config, with up to four steps and tasks at Testing only. The lines are in memory, and save over the version they were read at as the database does. A task cannot come between the count and the save here: that the stations are locked meanwhile is in work-integrity.e2e-spec.ts, and so is that Work takes over the stations of the newest change, however late it hears of the others. Of a change that is both overtaken and in use, it says that the line is in use. A change made from an older commit is taken when it names the version of now. Of the line it compares the version, and the work stations with their identity, key, name, order and routes: no prompt or other setting of a station, no reaction, and not the name, role or repositories of the line. The only invalid config is a route to nowhere. Left out are the refusals for want of permission, for a denied catalog item, for a role another line has, and for a changed key. That a failed transaction leaves nothing behind is the work of the lines in memory here. The outbox and its listeners are not covered: only that the change is told, not that anyone hears it.',
  },
  owns: [
    'src/contexts/lines/application/commands/handlers/update-line.handler.ts#UpdateLineHandler.execute',
    'src/contexts/lines/application/commands/handlers/delete-line.handler.ts#DeleteLineHandler.execute',
    'src/contexts/lines/application/services/apply-lines.service.ts#ApplyLines.reconcile',
    'src/contexts/lines/application/services/apply-lines.service.ts#ApplyLines.delete',
    'src/contexts/lines/domain/services/reconcile-line.ts#reconcileLine',
    'src/contexts/lines/domain/services/reconcile-line.ts#assemble',
    'src/contexts/lines/domain/aggregates/line.aggregate.ts#Line.update',
    'src/contexts/lines/domain/aggregates/line.aggregate.ts#Line.delete',
    'src/contexts/lines/domain/aggregates/line.aggregate.ts#Line.assertVersion',
    'src/contexts/lines/domain/aggregates/line.aggregate.ts#Line.removedIn',
    'src/contexts/lines/domain/aggregates/line.aggregate.ts#Line.guardNothingStranded',
  ],
  histories: sequences(STEPS, 4),
  label: (steps) => steps.join('; ') || 'nothing',
  resolve: (steps) => steps,
  model,
  driver: noting(driver),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'answers',
      'each change is taken, or refused with the reason',
      seen(observations, 'answers'),
      expected.answers,
    ) ??
    differs(
      'lives',
      'the line is as the last change that was taken left it',
      seen(observations, 'lives'),
      expected.lives,
    ) ??
    differs(
      'told',
      'each change that is taken is told once, under the next version',
      seen(observations, 'told'),
      expected.told,
    ) ??
    differs(
      'released',
      'the stations it drops, and no others, are released',
      seen(observations, 'released'),
      expected.released,
    ) ??
    differs(
      'homeless',
      'every task is at a station of the line',
      seen(observations, 'homeless'),
      [],
    ) ??
    pass,
  calibrations: [
    {
      name: 'a version is told twice',
      law: 'each change that is taken is told once, under the next version',
      history: { enumerated: 0 },
      corrupt: saying('told', [
        'created 0: build Build 0, testing Testing 0',
        'created 0: build Build 0, testing Testing 0',
      ]),
    },
    {
      name: 'a task is left behind',
      law: 'every task is at a station of the line',
      history: { enumerated: 0 },
      corrupt: saying('homeless', ['lay out only Build']),
    },
    {
      name: 'a line is without its routes',
      law: 'the line is as the last change that was taken left it',
      history: { enumerated: 1 },
      corrupt: (trace) =>
        trace.map((each) =>
          each.checkpoint === 'lives' && Array.isArray(each.value)
            ? {
                ...each,
                value: each.value.map(withoutRoutes),
              }
            : each,
        ),
    },
    {
      name: 'a station that nobody dropped is released',
      law: 'the stations it drops, and no others, are released',
      history: { enumerated: 0 },
      corrupt: saying('released', ['backlog 0']),
    },
  ],
});
