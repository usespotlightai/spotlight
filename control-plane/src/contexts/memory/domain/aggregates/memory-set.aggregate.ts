import { Memory } from '@memory/domain/entities/memory.entity';
import { MemorySetCreated } from '@memory/domain/events/memory-set-created.event';
import { MemorySetDeleted } from '@memory/domain/events/memory-set-deleted.event';
import { MemorySetUpdated } from '@memory/domain/events/memory-set-updated.event';
import { MemorySetVersionConflictError } from '@memory/domain/exceptions/memory-set-version-conflict.error';
import type { MemoryFile } from '@memory/domain/value-objects/memory-file.vo';
import type { MemoryKey } from '@memory/domain/value-objects/memory-key.vo';
import type { MemoryName } from '@memory/domain/value-objects/memory-name.vo';
import type { MemoryRevisionId } from '@memory/domain/value-objects/memory-revision-id.vo';
import type { MemorySetId } from '@memory/domain/value-objects/memory-set-id.vo';
import {
  type LineLayout,
  MemorySetPlace,
  type PlaceKeys,
} from '@memory/domain/value-objects/memory-set-place.vo';
import type { MemorySetSource } from '@memory/domain/value-objects/memory-set-source.vo';
import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import { ImmutableFieldError } from '@shared-kernel/domain/exceptions/immutable-field.error';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { ConfigurationChange } from '@shared-kernel/domain/value-objects/configuration-change.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const MEMORY_SET_RESOURCE = 'memory-set';

export interface NamedMemoryFile {
  readonly name: MemoryName;
  readonly file: MemoryFile;
}

interface State {
  readonly id: MemorySetId;
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly place: MemorySetPlace;
  readonly source: MemorySetSource | null;
  readonly writable: boolean;
  readonly memories: readonly Memory[];
  readonly appliedAt: Date;
  readonly version: number;
  readonly deleted: boolean;
}

export interface MemorySetApply {
  readonly source: MemorySetSource | null;
  readonly files: readonly NamedMemoryFile[];
  readonly writable: boolean;
  readonly lines: readonly LineLayout[];
  readonly revisions: () => MemoryRevisionId;
  readonly at: Date;
  readonly by: ChangeActor;
}

const namedOnce = (files: readonly NamedMemoryFile[]): void => {
  const names = files.map((each) => each.name.value);

  if (new Set(names).size !== names.length) {
    throw new InconsistentStateError(
      'memory set',
      'has two files of the same name',
    );
  }
};

const fixedFor = (
  place: MemorySetPlace,
  keys: PlaceKeys,
): ImmutableFieldError | null => {
  const field =
    place.line !== keys.line
      ? 'line'
      : place.station !== keys.station
        ? 'station'
        : null;

  if (field === null) {
    return null;
  }

  const because = `is fixed for the life of a memory set and cannot change from ${place[field] ?? 'none'} to ${keys[field] ?? 'none'}. Please replace it instead`;

  return new ImmutableFieldError(
    field,
    because,
    `A memory set's ${field} ${because}.`,
  );
};

/**
 * What a team remembers at one place, the whole team, a line or a station, as its configuration sends it: one file
 * per memory. Every apply keeps a memory whose file is unchanged and brings in a new revision of one whose file
 * changed, so at most one revision of a name stands at once and earlier ones stay readable as of their time.
 */
export class MemorySet extends EventRecorder {
  private constructor(private readonly state: State) {
    super();
  }

  static create(
    input: MemorySetApply & {
      id: MemorySetId;
      workspaceId: WorkspaceId;
      teamId: TeamId;
      keys: PlaceKeys;
    },
  ): MemorySet {
    namedOnce(input.files);

    const created = new MemorySet({
      id: input.id,
      workspaceId: input.workspaceId,
      teamId: input.teamId,
      place: MemorySetPlace.resolved(input.keys, input.lines),
      source: input.source,
      writable: input.writable && input.source !== null,
      memories: input.files.map((each) =>
        Memory.stood({
          revisionId: input.revisions(),
          name: each.name,
          file: each.file,
          at: input.at,
        }),
      ),
      appliedAt: input.at,
      version: 0,
      deleted: false,
    });

    created.record(
      new MemorySetCreated(
        created.id,
        created.teamId,
        created.memories.map((each) => each.name.value),
        ConfigurationChange.created(created.whatChanged, input.by),
      ),
    );

    return created;
  }

