// The files of a task are stored when its run ends, so that the next run goes on from them. In the end Spotlight deletes them.
//
//   the task is closed, and a week passes                               // → deleted
//   a later run stored its files, and an hour passes                    // → deleted
//   a run started from them 20 days ago, or somebody holds that run     // → kept
//   older files of the task are still kept                              // → kept, so no run goes back to the older ones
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
  | 'the third is begun'
  | 'the third is stored'
  | 'another workspace stores files under the same name'
  | 'the task is closed'
  | 'the task is opened again'
  | 'the task is deleted'
  | 'a run starts from the first'
  | 'a run starts from the second'
  | 'Ada holds that run'
  | 'Bob holds that run'
  | 'Ada holds another run instead'
  | 'Ada lets go'
  | 'Cleo holds the run from the second'
  | 'Cleo lets go';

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
  // Long after the week, while the first may still be kept, and at the moment that the first goes.
  [
    { at: 5, what: 'the task is closed' },
    { at: 400, what: 'the task is opened again' },
  ],
  ...(['the reading', 'the wait'] as const).map((amid): readonly Event[] => [
    { at: 5, what: 'the task is closed' },
    { at: 722.5, what: 'the task is opened again', amid },
  ]),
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

const KEPT = ['in Spotlight', 'in a store of the hosts'] as const;

const inOrder = (...parts: readonly (readonly Event[])[]): readonly Event[] =>
  parts.flat().sort((one, other) => one.at - other.at);

const twoArchives = KEPT.flatMap((kept) =>
  FIRST.flatMap((first) =>
    SECOND.flatMap((second) =>
      TASK.flatMap((task) =>
        USES.flatMap((uses) =>
          (uses.length === 0 && first[0]?.amid !== 'the removal'
            ? [false, true]
            : [false]
          ).map((fails): History => ({
            kept,
            events: inOrder(first, second, task, uses),
            fails,
          })),
        ),
      ),
    ),
  ),
);

const NEXT_RUN: Event = { at: 50.5, what: 'a run starts from the second' };

const THIRD: readonly (readonly Event[])[] = [
  [],
  [NEXT_RUN, { at: 51, what: 'the third is stored' }],
  [NEXT_RUN, { at: 51, what: 'the third is begun' }],
  // It waits for its upload at the moment that the second goes, if nothing older is kept.
  [{ at: 170, what: 'the third is begun' }],
];

const HELD: readonly (readonly Event[])[] = [
  [],
  [
    { at: 4, what: 'Ada holds that run' },
    { at: 800, what: 'Ada lets go' },
  ],
  [
    { at: 60, what: 'Cleo holds the run from the second' },
    { at: 1_000, what: 'Cleo lets go' },
  ],
];

const CLOSED_TWICE: readonly Event[] = [
  { at: 5, what: 'the task is closed' },
  { at: 50, what: 'the task is opened again' },
  { at: 60, what: 'the task is closed' },
];

const REOPENED: readonly (readonly Event[])[] = [
  [],
  [{ at: 5, what: 'the task is closed' }],
  CLOSED_TWICE,
  [...CLOSED_TWICE, { at: 900, what: 'the task is opened again' }],
  [...CLOSED_TWICE, { at: 780, what: 'the task is deleted' }],
];

const ELSEWHERE: readonly (readonly Event[])[] = [
  [],
  ...[0.5, 60].map((at): readonly Event[] => [
    { at, what: 'another workspace stores files under the same name' },
  ]),
];

// The second is stored by the run that started from the first, and the third by the one that started from the second.
const oneAfterTheOther = KEPT.flatMap((kept) =>
  THIRD.flatMap((third) =>
    HELD.flatMap((held) =>
      REOPENED.flatMap((task) =>
        ELSEWHERE.map((elsewhere): History => ({
          kept,
          events: inOrder(
            [
              { at: 1, what: 'the first is stored' },
              BEGUN,
              { at: 3, what: 'the second is stored' },
            ],
            third,
            held,
            task,
            elsewhere,
          ),
          fails: false,
        })),
      ),
    ),
  ),
);

