// The files of a task are stored when its run ends, so that the next run goes on from them. In the end Spotlight deletes them.
//
//   the task is closed, and a week passes                               // → deleted
//   a later run stored its files, and an hour passes                    // → deleted
//   a run started from them 20 days ago, or somebody holds that run     // → kept
import type { ArchiveDue } from '@runs/application/ports/archive-references.port';
import { ArchiveGrants } from '@runs/application/services/archive-grants.service';
import { ArchiveHolders } from '@runs/application/services/archive-holders.service';
import { HoldStartingPoints } from '@runs/application/services/hold-starting-points.service';
import { RemoveReleasedArchives } from '@runs/application/services/remove-released-archives.service';
import {
  InMemoryArchives,
  InMemoryArchiveStore,
} from '@runs/application/services/working-copy-archives.fake-spec';
import type { StartingPointHold } from '@runs/domain/aggregates/starting-point-hold.aggregate';
import {
  type ArchiveRemovalCutoffs,
  type HolderState,
  WorkingCopyArchive,
} from '@runs/domain/aggregates/working-copy-archive.aggregate';
import { storedAs } from '@runs/domain/aggregates/working-copy-archive.fake-spec';
import { WorkingCopyArchiveVersionConflictError } from '@runs/domain/exceptions/working-copy-archive-version-conflict.error';
import type { StartingPointHoldRepository } from '@runs/domain/repositories/starting-point-hold.repository';
import { ArchiveGrantee } from '@runs/domain/value-objects/archive-grantee.vo';
import type { SnapshotRemoval } from '@runs/domain/value-objects/snapshot-removal.vo';
import { WorkingCopyArchiveId } from '@runs/domain/value-objects/working-copy-archive-id.vo';
import { WorkingCopyKey } from '@runs/domain/value-objects/working-copy-key.vo';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { WorkingCopyStoreName } from '@shared-kernel/domain/value-objects/working-copy-names.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

const HOUR = 60 * 60_000;
const DAY = 24;
const START = Date.parse('2026-12-01T09:00:00.000Z');
const SHA256 = 'c'.repeat(64);

type What =
  | 'the first is stored'
  | 'the second is stored'
  | 'the task is closed'
  | 'the task is opened again'
  | 'the task is deleted'
  | 'a run starts from the first'
  | 'Ada holds that run'
  | 'Bob holds that run'
  | 'Ada holds another run instead'
  | 'Ada lets go';

interface Event {
  readonly at: number;
  readonly what: What;
  // It comes while Spotlight clears up: once the job read what is due, while it waits for the lock, or in the middle of the removal.
  readonly amid?: 'the reading' | 'the wait' | 'the removal';
}

interface History {
  readonly kept: 'in Spotlight' | 'in a store of the hosts';
  readonly events: readonly Event[];
  // The first try to delete the first one's files, or to tell the hosts of them, fails.
  readonly fails: boolean;
}

const FIRST: readonly (readonly Event[])[] = [
  [],
  [{ at: 1, what: 'the first is stored' }],
  [{ at: DAY, what: 'the first is stored', amid: 'the reading' }],
  [{ at: DAY, what: 'the first is stored', amid: 'the removal' }],
];

const SECOND: readonly (readonly Event[])[] = [
  [],
  [{ at: 2, what: 'the second is stored' }],
  [{ at: 48, what: 'the second is stored' }],
];

const TASK: readonly (readonly Event[])[] = [
  [],
  [{ at: 0, what: 'the task is closed' }],
  [{ at: 5, what: 'the task is closed' }],
  [{ at: 100, what: 'the task is closed' }],
  [
    { at: 5, what: 'the task is closed' },
    { at: 50, what: 'the task is opened again' },
  ],
  [
    { at: 5, what: 'the task is closed' },
    { at: 50, what: 'the task is opened again' },
    { at: 60, what: 'the task is closed' },
  ],
  // At the moment that it would have been removed: a week after the task was closed, or after the first or the second was stored.
  ...(['the reading', 'the wait'] as const).flatMap((amid) =>
    [173, 192, 216].map((at): readonly Event[] => [
      { at: 5, what: 'the task is closed' },
      { at, what: 'the task is opened again', amid },
    ]),
  ),
  [{ at: 3, what: 'the task is deleted' }],
  [{ at: 200, what: 'the task is deleted' }],
];

