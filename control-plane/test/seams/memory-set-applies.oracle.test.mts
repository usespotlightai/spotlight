// What a memory set holds as a team's configuration is applied to it, again and again.
//
//   queues "one"; queues "two"; queues "one"  // → three revisions, each from its own apply
//   queues "one"; the same again              // → the first revision, as it stood
import {
  MemorySet,
  type NamedMemoryFile,
} from '@memory/domain/aggregates/memory-set.aggregate';
import { MemorySetCreated } from '@memory/domain/events/memory-set-created.event';
import { MemorySetDeleted } from '@memory/domain/events/memory-set-deleted.event';
import { MemorySetUpdated } from '@memory/domain/events/memory-set-updated.event';
import { MemoryBody } from '@memory/domain/value-objects/memory-body';
import { MemoryFile } from '@memory/domain/value-objects/memory-file.vo';
import { MemoryName } from '@memory/domain/value-objects/memory-name.vo';
import { MemoryRevisionId } from '@memory/domain/value-objects/memory-revision-id.vo';
import { MemorySetId } from '@memory/domain/value-objects/memory-set-id.vo';
import { MemorySetSource } from '@memory/domain/value-objects/memory-set-source.vo';
import { Actor } from '@shared-kernel/domain/value-objects/actor.vo';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { Client } from '@shared-kernel/domain/value-objects/client.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { PersonPrincipal } from '@shared-kernel/domain/value-objects/principal.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

const WORKSPACE = WorkspaceId.of('ws_1');
const BY = ChangeActor.spotlight(WORKSPACE);
// Another one than who applies.
const DELETED_BY = ChangeActor.of(
  Actor.of(PersonPrincipal.of(UserId.of('user_1')), Client.named('web')),
  WORKSPACE,
);
const KEYS = { line: 'delivery', station: null };

type Text = 'one' | 'two';
type Name = 'queues' | 'retries';
type Folder = 'acme/api: memory/delivery' | 'acme/handbook: memory/moved';

const SOURCES = {
  'acme/api: memory/delivery': {
    repository: 'acme/api',
    path: 'memory/delivery',
  },
  'acme/handbook: memory/moved': {
    repository: 'acme/handbook',
    path: 'memory/moved',
  },
} as const satisfies Record<Folder, unknown>;

interface Apply {
  readonly files: Readonly<Partial<Record<Name, Text>>>;
  // The folder its files come from, or null when it names none.
  readonly sends: Folder | null;
  // It asks that Spotlight may write there.
  readonly asks: boolean;
  // Its clock says less than that of the apply before.
  readonly early?: true;
  // The line was deleted and added again under its key.
  readonly replaced?: true;
}

const APPLIES = {
  'no file': { files: {}, sends: null, asks: true },
  'queues one': {
    files: { queues: 'one' },
    sends: 'acme/api: memory/delivery',
    asks: true,
  },
  'queues two': {
    files: { queues: 'two' },
    sends: 'acme/api: memory/delivery',
    asks: false,
  },
  'retries one': {
    files: { retries: 'one' },
    sends: 'acme/handbook: memory/moved',
    asks: true,
  },
  'both one': {
    files: { queues: 'one', retries: 'one' },
    sends: null,
    asks: false,
  },
  'queues two, retries one': {
    files: { queues: 'two', retries: 'one' },
    sends: 'acme/handbook: memory/moved',
    asks: false,
  },
  'queues one, early': {
    files: { queues: 'one' },
    sends: 'acme/api: memory/delivery',
    asks: true,
    early: true,
  },
  'queues two, early': {
    files: { queues: 'two' },
    sends: null,
    asks: true,
    early: true,
  },
  'queues one, on a new line': {
    files: { queues: 'one' },
    sends: 'acme/handbook: memory/moved',
    asks: true,
    replaced: true,
  },
  'both one, on a new line': {
    files: { queues: 'one', retries: 'one' },
    sends: null,
    asks: true,
    replaced: true,
  },
} as const satisfies Record<string, Apply>;

type Applied = keyof typeof APPLIES;

const ALL: readonly Applied[] = [
  'no file',
  'queues one',
  'queues two',
  'retries one',
  'both one',
  'queues two, retries one',
  'queues one, early',
  'queues two, early',
  'queues one, on a new line',
  'both one, on a new line',
];

type Step = Applied | 'deleted';

interface History {
  readonly first: Applied;
  readonly rest: readonly Step[];
}

// The apply at place 0 comes at 10, the next at 11, and so on. An early one comes at 5.
const hourOf = (place: number, apply: Apply): number =>
  apply.early ? 5 : 10 + place;
const at = (hour: number): Date => new Date(Date.UTC(2026, 11, 1, hour));

const DIGESTS = { one: '1'.repeat(64), two: '2'.repeat(64) } as const;