const histories = [...twoArchives, ...oneAfterTheOther];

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

const ARCHIVES = ['first', 'second', 'third'] as const;

type Archive = (typeof ARCHIVES)[number];

interface ArchiveSoFar {
  readonly begunAt: number | null;
  readonly storedAt: number | null;
  readonly startedAt: number | null;
  readonly holders: readonly string[];
}

interface Facts {
  readonly archives: Readonly<Record<Archive, ArchiveSoFar>>;
  readonly task: 'open' | 'deleted' | { readonly closedAt: number };
}

const NOTHING: ArchiveSoFar = {
  begunAt: null,
  storedAt: null,
  startedAt: null,
  holders: [],
};

const BEGUN_FACTS: Facts = {
  archives: {
    first: { ...NOTHING, begunAt: 0 },
    second: NOTHING,
    third: NOTHING,
  },
  task: 'open',
};

type Removed = Readonly<Record<Archive, string>>;

const after = (facts: Facts, { at, what }: Event, removed: Removed): Facts => {
  // Nobody can store or start from what is gone.
  const having = (
    archive: Archive,
    change: (soFar: ArchiveSoFar) => Partial<ArchiveSoFar>,
  ): Facts => {
    const soFar = facts.archives[archive];

    return removed[archive] === 'never'
      ? {
          ...facts,
          archives: {
            ...facts.archives,
            [archive]: { ...soFar, ...change(soFar) },
          },
        }
      : facts;
  };
  const stored = (archive: Archive): Facts =>
    having(archive, ({ begunAt }) => ({
      begunAt: begunAt ?? at,
      storedAt: at,
    }));
  const started = (archive: Archive): Facts =>
    having(archive, ({ storedAt }) =>
      storedAt === null ? {} : { startedAt: at },
    );
  const held = (archive: Archive, holder: string): Facts =>
    having(archive, ({ startedAt, holders }) =>
      startedAt === null ? {} : { holders: [...holders, holder] },
    );
  const letGo = (archive: Archive, holder: string): Facts =>
    having(archive, ({ holders }) => ({
      holders: holders.filter((each) => each !== holder),
    }));

  switch (what) {
    case 'the first is stored':
      return stored('first');
    case 'the second is stored':
      return stored('second');
    case 'the third is begun':
      return having('third', () => ({ begunAt: at }));
    case 'the third is stored':
      return stored('third');
    case 'another workspace stores files under the same name':
      return facts;
    case 'the task is closed':
      return { ...facts, task: { closedAt: at } };
    case 'the task is opened again':
      return { ...facts, task: 'open' };
    case 'the task is deleted':
      return { ...facts, task: 'deleted' };
    case 'a run starts from the first':
      return started('first');
    case 'a run starts from the second':
      return started('second');
    case 'Ada holds that run':
      return held('first', 'Ada');
    case 'Bob holds that run':
      return held('first', 'Bob');
    case 'Ada holds another run instead':
    case 'Ada lets go':
      return letGo('first', 'Ada');
    case 'Cleo holds the run from the second':
      return held('second', 'Cleo');
    case 'Cleo lets go':
      return letGo('second', 'Cleo');
  }
};

const isOver = (
  { archives, task }: Facts,
  archive: Archive,
  now: number,
  removed: Removed,
): boolean => {
  const { begunAt, storedAt, startedAt, holders } = archives[archive];

  if (storedAt === null) {
    return begunAt !== null && now >= begunAt + DAY;
  }
  if (task === 'deleted') {
    return true;
  }
  if (
    startedAt !== null &&
    (holders.length > 0 || now < startedAt + 30 * DAY)
  ) {
    return false;
  }

  // One that is gone replaces nothing, and holds up nothing.
  const others = ARCHIVES.flatMap((each) =>
    removed[each] === 'never' ? (archives[each].storedAt ?? []) : [],
  );
  const isReplaced = others.some((each) => each > storedAt && now >= each + 1);
  const isLeft =
    task !== 'open' && now >= Math.max(storedAt, task.closedAt) + 7 * DAY;

  return isReplaced || (isLeft && others.every((each) => each >= storedAt));
};