const BEGUN: Event = { at: 2.5, what: 'a run starts from the first' };

const USES: readonly (readonly Event[])[] = [
  [],
  [BEGUN],
  [BEGUN, { at: 4, what: 'Ada holds that run' }],
  [
    BEGUN,
    { at: 4, what: 'Ada holds that run' },
    { at: 800, what: 'Ada lets go' },
  ],
  [
    BEGUN,
    { at: 4, what: 'Ada holds that run' },
    { at: 4, what: 'Bob holds that run' },
    { at: 800, what: 'Ada lets go' },
  ],
  [
    BEGUN,
    { at: 3, what: 'Ada holds another run instead' },
    { at: 4, what: 'Ada holds that run' },
  ],
  [
    BEGUN,
    { at: 4, what: 'Ada holds that run' },
    { at: 800, what: 'Ada holds another run instead' },
  ],
  // At the moment that it would have been removed: 30 days after the start, an hour after the second, and a week after the task was closed.
  [BEGUN, { at: 722.5, what: 'Ada holds that run', amid: 'the reading' }],
  ...[3, 49, 173, 228, 268].map((at): readonly Event[] => [
    { at, what: 'a run starts from the first', amid: 'the reading' },
  ]),
];

const histories = (
  ['in Spotlight', 'in a store of the hosts'] as const
).flatMap((kept) =>
  FIRST.flatMap((first) =>
    SECOND.flatMap((second) =>
      TASK.flatMap((task) =>
        USES.flatMap((uses) =>
          (uses.length === 0 && first[0]?.amid !== 'the removal'
            ? [false, true]
            : [false]
          ).map((fails): History => ({
            kept,
            events: [...first, ...second, ...task, ...uses].sort(
              (one, other) => one.at - other.at,
            ),
            fails,
          })),
        ),
      ),
    ),
  ),
);

// The job runs a millisecond before and at every moment that could matter: each event, and an hour, a day, a week and 30 days after it.
const momentsOf = ({ events }: History): readonly number[] =>
  [
    ...new Set(
      [0, ...events.map((each) => each.at)].flatMap((at) =>
        [0, 1, DAY, 7 * DAY, 30 * DAY].flatMap((wait) => [
          (at + wait) * HOUR - 1,
          (at + wait) * HOUR,
        ]),
      ),
    ),
  ]
    .filter((each) => each >= 0)
    .sort((one, other) => one - other);

type Archive = 'first' | 'second';

interface Facts {
  readonly stored: Readonly<Record<Archive, number | null>>;
  readonly task: 'open' | 'deleted' | { readonly closedAt: number };
  readonly startedAt: number | null;
  readonly holders: readonly string[];
}

const BEGUN_FACTS: Facts = {
  stored: { first: null, second: null },
  task: 'open',
  startedAt: null,
  holders: [],
};

const isThere = (facts: Facts): boolean => facts.stored.first !== null;

const heldBy = (facts: Facts, holder: string): Facts =>
  facts.startedAt === null
    ? facts
    : { ...facts, holders: [...facts.holders, holder] };

const after = (facts: Facts, { at, what }: Event): Facts => {
  switch (what) {
    case 'the first is stored':
      return { ...facts, stored: { ...facts.stored, first: at } };
    case 'the second is stored':
      return { ...facts, stored: { ...facts.stored, second: at } };
    case 'the task is closed':
      return { ...facts, task: { closedAt: at } };
    case 'the task is opened again':
      return { ...facts, task: 'open' };
    case 'the task is deleted':
      return { ...facts, task: 'deleted' };
    case 'a run starts from the first':
      return isThere(facts) ? { ...facts, startedAt: at } : facts;
    case 'Ada holds that run':
      return heldBy(facts, 'Ada');
    case 'Bob holds that run':
      return heldBy(facts, 'Bob');
    case 'Ada holds another run instead':
    case 'Ada lets go':
      return {
        ...facts,
        holders: facts.holders.filter((each) => each !== 'Ada'),
      };
  }
};