const filesOf = (apply: Apply): NamedMemoryFile[] =>
  Object.entries(apply.files).map(([name, text]) => ({
    name: MemoryName.of(name),
    file: MemoryFile.of({
      content: `${text}\n`,
      digest: DIGESTS[text],
      body: MemoryBody.of(text),
      repository: null,
      paths: [],
    }),
  }));

interface Held {
  readonly text: Text;
  // The hour it stands from, and the place of the apply that brought it in.
  readonly from: number;
  readonly by: number;
}

type Said =
  | 'refused'
  | {
      readonly holds: Readonly<Partial<Record<Name, Held>>>;
      readonly appliedAt: number;
      readonly stood: readonly string[];
      readonly gone: readonly string[];
      // Not told of a deleted set.
      readonly sends?: Folder | null;
      readonly writable?: boolean;
      // The version it was read at, 0 for a new one, which its save compares.
      readonly version: number;
      readonly deleted: boolean;
      readonly change: 'created' | 'updated' | 'deleted';
    };

const NAMES: readonly Name[] = ['queues', 'retries'];

const stepsOf = ({ first, rest }: History): readonly Step[] => [first, ...rest];

const stored = (set: MemorySet, version: number): MemorySet =>
  MemorySet.rehydrate({
    id: set.id,
    workspaceId: set.workspaceId,
    teamId: set.teamId,
    place: set.place,
    source: set.source,
    writable: set.writable,
    memories: set.memories,
    appliedAt: set.appliedAt,
    version,
  });