  static rehydrate(input: {
    id: MemorySetId;
    workspaceId: WorkspaceId;
    teamId: TeamId;
    place: MemorySetPlace;
    source: MemorySetSource | null;
    writable: boolean;
    memories: readonly Memory[];
    appliedAt: Date;
    version: number;
  }): MemorySet {
    if (input.version < 1) {
      throw new InconsistentStateError(
        'memory set',
        'was stored without a version',
      );
    }

    if (input.writable && input.source === null) {
      throw new InconsistentStateError(
        'memory set',
        'is writable without a source folder',
      );
    }

    namedOnce(input.memories);

    if (
      input.memories.some(
        (each) => each.stoodFrom.getTime() > input.appliedAt.getTime(),
      )
    ) {
      throw new InconsistentStateError(
        'memory set',
        'has a memory that stood after its last apply',
      );
    }

    return new MemorySet({ ...input, deleted: false });
  }

  assertVersion(version: number): void {
    if (version !== this.version) {
      throw new MemorySetVersionConflictError(this.id.value);
    }
  }

  update(input: MemorySetApply & { keys: PlaceKeys }): MemorySet {
    this.guardLive();

    const fixed = fixedFor(this.place, MemorySetPlace.keys(input.keys));

    if (fixed) {
      throw fixed;
    }

    namedOnce(input.files);

    const at = this.notBeforeLastApply(input.at);
    const place = MemorySetPlace.resolved(input.keys, input.lines);
    const moved = !place.sameIds(this.place);
    const memories = input.files.map(
      (each) =>
        (moved
          ? null
          : this.standing(each.name)?.appliedAs(
              each.file,
              input.revisions,
              at,
            )) ??
        Memory.stood({
          revisionId: input.revisions(),
          name: each.name,
          file: each.file,
          at,
        }),
    );
    const updated = this.with({
      place,
      source: input.source,
      writable: input.writable && input.source !== null,
      memories,
      appliedAt: at,
    });

    updated.record(
      new MemorySetUpdated(
        this.id,
        this.teamId,
        memories
          .filter((each) => !this.holdsRevision(each.revisionId))
          .map((each) => each.name.value),
        this.memories
          .filter((each) => !memories.some((one) => one.name.equals(each.name)))
          .map((each) => each.name.value),
        ConfigurationChange.updated(this.whatChanged, input.by),
      ),
    );

    return updated;
  }

  delete(at: Date, by: ChangeActor): MemorySet {
    this.guardLive();

    const deleted = this.with({
      memories: [],
      appliedAt: this.notBeforeLastApply(at),
      deleted: true,
    });

    deleted.record(
      new MemorySetDeleted(
        this.id,
        this.teamId,
        this.memories.map((each) => each.name.value),
        ConfigurationChange.deleted(this.whatChanged, by),
      ),
    );

    return deleted;
  }

  get id(): MemorySetId {
    return this.state.id;
  }

  get workspaceId(): WorkspaceId {
    return this.state.workspaceId;
  }

  get teamId(): TeamId {
    return this.state.teamId;
  }

  get place(): MemorySetPlace {
    return this.state.place;
  }

  get source(): MemorySetSource | null {
    return this.state.source;
  }

  get writable(): boolean {
    return this.state.writable;
  }

  get memories(): readonly Memory[] {
    return this.state.memories;
  }

  get appliedAt(): Date {
    return this.state.appliedAt;
  }

  get version(): number {
    return this.state.version;
  }

  get isNew(): boolean {
    return this.state.version === 0;
  }

  get isDeleted(): boolean {
    return this.state.deleted;
  }

  keyOf(name: MemoryName): MemoryKey {
    return this.state.place.keyOf(name);
  }

  standing(name: MemoryName): Memory | null {
    return this.state.memories.find((each) => each.name.equals(name)) ?? null;
  }

  private holdsRevision(revisionId: MemoryRevisionId): boolean {
    return this.state.memories.some((each) =>
      each.revisionId.equals(revisionId),
    );
  }

  private notBeforeLastApply(at: Date): Date {
    return at.getTime() < this.state.appliedAt.getTime()
      ? this.state.appliedAt
      : at;
  }

  private get whatChanged() {
    return {
      resource: MEMORY_SET_RESOURCE,
      id: this.id.value,
      key: this.place.folder || 'team',
    };
  }

  private with(change: Partial<State>): MemorySet {
    const next = new MemorySet({ ...this.state, ...change });

    next.inheritEvents(this);

    return next;
  }

  private guardLive(): void {
    if (this.isDeleted) {
      throw new InconsistentStateError(
        'memory set',
        'was changed after it was deleted',
      );
    }
  }
}