const isOver = (
  facts: Facts,
  archive: Archive,
  now: number,
  removed: Readonly<Record<Archive, string>>,
): boolean => {
  const storedAt = facts.stored[archive];

  if (storedAt === null) {
    // The first was granted at the start, and the second only when it is stored.
    return archive === 'first' && now >= DAY;
  }
  if (facts.task === 'deleted') {
    return true;
  }
  const isUsed =
    archive === 'first' &&
    facts.startedAt !== null &&
    (facts.holders.length > 0 || now < facts.startedAt + 30 * DAY);
  const otherOne = archive === 'first' ? 'second' : 'first';
  // One that is gone replaces nothing.
  const other = removed[otherOne] === 'never' ? facts.stored[otherOne] : null;
  const isReplaced = other !== null && other > storedAt && now >= other + 1;
  const isLeft =
    facts.task !== 'open' &&
    now >= Math.max(storedAt, facts.task.closedAt) + 7 * DAY;

  return !isUsed && (isReplaced || isLeft);
};

const hoursOf = (moment: number): string =>
  (moment + 1) % HOUR === 0
    ? `just before ${(moment + 1) / HOUR} h`
    : `${moment / HOUR} h`;

interface Outcome {
  // When it was removed, in hours since the first was granted.
  readonly first: string;
  readonly second: string;
  // Whose files Spotlight deleted, or told the hosts to delete.
  readonly files: readonly string[];
}

const expectedOf = (history: History): Outcome => {
  const removed: Record<Archive, string> = { first: 'never', second: 'never' };
  const files: string[] = [];
  let facts = BEGUN_FACTS;
  let toCome = history.events;
  let isFailing = history.fails;

  for (const moment of momentsOf(history)) {
    const now = moment / HOUR;
    // Another request wrote first, so this time the job leaves it.
    const isLost = toCome.some(
      (each) => each.at <= now && each.amid === 'the removal',
    );

    for (const event of toCome.filter((each) => each.at <= now)) {
      // Nobody can store or start from what is gone.
      facts =
        removed.first !== 'never' &&
        (event.what === 'the first is stored' ||
          event.what === 'a run starts from the first')
          ? facts
          : after(facts, event);
    }
    toCome = toCome.filter((each) => each.at > now);

    for (const archive of ['first', 'second'] as const) {
      if (
        removed[archive] !== 'never' ||
        !isOver(facts, archive, now, removed) ||
        (archive === 'first' && isLost)
      ) {
        continue;
      }
      if (archive === 'first' && isFailing) {
        isFailing = false;

        // The hosts must hear of it, so it stays until they do. What is left in the storage is only written to the log.
        if (history.kept === 'in Spotlight') {
          removed.first = hoursOf(moment);
        }
        continue;
      }
      removed[archive] = hoursOf(moment);
      files.push(archive);
    }
  }

  return { ...removed, files: files.sort() };
};

const KEY = WorkingCopyKey.of('work', 'task-task_1');

class Archives extends InMemoryArchives {
  beforeSaving: (() => Promise<void>) | null = null;

  override async save(archive: WorkingCopyArchive): Promise<void> {
    const meanwhile = this.beforeSaving;

    if (archive.id.value === 'first') {
      this.beforeSaving = null;
      await meanwhile?.();
    }

    if (this.stored.get(archive.id.value)?.version !== archive.version) {
      throw new WorkingCopyArchiveVersionConflictError(archive.id.value);
    }
    if (archive.isDiscarded) {
      this.stored.delete(archive.id.value);

      return;
    }
    this.stored.set(
      archive.id.value,
      WorkingCopyArchive.rehydrate({
        id: archive.id,
        workspaceId: archive.workspaceId,
        workingCopyKey: archive.workingCopyKey,
        grantedTo: archive.grantedTo,
        location: archive.location,
        grantedAt: archive.grantedAt,
        stage: archive.completedAt
          ? { kind: 'completed', at: archive.completedAt }
          : { kind: 'granted' },
        version: archive.version + 1,
      }),
    );
  }
}

