import type { MemorySetResourceDto } from '@memory/application/dto/memory-set-resource.dto';
import type { LinesPort } from '@memory/application/ports/lines.port';
import type { MemoryFoldersPort } from '@memory/application/ports/memory-folders.port';
import { MemorySetProblems } from '@memory/application/rendering/memory-set-problems';
import type {
  MemorySet,
  NamedMemoryFile,
} from '@memory/domain/aggregates/memory-set.aggregate';
import { InvalidMemorySetError } from '@memory/domain/exceptions/invalid-memory-set.error';
import { matchesSourceFolder } from '@memory/domain/services/source-folder';
import {
  type LineLayout,
  MemorySetPlace,
  type PlaceKeys,
} from '@memory/domain/value-objects/memory-set-place.vo';
import type { MemorySetSource } from '@memory/domain/value-objects/memory-set-source.vo';
import { firstOf } from '@shared-kernel/domain/item-at';
import type { ConfigurationProblem } from '@shared-kernel/domain/value-objects/configuration-problem.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const nowhereOf = (
  place: MemorySetPlace,
  lines: readonly LineLayout[],
): ConfigurationProblem | null => {
  const gone = place.goneIn(lines);

  return gone === null
    ? null
    : MemorySetProblems.nowhere(gone, place[gone] ?? '');
};

export const warningsOf = (
  place: MemorySetPlace | PlaceKeys,
  source: MemorySetSource | null,
  writable: boolean,
  lines: readonly LineLayout[],
): ConfigurationProblem[] => {
  const nowhere = 'standsIn' in place ? nowhereOf(place, lines) : null;

  return [
    ...(nowhere ? [nowhere] : []),
    ...(source && !writable
      ? [MemorySetProblems.notWritable(source.repository.value, source.path)]
      : []),
  ];
};

export const placeCheckOf = (
  keys: PlaceKeys,
  lines: readonly LineLayout[],
): {
  readonly problems: ConfigurationProblem[];
  readonly warnings: ConfigurationProblem[];
} => {
  try {
    MemorySetPlace.keys(keys);
  } catch (error) {
    if (error instanceof InvalidMemorySetError) {
      return { problems: [MemorySetProblems.invalid(error)], warnings: [] };
    }

    throw error;
  }

  try {
    MemorySetPlace.resolved(keys, lines);
  } catch (error) {
    if (error instanceof InvalidMemorySetError) {
      return {
        problems: [],
        warnings: [
          MemorySetProblems.notYetThere(
            error.field.includes('station') ? 'station' : 'line',
          ),
        ],
      };
    }

    throw error;
  }

  return { problems: [], warnings: [] };
};

export class MemorySetResources {
  constructor(
    private readonly lines: LinesPort,
    private readonly folders: MemoryFoldersPort,
  ) {}

  async layoutsOf(teamId: TeamId): Promise<LineLayout[]> {
    return (await this.lines.ofTeam(teamId)).map((line) => ({
      id: line.id,
      key: line.key,
      stations: line.stations.map((each) => ({ id: each.id, key: each.key })),
    }));
  }

  async writable(
    workspaceId: WorkspaceId,
    source: MemorySetSource | null,
    files: readonly NamedMemoryFile[],
  ): Promise<boolean> {
    return source
      ? matchesSourceFolder(
          await this.folders.filesIn(workspaceId, source),
          files,
        )
      : false;
  }

  async view(set: MemorySet, teamKey: string): Promise<MemorySetResourceDto> {
    return viewOf(set, teamKey, await this.layoutsOf(set.teamId));
  }

  /** The views of one team's memory sets, reading its lines once. */
  async views(
    sets: readonly MemorySet[],
    teamKey: string,
  ): Promise<MemorySetResourceDto[]> {
    const first = firstOf(sets);

    if (!first) {
      return [];
    }

    const lines = await this.layoutsOf(first.teamId);

    return sets.map((each) => viewOf(each, teamKey, lines));
  }
}

const viewOf = (
  set: MemorySet,
  teamKey: string,
  lines: readonly LineLayout[],
): MemorySetResourceDto => ({
  id: set.id.value,
  version: set.version,
  address: set.place.addressIn(teamKey),
  teamId: set.teamId.value,
  line: set.place.line,
  station: set.place.station,
  source: set.source && {
    repository: set.source.repository.value,
    path: set.source.path,
  },
  files: Object.fromEntries(
    set.memories.map((each) => [each.name.value, each.file.content]),
  ),
  writable: set.writable,
  warnings: warningsOf(set.place, set.source, set.writable, lines),
});