const hoursOf = (moment: number, pass: number): string =>
  `${
    (moment + 1) % HOUR === 0
      ? `just before ${(moment + 1) / HOUR} h`
      : `${moment / HOUR} h`
  }${pass === 0 ? '' : `, ${pass} later`}`;

interface Outcome {
  // When each was removed, in hours since the first was granted, and how many passes later.
  readonly removed: Removed;
  // Whose files Spotlight deleted, or told the hosts to delete.
  readonly files: readonly string[];
}

const NONE_REMOVED: Removed = {
  first: 'never',
  second: 'never',
  third: 'never',
};

const expectedOf = (history: History): Outcome => {
  const removed: Record<Archive, string> = { ...NONE_REMOVED };
  const files: string[] = [];
  let facts = BEGUN_FACTS;
  let toCome = history.events;
  let isFailing = history.fails;

  for (const moment of momentsOf(history)) {
    const now = moment / HOUR;
    // Another request wrote first, so this time the job leaves it.
    let isLost = toCome.some(
      (each) => each.at <= now && each.amid === 'the removal',
    );

    for (const event of toCome.filter((each) => each.at <= now)) {
      facts = after(facts, event, removed);
    }
    toCome = toCome.filter((each) => each.at > now);

    let isAnyGone = true;

    // Whatever went may let another one go in the next pass, a minute later.
    for (let pass = 0; isAnyGone; pass += 1) {
      isAnyGone = false;

      for (const archive of ARCHIVES) {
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
            removed.first = hoursOf(moment, pass);
            isAnyGone = true;
          }
          continue;
        }
        removed[archive] = hoursOf(moment, pass);
        isAnyGone = true;
        files.push(archive);
      }
      isLost = false;
    }
  }

  return { removed, files: files.sort() };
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
  // When the last of the task's files were stored, and the moments at which a run would have got older ones.
  let newestAt = 0;
  const wentBack = new Set<number>();
  let cutoffs = WorkingCopyArchive.removalCutoffs(new Date(now));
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

  // Whatever a run that begins now would go on from.
  const looks = async (): Promise<void> => {
    const got = await archives.newestCompleted(WorkspaceId.of('ws_1'), KEY);

    if (
      task !== null &&
      got?.completedAt &&
      got.completedAt.getTime() < newestAt
    ) {
      wentBack.add((now - START) / HOUR);
    }
  };

  const locks = {
    referencing: async <T,>(_id: WorkspaceId, work: () => Promise<T>) => work(),
    removing: async <T,>(_id: WorkspaceId, work: () => Promise<T>) => {
      await whileWaiting?.();
      const before = told;
      // The query may find more than what goes, but no less: what goes now, it finds in the next pass at the latest.
      const hidden = [...archives.stored.values()].filter(
        (each) => !mayGo(each),
      );

      try {
        const done = await work();

        notFound = [
          ...notFound,
          ...hidden
            .map((each) => each.id.value)
            .filter((each) => !archives.stored.has(each)),
        ];

        await looks();

        return done;
      } catch (error) {
        told = before;
        throw error;
      }
    },
  };
  let nextId = '';
  const grants = new ArchiveGrants(
    archives,
    store,
    holders,
    { generate: () => nextId },
    clock,
  );
  const holding = new HoldStartingPoints(
    holds,
    { inTransaction: (work) => work() },
    locks,
  );

  const referenceOf = (archive: WorkingCopyArchive): ArchiveDue => {
    const ownAt = archive.completedAt?.getTime() ?? null;
    const others =
      ownAt === null
        ? []
        : [...archives.stored.values()].flatMap((each) =>
            each.workspaceId.equals(archive.workspaceId) && each.completedAt
              ? [each.completedAt.getTime()]
              : [],
          );
    const newer = others.filter((each) => ownAt !== null && each > ownAt);
    const own = starts.filter((each) => each.archive === archive.id.value);

    return {
      id: archive.id,
      workingCopyKey: archive.workingCopyKey,
      grantedAt: archive.grantedAt,
      supersededAt: newer.length === 0 ? null : new Date(Math.min(...newer)),
      olderStored: others.some((each) => ownAt !== null && each < ownAt),
      lastStartedFromAt:
        own.length === 0
          ? null
          : new Date(Math.max(...own.map((each) => each.at.getTime()))),
      pinned: own.some((each) =>
        [...holds.stored.values()].some((hold) => hold.holds(each.run)),
      ),
    };
  };
  const mayGo = (archive: WorkingCopyArchive): boolean => {
    const { completedAt } = archive;
    const { supersededAt, olderStored, lastStartedFromAt, pinned } =
      referenceOf(archive);

    return completedAt === null
      ? archive.grantedAt <= cutoffs.grantedIncompleteBy
      : task === null ||
          (!pinned &&
            (lastStartedFromAt === null ||
              lastStartedFromAt <= cutoffs.startedFromBy) &&
            ((supersededAt !== null && supersededAt <= cutoffs.supersededBy) ||
              (completedAt <= cutoffs.releasedBy && !olderStored)));
  };
  const removal = new RemoveReleasedArchives(
    {
      due: async (given) => {
        const due = [...archives.stored.values()].map(referenceOf);
        const meanwhile = afterReading;

        cutoffs = given;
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

  const granted = async (id: string, workspace = 'ws_1'): Promise<void> => {
    nextId = id;
    await grants.grant({
      workspaceId: WorkspaceId.of(workspace),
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
  };
  const stored = async (id: string): Promise<void> => {
    const archive = await archives.find(WorkingCopyArchiveId.of(id));

    if (archive) {
      store.uploaded.set(id, storedAs(2_048, SHA256));
      await grants.complete(archive);

      if (archive.workspaceId.value === 'ws_1') {
        newestAt = now;
      }
    }
  };
  const startsFrom = (id: string, run: string): void => {
    if (archives.stored.get(id)?.isCompleted === true) {
      starts.push({ run: RunId.of(run), archive: id, at: clock.now() });
    }
  };
  const happens = async ({ what }: Event): Promise<void> => {
    switch (what) {
      case 'the first is stored':
        return stored('first');
      case 'the second is stored':
        await granted('second');
        return stored('second');
      case 'the third is begun':
        return granted('third');
      case 'the third is stored':
        await granted('third');
        return stored('third');
      case 'another workspace stores files under the same name':
        // It is held for good, so it is there all the time.
        await granted('theirs', 'ws_2');
        await stored('theirs');
        startsFrom('theirs', 'run_9');
        return holding.hold('Dan', 'ws_2', ['run_9']);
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
        return startsFrom('first', 'run_2');
      case 'a run starts from the second':
        return startsFrom('second', 'run_3');
      case 'Ada holds that run':
        return holding.hold('Ada', 'ws_1', ['run_2']);
      case 'Bob holds that run':
        return holding.hold('Bob', 'ws_1', ['run_1', 'run_2']);
      case 'Ada holds another run instead':
        return holding.hold('Ada', 'ws_1', ['run_1']);
      case 'Ada lets go':
        return holding.release('Ada');
      case 'Cleo holds the run from the second':
        return holding.hold('Cleo', 'ws_1', ['run_3']);
      case 'Cleo lets go':
        return holding.release('Cleo');
    }
  };

  return {
    granted,
    happens,
    at: (moment: number) => {
      now = START + moment;
    },
    clearsUp: async (amid: readonly Event[]): Promise<void> => {
      await looks();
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
      await reading();
      await waiting();
      await removing();
      await looks();
    },
    wentBack: (): readonly number[] => [...wentBack],
    notFound: (): readonly string[] => notFound,
    left: (): readonly string[] =>
      [...archives.stored.keys()].filter((each) => each !== 'theirs'),
    // Nobody needs anything any more.
    isOver: async (): Promise<void> => {
      if (task?.released === false) {
        task = { released: true, changedAt: clock.now() };
      }
      for (const holder of ['Ada', 'Bob', 'Cleo']) {
        await holding.release(holder);
      }
    },
    files: (): readonly string[] =>
      [
        ...store.removed,
        ...told.map((each) =>
          each.store.value === 's3://team-a' &&
          toldAt.has(each.queuedAt.getTime())
            ? each.archiveId.value
            : 'lost',
        ),
      ]
        .filter((each) => each !== 'theirs')
        .sort(),
  };
};

oracleProperty({
  id: 'runs-archive-removal',
  law: {
    statement:
      'Stored files stay as long as a later run may need them, and go at the first moment that none does. One that was never completely stored goes a day after it was granted. Of a deleted task all go. Otherwise they stay while somebody holds a run that started from them, and for 30 days after a run last did. Then they go an hour after a later run stored its files, or a week after the task was closed or they were stored, whichever is later. The newest outlast that week for as long as older ones of the task are kept, and go in the next pass after the last of those at the latest: a run of a task that is opened again never gets files older than the newest that were stored. What happens while Spotlight clears up counts. With them go the files: from Spotlight’s storage, or by telling the hosts of their store.',
    authority:
      "working-copy-archive.aggregate.ts: 'can be removed only when no later run will restore it', with the four waits. remove-released-archives.service.ts: 'a snapshot is never left with no archive and no removal'.",
    limits:
      'One task and three archives, and one of another workspace. No two requests write one hold at the same time. A task that is deleted between the reading and the removal is left out: its archives that were read go in the same pass, the others in the next. One that is opened again while the removal is written counts as opened after it, and is left out too. A replay goes on from the files that it asks for, however old they are. The stand-in for the query copies its rule from the repository: working-copy-archives.e2e-spec.ts holds the query. Files that Spotlight’s storage does not delete at the first try stay there for good, and only the log says so.',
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
    const removed: Record<Archive, string> = { ...NONE_REMOVED };
    let toCome = history.events;

    await task.granted('first');

    for (const moment of momentsOf(history)) {
      const due = toCome.filter((each) => each.at * HOUR <= moment);
      toCome = toCome.filter((each) => each.at * HOUR > moment);
      task.at(moment);

      for (const event of due.filter((each) => each.amid === undefined)) {
        await task.happens(event);
      }
      let amid = due.filter((each) => each.amid !== undefined);
      let isAnyGone = true;

      for (let pass = 0; isAnyGone; pass += 1) {
        const there = task.left();

        await task.clearsUp(amid);
        amid = [];

        const gone = ARCHIVES.filter(
          (each) => there.includes(each) && !task.left().includes(each),
        );

        for (const archive of gone) {
          removed[archive] = hoursOf(moment, pass);
        }
        isAnyGone = gone.length > 0;
      }
    }
    observe('went back', task.wentBack());
    observe('outcome', { removed, files: task.files() });

    await task.isOver();
    task.at((2_000 + 30 * DAY) * HOUR);
    await task.clearsUp([]);
    // The next pass, for what waited for the last older one.
    await task.clearsUp([]);
    observe('left in the end', task.left());
    observe('not found', task.notFound());
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'went back',
      'no run gets files older than the newest',
      seen(observations, 'went back'),
      [],
    ) ??
    differs(
      'outcome',
      'kept while needed, and then removed',
      seen(observations, 'outcome'),
      expected,
    ) ??
    differs(
      'left in the end',
      'nothing stays for good',
      seen(observations, 'left in the end'),
      [],
    ) ??
    differs(
      'not found',
      'the query finds what goes',
      seen(observations, 'not found'),
      [],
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
      name: 'a run would have got older files',
      law: 'no run gets files older than the newest',
      history: { enumerated: 0 },
      corrupt: saying('went back', [400]),
    },
    {
      name: 'nothing is said',
      law: 'kept while needed, and then removed',
      history: { enumerated: 0 },
      corrupt: saying('outcome', null),
    },
    {
      name: 'one stays for good',
      law: 'nothing stays for good',
      history: { enumerated: 0 },
      corrupt: saying('left in the end', ['second']),
    },
    {
      name: 'the query leaves one out',
      law: 'the query finds what goes',
      history: { enumerated: 0 },
      corrupt: saying('not found', ['second']),
    },
  ],
});
