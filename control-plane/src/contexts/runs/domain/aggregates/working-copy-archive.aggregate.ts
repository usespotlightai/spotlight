import { InvalidStartingPointError } from '@runs/domain/exceptions/invalid-starting-point.error';
import { InvalidWorkingCopyArchiveTransitionError } from '@runs/domain/exceptions/invalid-working-copy-archive-transition.error';
import { InvalidWorkingCopyArchiveError } from '@runs/domain/exceptions/invalid-working-copy-archive.error';
import { WorkingCopyArchiveNotUploadedError } from '@runs/domain/exceptions/working-copy-archive-not-uploaded.error';
import {
  WORKING_COPY_ARCHIVE_LIFECYCLE,
  type WorkingCopyArchiveStatus,
} from '@runs/domain/lifecycles/working-copy-archive.lifecycle';
import type { ArchiveDigest } from '@runs/domain/value-objects/archive-digest.vo';
import type { ArchiveGrantee } from '@runs/domain/value-objects/archive-grantee.vo';
import {
  type ArchiveLocation,
  StoreSnapshot,
} from '@runs/domain/value-objects/archive-location.vo';
import type { ArchiveSize } from '@runs/domain/value-objects/archive-size.vo';
import { RestoredArchive } from '@runs/domain/value-objects/restored-archive.vo';
import { SnapshotRemoval } from '@runs/domain/value-objects/snapshot-removal.vo';
import type { WorkingCopyArchiveId } from '@runs/domain/value-objects/working-copy-archive-id.vo';
import type { WorkingCopyKey } from '@runs/domain/value-objects/working-copy-key.vo';
import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { StateOf } from '@shared-kernel/domain/lifecycle';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { SandboxId } from '@shared-kernel/domain/value-objects/sandbox-id.vo';
import type { SnapshotName } from '@shared-kernel/domain/value-objects/working-copy-names.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const RETENTION_AFTER_RELEASE_MS = 7 * 24 * 60 * 60_000;
const RETENTION_AFTER_SUPERSEDED_MS = 60 * 60_000;
const RETENTION_AFTER_STARTED_FROM_MS = 30 * 24 * 60 * 60_000;
const INCOMPLETE_ARCHIVE_WAIT_MS = 24 * 60 * 60_000;

export interface StoredArchive {
  readonly size: ArchiveSize;
  readonly digest: ArchiveDigest;
}

export interface ArchiveRemovalCutoffs {
  readonly grantedIncompleteBy: Date;
  readonly supersededBy: Date;
  readonly releasedBy: Date;
  readonly startedFromBy: Date;
}

export interface HolderState {
  readonly released: boolean;
  readonly changedAt: Date;
}

export interface ArchiveFacts {
  readonly holder: HolderState | null;
  readonly supersededAt: Date | null;
  // An older completed archive of the same working copy is still stored.
  readonly olderStored: boolean;
  readonly lastStartedFromAt: Date | null;
  readonly pinned: boolean;
}

type WorkingCopyArchiveStage = StateOf<
  WorkingCopyArchiveStatus,
  {
    granted: object;
    completed: { at: Date };
    removed: { completedAt: Date | null; removalQueuedAt: Date | null };
  }
>;

type StoredArchiveStage = Exclude<WorkingCopyArchiveStage, { kind: 'removed' }>;

interface State {
  readonly id: WorkingCopyArchiveId;
  readonly workspaceId: WorkspaceId;
  readonly workingCopyKey: WorkingCopyKey;
  readonly grantedTo: ArchiveGrantee;
  readonly location: ArchiveLocation;
  readonly grantedAt: Date;
  readonly stage: WorkingCopyArchiveStage;
  readonly version: number;
}

interface StoredState extends Omit<State, 'stage'> {
  readonly stage: StoredArchiveStage;
}

const after = (at: Date, ms: number): number => at.getTime() + ms;

export class WorkingCopyArchive extends EventRecorder {
  private constructor(private readonly state: State) {
    super();
  }

  static grant(input: {
    id: WorkingCopyArchiveId;
    workspaceId: WorkspaceId;
    workingCopyKey: WorkingCopyKey | null;
    held: boolean;
    grantee: ArchiveGrantee;
    location: ArchiveLocation;
    at: Date;
  }): WorkingCopyArchive {
    const { workingCopyKey, held } = input;

    if (!workingCopyKey || !held) {
      throw new InvalidWorkingCopyArchiveError(
        'is stored only for work that continues in a later run',
      );
    }

    return new WorkingCopyArchive({
      id: input.id,
      workspaceId: input.workspaceId,
      workingCopyKey,
      grantedTo: input.grantee,
      location: input.location,
      grantedAt: input.at,
      stage: { kind: 'granted' },
      version: 0,
    });
  }

  static removalCutoffs(now: Date): ArchiveRemovalCutoffs {
    const before = (ms: number): Date => new Date(now.getTime() - ms);

    return {
      grantedIncompleteBy: before(INCOMPLETE_ARCHIVE_WAIT_MS),
      supersededBy: before(RETENTION_AFTER_SUPERSEDED_MS),
      releasedBy: before(RETENTION_AFTER_RELEASE_MS),
      startedFromBy: before(RETENTION_AFTER_STARTED_FROM_MS),
    };
  }

  static rehydrate(state: StoredState): WorkingCopyArchive {
    if (!Number.isInteger(state.version) || state.version < 0) {
      throw new InconsistentStateError(
        'working copy archive',
        `has an impossible version (${state.version})`,
      );
    }

    if (state.stage.kind === 'completed' && state.stage.at < state.grantedAt) {
      throw new InconsistentStateError(
        'working copy archive',
        'was completed before it was granted',
      );
    }

    return new WorkingCopyArchive(state);
  }

