import type { NamedMemoryFile } from '@memory/domain/aggregates/memory-set.aggregate';
import { MemoryKey } from '@memory/domain/value-objects/memory-key.vo';
import { MemoryRevisionId } from '@memory/domain/value-objects/memory-revision-id.vo';
import { MemoryScope } from '@memory/domain/value-objects/memory-scope.vo';
import { MemorySetId } from '@memory/domain/value-objects/memory-set-id.vo';
import { StandingMemory } from '@memory/domain/value-objects/standing-memory.vo';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

interface ScopeKeys {
  readonly line: string | null;
  readonly station: string | null;
}

/** One scope as a plan leaves it: its files, or none when the plan removes its set; where it is, when the team has it. */
export interface PlannedScope extends ScopeKeys {
  readonly files: readonly NamedMemoryFile[] | null;
  readonly at: {
    readonly lineId: LineId | null;
    readonly stationId: StationId | null;
  } | null;
}

const sameScope = (one: ScopeKeys, other: ScopeKeys): boolean =>
  one.line === other.line && one.station === other.station;

const addressOf = (scope: ScopeKeys): string =>
  [scope.line, scope.station].filter((each) => each !== null).join('/');

/**
 * The memories a candidate's runs get in place of what stands: each planned scope replaces every memory of its scope,
 * and a removed scope leaves none.
 */
export class PlannedMemories {
  private constructor(
    private readonly scopes: readonly ScopeKeys[],
    readonly memories: readonly StandingMemory[],
  ) {}

  static none(): PlannedMemories {
    return new PlannedMemories([], []);
  }

  static of(input: {
    teamId: TeamId;
    workspaceId: WorkspaceId;
    standingFrom: Date;
    scopes: readonly PlannedScope[];
  }): PlannedMemories {
    const memories = input.scopes.flatMap((scope) => {
      const { at, files } = scope;

      if (!at || !files) {
        return [];
      }

      return files.map(({ name, file }) => {
        const key = MemoryKey.of({
          line: scope.line,
          station: scope.station,
          name,
        });

        return StandingMemory.of({
          revisionId: MemoryRevisionId.of(
            `planned:${key.value}:${file.digest}`,
          ),
          workspaceId: input.workspaceId,
          setId: MemorySetId.of(`planned:${addressOf(scope)}`),
          key,
          scope: MemoryScope.of({
            teamId: input.teamId,
            lineId: at.lineId,
            stationId: at.stationId,
            repository: file.repository,
            paths: file.paths,
          }),
          body: file.body,
          content: file.content,
          digest: file.digest,
          stoodFrom: input.standingFrom,
          stoodUntil: null,
        });
      });
    });

    return new PlannedMemories(
      input.scopes.map(({ line, station }) => ({ line, station })),
      memories,
    );
  }

  get isEmpty(): boolean {
    return this.scopes.length === 0;
  }

  replaces(key: MemoryKey): boolean {
    return this.scopes.some((each) => sameScope(each, key));
  }

  isPlanned(memory: StandingMemory): boolean {
    return this.memories.includes(memory);
  }

  over(standing: readonly StandingMemory[]): StandingMemory[] {
    return [
      ...standing.filter((each) => !this.replaces(each.key)),
      ...this.memories,
    ];
  }

  withKeys(keys: readonly MemoryKey[]): StandingMemory[] {
    return this.memories.filter((memory) =>
      keys.some((each) => each.equals(memory.key)),
    );
  }
}