oracleProperty({
  id: 'memory-set-applies',
  law: {
    statement:
      'After each apply a memory set holds one memory for each of its files, no more. One whose file says what it said before keeps its revision and the time it stands from, any other is a new revision that stands from this apply. No two memories it holds share a revision. All are new once the line was replaced under its key. No apply stands before the one before it. The set tells the names that came in or changed, and those that are gone. A deleted set holds nothing and takes no apply. Until then the set sends the folder of its last apply, and Spotlight may write there only when that apply names a folder and asks for it. It stays the set of its workspace and team, at the version it was read at. Each apply and the deletion are told as a change of this set, by whoever made it.',
    authority:
      "MemorySet in memory-set.aggregate.ts: 'Every apply keeps a memory whose file is unchanged and brings in a new revision of one whose file changed, so at most one revision of a name stands at once and earlier ones stay readable as of their time.' memory-set.aggregate.spec.ts: 'never lets an apply stand earlier than the one before it', 'brings in a new revision of every memory once its line is replaced under the same key', 'is writable only with a folder to write to', and 'stands nothing once deleted, and takes no apply after'. This oracle replaced the property 'stands one memory per file after every apply, and keeps the revision of each file left unchanged' of that spec.",
    limits:
      'A set of one line with up to two memories. Which places a set may have, that its place never changes, that no two files have one name, and what a file may say, are in plain tests. What folder a deleted set names is not covered: nothing may be written there.',
  },
  owns: [
    'src/contexts/memory/domain/aggregates/memory-set.aggregate.ts#MemorySet.create',
    'src/contexts/memory/domain/aggregates/memory-set.aggregate.ts#MemorySet.update',
    'src/contexts/memory/domain/aggregates/memory-set.aggregate.ts#MemorySet.delete',
    'src/contexts/memory/domain/aggregates/memory-set.aggregate.ts#MemorySet.standing',
    'src/contexts/memory/domain/aggregates/memory-set.aggregate.ts#MemorySet.holdsRevision',
    'src/contexts/memory/domain/aggregates/memory-set.aggregate.ts#MemorySet.notBeforeLastApply',
    'src/contexts/memory/domain/aggregates/memory-set.aggregate.ts#MemorySet.guardLive',
    'src/contexts/memory/domain/entities/memory.entity.ts#Memory.appliedAs',
    'src/contexts/memory/domain/entities/memory.entity.ts#Memory.stood',
  ],
  histories: ALL.flatMap((first) =>
    sequences<Step>([...ALL, 'deleted'], 3).map((rest): History => ({
      first,
      rest,
    })),
  ),
  label: (history) => stepsOf(history).join('; '),
  resolve: (history: History) => history,
  model: (history) => {
    const said: Said[] = [];
    let holds: Partial<Record<Name, Held>> = {};
    let appliedAt = 0;
    let onNewLine = false;
    let deleted = false;

    for (const [place, step] of stepsOf(history).entries()) {
      if (deleted) {
        said.push('refused');
        continue;
      }
      if (step === 'deleted') {
        deleted = true;
        said.push({
          holds: {},
          appliedAt: Math.max(appliedAt, 10 + place),
          stood: [],
          gone: NAMES.filter((name) => holds[name]),
          version: place,
          deleted: true,
          change: 'deleted',
        });
        continue;
      }

      const apply: Apply = APPLIES[step];
      const moved = onNewLine !== (apply.replaced ?? false);
      const next: Partial<Record<Name, Held>> = {};

      appliedAt = Math.max(appliedAt, hourOf(place, apply));
      onNewLine = apply.replaced ?? false;

      for (const name of NAMES) {
        const text = apply.files[name];
        const held = holds[name];

        if (text) {
          next[name] =
            held?.text === text && !moved
              ? held
              : { text, from: appliedAt, by: place };
        }
      }
      said.push({
        holds: next,
        appliedAt,
        stood: NAMES.filter((name) => next[name]?.by === place),
        gone: NAMES.filter((name) => holds[name] && !next[name]),
        sends: apply.sends,
        writable: apply.sends !== null && apply.asks,
        version: place,
        deleted: false,
        change: place === 0 ? 'created' : 'updated',
      });
      holds = next;
    }

    return said;
  },
  driver: noting((history, observe) => {
    let set: MemorySet | null = null;
    let place = 0;
    let revision = 0;
    const said: unknown[] = [];
    const sharing: string[] = [];
    const whose: unknown[] = [];

    for (const step of stepsOf(history)) {
      const taken = (): MemorySet => {
        if (step === 'deleted') {
          if (!set) {
            throw new Error('nothing to delete');
          }

          return set.delete(at(10 + place), DELETED_BY);
        }

        const apply: Apply = APPLIES[step];
        const input = {
          keys: KEYS,
          source:
            apply.sends === null
              ? null
              : MemorySetSource.of(SOURCES[apply.sends]),
          files: filesOf(apply),
          writable: apply.asks,
          lines: [
            {
              id: LineId.of(apply.replaced ? 'line_2' : 'line_1'),
              key: 'delivery',
              stations: [],
            },
          ],
          // Named by the apply that asks for it.
          revisions: () => {
            revision += 1;

            return MemoryRevisionId.of(`${place}_${revision}`);
          },
          at: at(hourOf(place, apply)),
          by: BY,
        };

        return set
          ? set.update(input)
          : MemorySet.create({
              id: MemorySetId.of('set_1'),
              workspaceId: WORKSPACE,
              teamId: TeamId.of('team_1'),
              ...input,
            });
      };

      try {
        const next = taken();
        const [event] = next.pullEvents();
        const revisions = next.memories.map((each) => each.revisionId.value);

        sharing.push(
          ...revisions.filter((each, at) => revisions.indexOf(each) !== at),
        );
        const told =
          event instanceof MemorySetCreated || event instanceof MemorySetUpdated
            ? { stood: event.stood, gone: event.gone, change: event.change }
            : event instanceof MemorySetDeleted
              ? { stood: [], gone: event.gone, change: event.change }
              : null;

        said.push({
          holds: Object.fromEntries(
            next.memories.map((each) => [
              each.name.value,
              {
                text: each.file.body.value,
                from: each.stoodFrom.getUTCHours(),
                by: Number(each.revisionId.value.split('_')[0]),
              },
            ]),
          ),
          appliedAt: next.appliedAt.getUTCHours(),
          stood: told && [...told.stood].sort(),
          gone: told && [...told.gone].sort(),
          ...(next.isDeleted
            ? {}
            : {
                sends:
                  next.source &&
                  `${next.source.repository.value}: ${next.source.path}`,
                writable: next.writable,
              }),
          version: next.version,
          deleted: next.isDeleted,
          change: told && told.change.action,
        });
        whose.push({
          set: next.id.value,
          workspace: next.workspaceId.value,
          team: next.teamId.value,
          changed: told && [
            told.change.resource,
            told.change.resourceId,
            told.change.key,
          ],
          byWhoMadeIt:
            told && told.change.by === (step === 'deleted' ? DELETED_BY : BY),
        });
        set = next.isDeleted ? next : stored(next, place + 1);
      } catch (error) {
        if (!(
          error instanceof Error && /after it was deleted/.test(error.message)
        )) {
          throw error;
        }
        said.push('refused');
      }
      place += 1;
    }

    observe('said', said);
    observe('revisions held twice', sharing);
    observe('whose', whose);
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'said',
      'holds and tells what each apply left',
      seen(observations, 'said'),
      expected,
    ) ??
    differs(
      'revisions held twice',
      'no two memories share a revision',
      seen(observations, 'revisions held twice'),
      [],
    ) ??
    differs(
      'whose',
      'stays the set of its team, and each change is told as one of it',
      seen(observations, 'whose'),
      expected
        .filter((each) => each !== 'refused')
        .map(() => ({
          set: 'set_1',
          workspace: 'ws_1',
          team: 'team_1',
          changed: ['memory-set', 'set_1', 'delivery'],
          byWhoMadeIt: true,
        })),
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 1 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'it holds nothing',
      law: 'holds and tells what each apply left',
      history: { enumerated: 1 },
      corrupt: saying('said', []),
    },
    {
      name: 'two memories have one revision',
      law: 'no two memories share a revision',
      history: { enumerated: 1 },
      corrupt: saying('revisions held twice', ['0_1']),
    },
    {
      name: 'it is told of no set',
      law: 'stays the set of its team, and each change is told as one of it',
      history: { enumerated: 1 },
      corrupt: saying('whose', []),
    },
  ],
});