class Holds implements StartingPointHoldRepository {
  readonly stored = new Map<string, StartingPointHold>();

  async find({
    value,
  }: StartingPointHold['holder']): Promise<StartingPointHold | null> {
    return this.stored.get(value) ?? null;
  }

  async add(hold: StartingPointHold): Promise<void> {
    this.stored.set(hold.holder.value, hold);
  }

  async save(hold: StartingPointHold): Promise<void> {
    if (hold.isReleased) {
      this.stored.delete(hold.holder.value);
    } else {
      this.stored.set(hold.holder.value, hold);
    }
  }
}

class Store extends InMemoryArchiveStore {
  constructor(private isFailing: boolean) {
    super();
  }

  override async remove(archive: WorkingCopyArchive): Promise<void> {
    if (this.isFailing && archive.id.value === 'first') {
      this.isFailing = false;
      throw new Error('the storage does not answer');
    }
    await super.remove(archive);
  }
}

const aTask = ({ kept, fails }: History) => {
  let now = START;
  let task: HolderState | null = { released: false, changedAt: new Date(now) };
  const clock = { now: () => new Date(now), sleep: async () => {} };
  const archives = new Archives();
  const store = new Store(fails && kept === 'in Spotlight');
  const holds = new Holds();
  // The runs that started from an archive, and when.
  const starts: { run: RunId; archive: string; at: Date }[] = [];
  let told: readonly SnapshotRemoval[] = [];
  // When the hosts were told of any.
  const toldAt = new Set<number>();
  let isTellingFailing = fails && kept !== 'in Spotlight';
  let notFound: readonly string[] = [];
  let afterReading: (() => Promise<void>) | null = null;
  let whileWaiting: (() => Promise<void>) | null = null;
  const holders = new ArchiveHolders();

  holders.register({
    owner: 'work',
    heldOf: async (names) =>
      new Map(
        task !== null && names.includes('task-task_1')
          ? [['task-task_1', task]]
          : [],
      ),
  });

  const locks = {
    referencing: async <T,>(_id: WorkspaceId, work: () => Promise<T>) => work(),
    removing: async <T,>(_id: WorkspaceId, work: () => Promise<T>) => {
      await whileWaiting?.();
      const before = told;

      try {
        return await work();
      } catch (error) {
        told = before;
        throw error;
      }
    },
  };
  const ids = ['first', 'second'];
  const grants = new ArchiveGrants(
    archives,
    store,
    holders,
    { generate: () => present(ids.shift()) },
    clock,
  );
  const holding = new HoldStartingPoints(
    holds,
    { inTransaction: (work) => work() },
    locks,
  );

  const referenceOf = (archive: WorkingCopyArchive): ArchiveDue => {
    const newer = [...archives.stored.values()].flatMap(({ completedAt }) =>
      archive.completedAt && completedAt && completedAt > archive.completedAt
        ? [completedAt.getTime()]
        : [],
    );
    const own = starts.filter((each) => each.archive === archive.id.value);

    return {
      id: archive.id,
      workingCopyKey: archive.workingCopyKey,
      grantedAt: archive.grantedAt,
      supersededAt: newer.length === 0 ? null : new Date(Math.min(...newer)),
      lastStartedFromAt:
        own.length === 0
          ? null
          : new Date(Math.max(...own.map((each) => each.at.getTime()))),
      pinned: own.some((each) =>
        [...holds.stored.values()].some((hold) => hold.holds(each.run)),
      ),
    };
  };
  const mayGo = (
    archive: WorkingCopyArchive,
    cutoffs: ArchiveRemovalCutoffs,
  ): boolean => {
    const { completedAt } = archive;
    const { supersededAt, lastStartedFromAt, pinned } = referenceOf(archive);

    return completedAt === null
      ? archive.grantedAt <= cutoffs.grantedIncompleteBy
      : task === null ||
          (!pinned &&
            (lastStartedFromAt === null ||
              lastStartedFromAt <= cutoffs.startedFromBy) &&
            ((supersededAt !== null && supersededAt <= cutoffs.supersededBy) ||
              completedAt <= cutoffs.releasedBy));
  };
  const removal = new RemoveReleasedArchives(
    {
      due: async (cutoffs) => {
        const all = [...archives.stored.values()];

        // The query may find more than what goes, but no less.
        notFound = all
          .filter((each) => !mayGo(each, cutoffs))
          .map((each) => each.id.value);
        const due = all.map(referenceOf);
        const meanwhile = afterReading;

        afterReading = null;
        await meanwhile?.();

        return { due, next: null };
      },
      of: async ({ value }) => {
        const archive = archives.stored.get(value);

        return archive ? referenceOf(archive) : null;
      },
    },
    locks,
    holders,
    archives,
    store,
    {
      queue: async (each) => {
        if (isTellingFailing && each.archiveId.value === 'first') {
          isTellingFailing = false;
          throw new Error('the database is gone');
        }
        told = [...told, each];
        toldAt.add(now);
      },
      due: async () => told,
      forget: async () => true,
    },
    clock,
    partial<LoggerPort>({ error: () => {} }),
  );

  const granted = async (): Promise<string> => {
    const { id } = await grants.grant({
      workspaceId: WorkspaceId.of('ws_1'),
      workingCopyKey: KEY,
      grantee: ArchiveGrantee.run(RunId.of('run_1')),
      requested:
        kept === 'in Spotlight'
          ? { kind: 'tar', size: 2_048, sha256: SHA256 }
          : { kind: 'snapshot', base: null },
      kept:
        kept === 'in Spotlight'
          ? null
          : { store: WorkingCopyStoreName.of('s3://team-a'), base: null },
      restoring: null,
    });

    return id;
  };
  const stored = async (id: string): Promise<void> => {
    const archive = await archives.find(WorkingCopyArchiveId.of(id));

    if (archive) {
      store.uploaded.set(id, storedAs(2_048, SHA256));
      await grants.complete(archive);
    }
  };
  const happens = async ({ what }: Event): Promise<void> => {
    switch (what) {
      case 'the first is stored':
        return stored('first');
      case 'the second is stored':
        return stored(await granted());
      case 'the task is closed':
        task = { released: true, changedAt: clock.now() };
        return;
      case 'the task is opened again':
        task = { released: false, changedAt: new Date(START) };
        return;
      case 'the task is deleted':
        task = null;
        return;
      case 'a run starts from the first':
        if (archives.stored.get('first')?.isCompleted === true) {
          starts.push({
            run: RunId.of('run_2'),
            archive: 'first',
            at: clock.now(),
          });
        }
        return;
      case 'Ada holds that run':
        return holding.hold('Ada', 'ws_1', ['run_2']);
      case 'Bob holds that run':
        return holding.hold('Bob', 'ws_1', ['run_1', 'run_2']);
      case 'Ada holds another run instead':
        return holding.hold('Ada', 'ws_1', ['run_1']);
      case 'Ada lets go':
        return holding.release('Ada');
    }
  };

  return {
    granted,
    happens,
    at: (moment: number) => {
      now = START + moment;
    },
    clearsUp: async (amid: readonly Event[]): Promise<void> => {
      const once = (when: Event['amid']) => {
        let left = amid.filter((each) => each.amid === when);

        return async () => {
          const now = left;

          left = [];
          for (const event of now) {
            await happens(event);
          }
        };
      };
      const reading = once('the reading');
      const waiting = once('the wait');
      const removing = once('the removal');

      afterReading = reading;
      whileWaiting = waiting;
      archives.beforeSaving = removing;
      await removal.processDue();
      archives.beforeSaving = null;

      if (notFound.some((each) => !archives.stored.has(each))) {
        throw new Error('the query would not have found what was removed');
      }
      await reading();
      await waiting();
      await removing();
    },
    left: (): readonly string[] => [...archives.stored.keys()],
    files: (): readonly string[] =>
      [
        ...store.removed,
        ...told.map((each) =>
          each.store.value === 's3://team-a' &&
          toldAt.has(each.queuedAt.getTime())
            ? each.archiveId.value
            : 'lost',
        ),
      ].sort(),
  };
};

