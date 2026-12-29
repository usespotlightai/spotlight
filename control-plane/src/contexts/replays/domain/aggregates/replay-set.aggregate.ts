import { ReplaySetCreated } from '@replays/domain/events/replay-set-created.event';
import { ReplaySetDeleted } from '@replays/domain/events/replay-set-deleted.event';
import { ReplaySetEntriesChanged } from '@replays/domain/events/replay-set-entries-changed.event';
import { ReplaySetStationGone } from '@replays/domain/events/replay-set-station-gone.event';
import { ReplaySetEntryDroppedError } from '@replays/domain/exceptions/replay-set-entry-dropped.error';
import { ReplaySetEntryElsewhereError } from '@replays/domain/exceptions/replay-set-entry-elsewhere.error';
import { ReplaySetEntryTakenError } from '@replays/domain/exceptions/replay-set-entry-taken.error';
import { ReplaySetEntryUnreferencedError } from '@replays/domain/exceptions/replay-set-entry-unreferenced.error';
import { ReplaySetFullError } from '@replays/domain/exceptions/replay-set-full.error';
import { ReplaySetInUseError } from '@replays/domain/exceptions/replay-set-in-use.error';
import { ReplaySetStationGoneError } from '@replays/domain/exceptions/replay-set-station-gone.error';
import { UnknownReplaySetEntryError } from '@replays/domain/exceptions/unknown-replay-set-entry.error';
import { UnreplayableEntryError } from '@replays/domain/exceptions/unreplayable-entry.error';
import type { AcceptedReference } from '@replays/domain/value-objects/accepted-reference.vo';
import type { ReferenceQuestion } from '@replays/domain/value-objects/reference-question';
import { ReplaySetEntry } from '@replays/domain/value-objects/replay-set-entry.vo';
import type { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import { SetEntriesDigest } from '@replays/domain/value-objects/set-entries-digest.vo';
import { SetSnapshot } from '@replays/domain/value-objects/set-snapshot.vo';
import type { SetUsers } from '@replays/domain/value-objects/set-users.vo';
import type { UnreplayableReason } from '@replays/domain/value-objects/unreplayable-reason';
import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { firstOf } from '@shared-kernel/domain/item-at';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { Retry } from '@shared-kernel/domain/value-objects/retry.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const REPLAY_SET_SIZE = 30;

// A refresh that fails waits a minute, then twice as long each time it fails again, up to an hour.
const REFRESH_RETRY = Retry.unlimited({
  initialDelayMs: 60_000,
  maxDelayMs: 60 * 60_000,
});

export interface FailedRefreshes {
  readonly count: number;
  readonly retryAt: Date;
}

export const KEPT_RUN_MAX_AGE_MS = 90 * 24 * 60 * 60 * 1_000;

export interface ReplayedStation {
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly lineId: LineId;
  readonly stationId: StationId;
}

export interface Replayable {
  readonly runId: RunId;
  readonly taskId: TaskId | null;
  readonly stationId: StationId | null;
  readonly unreplayableReason: UnreplayableReason | null;
  readonly reason: string | null;
  readonly endedAt: Date;
}

export interface ReplaySetRefresh {
  readonly at: Date;
  readonly added: readonly RunId[];
  readonly removed: readonly RunId[];
}

export interface DroppedRun {
  readonly runId: RunId;
  readonly at: Date;
}

export interface ReplaySetChanges {
  readonly add: readonly Replayable[];
  readonly remove: readonly RunId[];
  readonly references: ReadonlyMap<string, AcceptedReference>;
}

interface State {
  readonly id: ReplaySetId;
  readonly station: ReplayedStation;
  readonly entries: readonly ReplaySetEntry[];
  readonly createdAt: Date;
  readonly refreshedAt: Date | null;
  readonly lastRefresh: ReplaySetRefresh | null;
  readonly failedRefreshes: FailedRefreshes | null;
  readonly stationGoneAt: Date | null;
  readonly dropped: readonly DroppedRun[];
  readonly version: number;
}

const HOLDER = 'replay-set';

export class ReplaySet extends EventRecorder {
  private constructor(
    private readonly state: State,
    readonly isDeleted: boolean,
  ) {
    super();
  }

  static create(input: {
    id: ReplaySetId;
    station: ReplayedStation;
    at: Date;
  }): ReplaySet {
    const created = new ReplaySet(
      {
        id: input.id,
        station: input.station,
        entries: [],
        createdAt: input.at,
        refreshedAt: null,
        lastRefresh: null,
        failedRefreshes: null,
        stationGoneAt: null,
        dropped: [],
        version: 0,
      },
      false,
    );

    created.record(new ReplaySetCreated(input.id, input.station.workspaceId));

    return created;
  }

  static rehydrate(state: State): ReplaySet {
    if (state.entries.length > REPLAY_SET_SIZE) {
      throw new InconsistentStateError(
        HOLDER,
        `holds ${state.entries.length} runs, more than ${REPLAY_SET_SIZE}`,
      );
    }

    const runs = new Set(state.entries.map((each) => each.runId.value));
    const tasks = new Set(state.entries.map((each) => each.taskId.value));

    if (
      runs.size !== state.entries.length ||
      tasks.size !== state.entries.length
    ) {
      throw new InconsistentStateError(
        HOLDER,
        'holds one run or one task more than once',
      );
    }

    if (state.dropped.some((each) => runs.has(each.runId.value))) {
      throw new InconsistentStateError(HOLDER, 'holds a run it dropped');
    }

    if (state.failedRefreshes !== null && state.failedRefreshes.count < 1) {
      throw new InconsistentStateError(
        HOLDER,
        'waits to retry a refresh that never failed',
      );
    }

    return new ReplaySet(state, false);
  }

  get id(): ReplaySetId {
    return this.state.id;
  }

  get station(): ReplayedStation {
    return this.state.station;
  }

  get workspaceId(): WorkspaceId {
    return this.state.station.workspaceId;
  }

  get teamId(): TeamId {
    return this.state.station.teamId;
  }

  get entries(): readonly ReplaySetEntry[] {
    return this.state.entries;
  }

  get runs(): readonly RunId[] {
    return this.state.entries.map((each) => each.runId);
  }

  get createdAt(): Date {
    return this.state.createdAt;
  }

  // When its runs last changed: its last refresh that added or removed any, a run it dropped since, else its creation.
  get changedAt(): Date {
    return this.state.dropped.reduce(
      (latest, each) => (each.at > latest ? each.at : latest),
      this.state.lastRefresh?.at ?? this.state.createdAt,
    );
  }

  get refreshedAt(): Date | null {
    return this.state.refreshedAt;
  }

  get lastRefresh(): ReplaySetRefresh | null {
    return this.state.lastRefresh;
  }

  // How often its refresh has failed in a row, and when it may try again; null while its refreshes succeed.
  get failedRefreshes(): FailedRefreshes | null {
    return this.state.failedRefreshes;
  }

  get stationGoneAt(): Date | null {
    return this.state.stationGoneAt;
  }

  get isAtGoneStation(): boolean {
    return this.state.stationGoneAt !== null;
  }

  /**
   * The question the judge asks of the set's replays: where an accepted run changed no file it asks only where a
   * replay hands the task, so the station's claims alone tell good runs from bad.
   */
  get referenceQuestion(): ReferenceQuestion {
    return this.state.entries.some(
      (each) => each.reference.question === 'handover',
    )
      ? 'handover'
      : 'change';
  }

  get hasRunsToReplay(): boolean {
    return !this.isAtGoneStation && this.state.entries.length > 0;
  }

  get dropped(): readonly DroppedRun[] {
    return this.state.dropped;
  }

  wasDropped(run: RunId): boolean {
    return this.state.dropped.some((each) => each.runId.equals(run));
  }

  get version(): number {
    return this.state.version;
  }

  static holderOf(id: ReplaySetId): string {
    return `${HOLDER}:${id.value}`;
  }

  get holder(): string {
    return ReplaySet.holderOf(this.state.id);
  }

  digestOfEntries(sha256: (text: string) => string): SetEntriesDigest {
    return SetEntriesDigest.of(
      sha256(
        this.state.entries
          .map(({ runId, reference }) =>
            [
              runId.value,
              reference.run.value,
              ...[...reference.stacks].sort(),
            ].join(' '),
          )
          .sort()
          .join('\n'),
      ),
    );
  }

  get snapshot(): SetSnapshot {
    return SetSnapshot.of({
      id: this.state.id,
      station: this.state.station,
      entries: this.state.entries,
      isAtGoneStation: this.isAtGoneStation,
    });
  }

  referenceOf(run: RunId): AcceptedReference | undefined {
    return this.state.entries.find((each) => each.runId.equals(run))?.reference;
  }

  includes(run: RunId): boolean {
    return this.state.entries.some((each) => each.runId.equals(run));
  }

  holdsSameRunsAs(other: ReplaySet): boolean {
    return (
      this.state.entries.length === other.state.entries.length &&
      other.state.entries.every((each) => this.includes(each.runId))
    );
  }

  isAtStation(stationId: StationId): boolean {
    return this.state.station.stationId.equals(stationId);
  }

  stationLeft(at: Date): ReplaySet {
    if (this.isAtGoneStation) {
      return this;
    }

    const left = this.with({ stationGoneAt: at });

    left.record(new ReplaySetStationGone(this.id, this.workspaceId));

    return left;
  }

  stillAtItsStation(): void {
    if (this.isAtGoneStation) {
      throw new ReplaySetStationGoneError(this.id.value);
    }
  }

  refresh(changes: ReplaySetChanges, at: Date, users: SetUsers): ReplaySet {
    this.stillAtItsStation();

    if (users.inUse) {
      throw new ReplaySetInUseError(this.id.value);
    }

    const leaving = this.state.entries.filter((each) =>
      changes.remove.some((run) => run.equals(each.runId)),
    );

    if (leaving.length !== changes.remove.length) {
      const unknown = firstOf(
        changes.remove.filter((run) => !this.includes(run)),
      );
      throw new UnknownReplaySetEntryError(unknown?.value ?? '');
    }

    // An entry given up and taken in again as it was stays as it was: a refresh that changes nothing raises nothing.
    const returning = leaving.filter(
      (each) =>
        changes.add.some((run) => run.runId.equals(each.runId)) &&
        changes.references.get(each.runId.value)?.equals(each.reference) ===
          true,
    );
    const removed = leaving.filter((each) => !returning.includes(each));
    const kept = this.state.entries
      .filter((each) => !removed.includes(each))
      .map((each) => each.askedAs(changes.references.get(each.runId.value)));
    const entries = [...kept];

    for (const replayable of changes.add.filter(
      (each) => !returning.some((entry) => entry.runId.equals(each.runId)),
    )) {
      entries.push(
        this.entryOf(
          replayable,
          changes.references.get(replayable.runId.value),
          entries,
          at,
        ),
      );
    }

    const added = entries.slice(kept.length);

    if (entries.length > REPLAY_SET_SIZE) {
      throw new ReplaySetFullError(REPLAY_SET_SIZE);
    }

    if (added.length === 0 && removed.length === 0) {
      return this.with({ entries, refreshedAt: at, failedRefreshes: null });
    }

    const changed = this.with({
      entries,
      refreshedAt: at,
      failedRefreshes: null,
      lastRefresh: {
        at,
        added: added.map((each) => each.runId),
        removed: removed.map((each) => each.runId),
      },
    });

    changed.record(
      new ReplaySetEntriesChanged(
        this.id,
        this.workspaceId,
        this.state.station.lineId,
        this.state.station.stationId,
        entries.length !== this.state.entries.length,
      ),
    );

    return changed;
  }

  /**
   * Each entry asked the question its pinned reference, resolved again, gives
   * now: it follows the run people accepted, whatever a fresh reference pins.
   */
  askedAs(pinned: ReadonlyMap<string, AcceptedReference | null>): ReplaySet {
    const entries = this.state.entries.map((each) =>
      each.askedAs(pinned.get(each.runId.value) ?? undefined),
    );

    return entries.every((each, at) => each === this.state.entries[at])
      ? this
      : this.with({ entries });
  }

  // A refresh failed: the set waits longer before each retry, so a refresh that keeps failing does not spin.
  refreshFailed(at: Date): ReplaySet {
    const count = (this.state.failedRefreshes?.count ?? 0) + 1;

    return this.with({
      failedRefreshes: {
        count,
        retryAt: REFRESH_RETRY.nextUnlimitedAttemptAt(count, at),
      },
    });
  }

  drop(run: RunId, at: Date, users: SetUsers): ReplaySet {
    this.stillAtItsStation();

    if (users.inUse) {
      throw new ReplaySetInUseError(this.id.value);
    }

    if (!this.includes(run)) {
      throw new UnknownReplaySetEntryError(run.value);
    }

    const dropped = this.with({
      entries: this.state.entries.filter((each) => !each.runId.equals(run)),
      dropped: [
        ...this.state.dropped.filter(
          (each) => at.getTime() - each.at.getTime() <= KEPT_RUN_MAX_AGE_MS,
        ),
        { runId: run, at },
      ],
    });

    dropped.record(
      new ReplaySetEntriesChanged(
        this.id,
        this.workspaceId,
        this.state.station.lineId,
        this.state.station.stationId,
        true,
      ),
    );

    return dropped;
  }

  delete(): ReplaySet {
    const deleted = new ReplaySet(this.state, true);

    deleted.inheritEvents(this);
    deleted.record(new ReplaySetDeleted(this.id, this.workspaceId));

    return deleted;
  }

  private entryOf(
    replayable: Replayable,
    reference: AcceptedReference | undefined,
    entries: readonly ReplaySetEntry[],
    at: Date,
  ): ReplaySetEntry {
    const run = replayable.runId;

    if (replayable.unreplayableReason !== null || replayable.taskId === null) {
      throw new UnreplayableEntryError(
        run.value,
        replayable.unreplayableReason ?? 'not-a-task-run',
        replayable.reason ?? 'It did not work a task of its own.',
      );
    }

    if (!replayable.stationId?.equals(this.state.station.stationId)) {
      throw new ReplaySetEntryElsewhereError(run.value);
    }

    if (this.wasDropped(run)) {
      throw new ReplaySetEntryDroppedError(run.value);
    }

    const task = replayable.taskId;

    if (!reference) {
      throw new ReplaySetEntryUnreferencedError(run.value);
    }

    if (
      entries.some((each) => each.runId.equals(run) || each.taskId.equals(task))
    ) {
      throw new ReplaySetEntryTakenError(run.value);
    }

    return ReplaySetEntry.of({
      runId: run,
      taskId: task,
      endedAt: replayable.endedAt,
      addedAt: at,
      reference,
    });
  }

  private with(part: Partial<State>): ReplaySet {
    const next = new ReplaySet({ ...this.state, ...part }, this.isDeleted);

    next.inheritEvents(this);

    return next;
  }
}