  get id(): WorkingCopyArchiveId {
    return this.state.id;
  }

  get workspaceId(): WorkspaceId {
    return this.state.workspaceId;
  }

  get workingCopyKey(): WorkingCopyKey {
    return this.state.workingCopyKey;
  }

  get grantedTo(): ArchiveGrantee {
    return this.state.grantedTo;
  }

  get location(): ArchiveLocation {
    return this.state.location;
  }

  // The snapshot that holds the archive in a store of the hosts; null for an archive in Spotlight's storage.
  get snapshot(): SnapshotName | null {
    return this.state.location.kind === 'snapshot'
      ? StoreSnapshot.nameOf(this.state.id)
      : null;
  }

  get grantedAt(): Date {
    return this.state.grantedAt;
  }

  get completedAt(): Date | null {
    const { stage } = this.state;

    switch (stage.kind) {
      case 'granted':
        return null;
      case 'completed':
        return stage.at;
      case 'removed':
        return stage.completedAt;
    }
  }

  get isCompleted(): boolean {
    return this.completedAt !== null;
  }

  get isDiscarded(): boolean {
    return this.state.stage.kind === 'removed';
  }

  get status(): WorkingCopyArchiveStatus {
    return this.state.stage.kind;
  }

  get version(): number {
    return this.state.version;
  }

  get restored(): RestoredArchive {
    if (!this.isCompleted) {
      throw new InvalidStartingPointError(
        `names archive ${this.state.id.value}, which was never completed`,
      );
    }

    return RestoredArchive.of(
      this.state.id,
      this.state.workspaceId,
      this.state.workingCopyKey,
    );
  }

  isAvailableIn(workspaceId: WorkspaceId): boolean {
    return (
      this.isCompleted &&
      !this.isDiscarded &&
      this.state.workspaceId.equals(workspaceId)
    );
  }

  grantedFor(run: RunId): boolean {
    return this.state.grantedTo.isRun(run);
  }

  grantedForSandbox(sandboxId: SandboxId): boolean {
    return this.state.grantedTo.isSandbox(sandboxId);
  }

  // A snapshot is complete once the host has made it; Spotlight cannot reach the store to check it.
  complete(stored: StoredArchive | null, at: Date): WorkingCopyArchive {
    if (this.isCompleted) {
      return this;
    }

    const { location } = this.state;

    if (location.kind === 'snapshot') {
      return this.completedOn(at);
    }

    if (!stored) {
      throw new WorkingCopyArchiveNotUploadedError(
        this.state.id.value,
        'was never uploaded',
      );
    }

    if (
      !stored.size.equals(location.size) ||
      !stored.digest.equals(location.digest)
    ) {
      throw new WorkingCopyArchiveNotUploadedError(
        this.state.id.value,
        'was uploaded with a different size or SHA-256 than granted',
      );
    }

    return this.completedOn(at);
  }

  removableAt(now: Date, facts: ArchiveFacts): boolean {
    const { completedAt } = this;
    const { grantedAt } = this.state;
    const at = now.getTime();

    if (!completedAt) {
      return at >= after(grantedAt, INCOMPLETE_ARCHIVE_WAIT_MS);
    }

    if (!facts.holder) {
      return true;
    }

    if (facts.pinned) {
      return false;
    }

    if (
      facts.lastStartedFromAt &&
      at < after(facts.lastStartedFromAt, RETENTION_AFTER_STARTED_FROM_MS)
    ) {
      return false;
    }

    if (
      facts.supersededAt &&
      at >= after(facts.supersededAt, RETENTION_AFTER_SUPERSEDED_MS)
    ) {
      return true;
    }

    // A task opened again would otherwise go on from the older files that this one replaced.
    if (facts.holder.released && !facts.olderStored) {
      const since = Math.max(
        completedAt.getTime(),
        facts.holder.changedAt.getTime(),
      );

      return at >= since + RETENTION_AFTER_RELEASE_MS;
    }

    return false;
  }

  remove(now: Date, facts: ArchiveFacts): WorkingCopyArchive {
    if (!this.removableAt(now, facts)) {
      throw new InvalidWorkingCopyArchiveTransitionError(
        'can be removed only when no later run will restore it',
      );
    }

    const { stage } = this.state;

    return this.with({
      stage: {
        kind:
          stage.kind === 'removed'
            ? stage.kind
            : WORKING_COPY_ARCHIVE_LIFECYCLE.next('remove', stage.kind),
        completedAt: this.completedAt,
        removalQueuedAt: now,
      },
    });
  }

  // The snapshot that a host of the store deletes once this archive is removed; null for a tar, which Spotlight's
  // storage deletes, and for an archive not removed.
  get snapshotRemoval(): SnapshotRemoval | null {
    const { location, stage } = this.state;

    return stage.kind === 'removed' &&
      stage.removalQueuedAt &&
      location.kind === 'snapshot'
      ? SnapshotRemoval.of({
          archiveId: this.state.id,
          workspaceId: this.state.workspaceId,
          store: location.store,
          queuedAt: stage.removalQueuedAt,
        })
      : null;
  }

  private completedOn(at: Date): WorkingCopyArchive {
    const { stage } = this.state;

    if (stage.kind === 'removed') {
      return this.with({
        stage: { ...stage, completedAt: at, removalQueuedAt: null },
      });
    }

    return this.with({
      stage: {
        kind: WORKING_COPY_ARCHIVE_LIFECYCLE.next('complete', stage.kind),
        at,
      },
    });
  }

  private with(part: Partial<State>): WorkingCopyArchive {
    const next = new WorkingCopyArchive({ ...this.state, ...part });

    next.inheritEvents(this);

    return next;
  }
}