oracleProperty({
  id: 'runs-archive-removal',
  law: {
    statement:
      'Stored files stay as long as a later run may need them, and go at the first moment that none does. One that was never completely stored goes a day after it was granted. Of a deleted task all go. Otherwise they stay while somebody holds a run that started from them, and for 30 days after a run last did. Then they go an hour after a later run stored its files, or a week after the task was closed or they were stored, whichever is later. What happens while Spotlight clears up counts. With them go the files: from Spotlight’s storage, or by telling the hosts of their store.',
    authority:
      "working-copy-archive.aggregate.ts: 'can be removed only when no later run will restore it', with the four waits. remove-released-archives.service.ts: 'a snapshot is never left with no archive and no removal'.",
    limits:
      'One task and two archives. No two requests write one hold at the same time. A task that is deleted between the reading and the removal is left out: its archives that were read go in the same pass, the others in the next. Known fault: an archive that a run started from stays for 30 days, so it can outlive the newer one that this run stored, and a task that is opened again then goes on from the older files. One that is opened again while the removal is written counts as opened after it, and is left out too. The stand-in for the query copies its rule from the repository: working-copy-archives.e2e-spec.ts holds the query. Files that Spotlight’s storage does not delete at the first try stay there for good, and only the log says so.',
  },
  owns: [
    'src/contexts/runs/domain/aggregates/working-copy-archive.aggregate.ts#WorkingCopyArchive',
    'src/contexts/runs/application/services/remove-released-archives.service.ts#RemoveReleasedArchives',
    'src/contexts/runs/application/services/archive-grants.service.ts#ArchiveGrants',
    'src/contexts/runs/application/services/hold-starting-points.service.ts#HoldStartingPoints',
    'src/contexts/runs/application/services/archive-holders.service.ts#ArchiveHolders.stateOf',
  ],
  histories,
  label: ({ kept, events, fails }) =>
    [
      `kept ${kept}`,
      ...events.map(
        ({ at, what, amid }) =>
          `${at} h: ${what}${amid === undefined ? '' : ` amid ${amid}`}`,
      ),
      ...(fails ? ['the first try fails'] : []),
    ].join(', '),
  model: expectedOf,
  driver: noting(async (history: History, observe) => {
    const task = aTask(history);
    const removed: Record<Archive, string> = {
      first: 'never',
      second: 'never',
    };
    let toCome = history.events;

    await task.granted();

    for (const moment of momentsOf(history)) {
      const due = toCome.filter((each) => each.at * HOUR <= moment);
      const before = task.left();

      toCome = toCome.filter((each) => each.at * HOUR > moment);
      task.at(moment);

      for (const event of due.filter((each) => each.amid === undefined)) {
        await task.happens(event);
      }
      const there = new Set([...before, ...task.left()]);

      await task.clearsUp(due.filter((each) => each.amid !== undefined));

      for (const archive of ['first', 'second'] as const) {
        if (there.has(archive) && !task.left().includes(archive)) {
          removed[archive] = hoursOf(moment);
        }
      }
    }
    observe('outcome', { ...removed, files: task.files() });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'outcome',
      'kept while needed, and then removed',
      seen(observations, 'outcome'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'nothing is said',
      law: 'kept while needed, and then removed',
      history: { enumerated: 0 },
      corrupt: saying('outcome', null),
    },
  ],
});
