// The lines of a team, and the tasks at their stations, in memory: what the oracles of a line's config save to.
import type {
  LineSave,
  StationDeletionGuardPort,
  StationTaskCount,
} from '@lines/application/ports/station-deletion-guard.port';
import { Line } from '@lines/domain/aggregates/line.aggregate';
import { LineAlreadyExistsError } from '@lines/domain/exceptions/line-already-exists.error';
import { LineRoleTakenError } from '@lines/domain/exceptions/line-role-taken.error';
import { LineVersionConflictError } from '@lines/domain/exceptions/line-version-conflict.error';
import type { LineRepository } from '@lines/domain/repositories/line.repository';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

const storedAs = (line: Line, version: number): Line =>
  Line.rehydrate({
    id: line.id,
    workspaceId: line.workspaceId,
    teamId: line.teamId,
    key: line.key,
    name: line.name,
    stations: line.stations,
    reactions: line.reactions,
    role: line.role,
    repositories: line.repositories.entries,
    reviews: line.reviews,
    replayCheck: line.replayCheck,
    source: line.source,
    defaultAgent: line.defaultAgent,
    maintenance: line.maintenance,
    fileByDefault: line.fileByDefault,
    version,
  });

// Saves as the database does: a line only over the version it was read at, one line for each key and role of a team, and
// what a transaction wrote is gone when it fails.
export class LinesInMemory
  implements LineRepository, StationDeletionGuardPort, TransactionPort
{
  told: readonly DomainEvent[] = [];
  released: readonly string[] = [];
  // The station of each task.
  tasks: readonly StationId[] = [];
  #lines: readonly Line[] = [];

  get all(): readonly Line[] {
    return this.#lines;
  }

  async inTransaction<T>(work: () => Promise<T>): Promise<T> {
    const before = [this.#lines, this.told, this.released] as const;

    try {
      return await work();
    } catch (error) {
      [this.#lines, this.told, this.released] = before;
      throw error;
    }
  }

  async add(added: Line): Promise<void> {
    const ofItsTeam = this.#lines.filter((each) =>
      each.teamId.equals(added.teamId),
    );

    if (ofItsTeam.some((each) => each.key.equals(added.key))) {
      throw new LineAlreadyExistsError(added.key.value);
    }

    this.guardRole(added);

    this.#lines = [...this.#lines, storedAs(added, added.version)];
    this.told = [...this.told, ...added.pullEvents()];
  }

  async save(saved: Line): Promise<void> {
    const stored = await this.find(saved.id);

    if (stored?.version !== saved.version) {
      throw new LineVersionConflictError(saved.id.value);
    }

    if (!saved.isDeleted) {
      this.guardRole(saved);
    }

    this.#lines = this.#lines.flatMap((each) =>
      each !== stored
        ? [each]
        : saved.isDeleted
          ? []
          : [storedAs(saved, saved.version + 1)],
    );
    this.told = [...this.told, ...saved.pullEvents()];
  }

  private guardRole(line: Line): void {
    const role = line.role;

    if (
      role &&
      this.#lines.some(
        (each) =>
          !each.equals(line) &&
          each.teamId.equals(line.teamId) &&
          each.role?.equals(role),
      )
    ) {
      throw new LineRoleTakenError({ line: line.key, role, others: [] });
    }
  }

  async find(id: LineId): Promise<Line | null> {
    return this.#lines.find((each) => each.id.equals(id)) ?? null;
  }

  findToReplace(id: LineId): Promise<Line | null> {
    return this.find(id);
  }

  async ofTeam(teamId: TeamId): Promise<readonly Line[]> {
    return this.#lines.filter((each) => each.teamId.equals(teamId));
  }

  withDefaultAssignee(): never {
    throw new Error('Nothing here looks for a default assignee');
  }

  async lockedTaskCountsAt(
    _save: LineSave,
    stationIds: readonly StationId[],
  ): Promise<readonly StationTaskCount[]> {
    return stationIds.map((stationId) => ({
      stationId,
      tasks: this.tasks.filter((each) => each.equals(stationId)).length,
    }));
  }

  async release(stationIds: readonly StationId[]): Promise<void> {
    this.released = [...this.released, ...stationIds.map((each) => each.value)];
  }
}
