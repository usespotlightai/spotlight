// The Terraform states of a workspace and their texts, in memory: what the oracle of the state backend writes to.
import type {
  StateBodyAt,
  TerraformStateBodiesPort,
} from '@configuration/application/ports/terraform-state-bodies.port';
import type {
  LatestStateVersion,
  TerraformStateReaderPort,
} from '@configuration/application/ports/terraform-state-reader.port';
import { TerraformState } from '@configuration/domain/aggregates/terraform-state.aggregate';
import { TerraformStateVersionConflictError } from '@configuration/domain/exceptions/terraform-state-version-conflict.error';
import type { TerraformStateRepository } from '@configuration/domain/repositories/terraform-state.repository';
import type { StateName } from '@configuration/domain/value-objects/state-name.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export type Trouble =
  | 'its text is not stored'
  | 'it breaks off before its save'
  | 'it breaks off after its save';

// Saves as the database does: a state only over the version it was read at, one state for each name of a workspace, and
// the events of a save with it.
export class TerraformStatesInMemory
  implements TerraformStateRepository, TerraformStateReaderPort
{
  told: readonly DomainEvent[] = [];
  // Comes after the next read of a state, before the one who read it does anything with it.
  meanwhile: (() => Promise<void>) | null = null;
  trouble: Trouble | null = null;
  #states: readonly TerraformState[] = [];

  async named(
    workspaceId: WorkspaceId,
    name: StateName,
  ): Promise<TerraformState | null> {
    const found = this.stored(workspaceId, name);
    const { meanwhile } = this;

    this.meanwhile = null;
    await meanwhile?.();

    return found;
  }

  async ofWorkspace(
    workspaceId: WorkspaceId,
  ): Promise<readonly TerraformState[]> {
    return this.#states.filter((each) => each.workspaceId.equals(workspaceId));
  }

  async latestOf(
    workspaceId: WorkspaceId,
    name: StateName,
  ): Promise<LatestStateVersion | null> {
    const state = this.stored(workspaceId, name);

    return state?.latest
      ? {
          at: { workspaceId, stateId: state.id, versionId: state.latest.id },
          number: state.latest.number,
        }
      : null;
  }

  async save(state: TerraformState): Promise<void> {
    this.breakOff('it breaks off before its save');

    const stored = this.stored(state.workspaceId, state.name);

    if ((stored?.version ?? 0) !== state.version) {
      throw new TerraformStateVersionConflictError(state.name.value);
    }

    this.#states = [
      ...this.#states.filter((each) => each !== stored),
      ...(state.isDeleted
        ? []
        : [
            TerraformState.rehydrate({
              id: state.id,
              workspaceId: state.workspaceId,
              name: state.name,
              lock: state.lock,
              versions: state.versions,
              version: state.version + 1,
            }),
          ]),
    ];
    this.told = [...this.told, ...state.pullEvents()];
    this.breakOff('it breaks off after its save');
  }

  stored(workspaceId: WorkspaceId, name: StateName): TerraformState | null {
    return (
      this.#states.find(
        (each) =>
          each.workspaceId.equals(workspaceId) && each.name.equals(name),
      ) ?? null
    );
  }

  // A trouble comes once.
  breakOff(as: Trouble): void {
    if (this.trouble === as) {
      this.trouble = null;
      throw new Error('Connection terminated unexpectedly');
    }
  }
}

const placeOf = (at: StateBodyAt): string =>
  [at.workspaceId.value, at.stateId.value, at.versionId.value].join('/');

export class StateBodiesInMemory implements TerraformStateBodiesPort {
  readonly #bodies = new Map<string, Uint8Array>();

  constructor(private readonly states: TerraformStatesInMemory) {}

  get places(): readonly string[] {
    return [...this.#bodies.keys()];
  }

  async put(at: StateBodyAt, body: Uint8Array): Promise<void> {
    this.states.breakOff('its text is not stored');
    this.#bodies.set(placeOf(at), body);
  }

  async read(at: StateBodyAt): Promise<Uint8Array | null> {
    return this.#bodies.get(placeOf(at)) ?? null;
  }

  async remove(at: readonly StateBodyAt[]): Promise<void> {
    for (const each of at) {
      this.#bodies.delete(placeOf(each));
    }
  }

  async removeForWorkspace(workspaceId: WorkspaceId): Promise<void> {
    for (const place of this.places) {
      if (place.startsWith(`${workspaceId.value}/`)) {
        this.#bodies.delete(place);
      }
    }
  }
}
