import type {
  ExportableMemorySet,
  ExportableMemorySetsPort,
} from '@configuration/application/ports/exportable-memory-sets.port';
import type { MemorySet } from '@memory/domain/aggregates/memory-set.aggregate';
import type { MemorySetRepository } from '@memory/domain/repositories/memory-set.repository';
import { MemorySetId } from '@memory/domain/value-objects/memory-set-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

const exportable = (set: MemorySet): ExportableMemorySet => ({
  id: set.id.value,
  teamId: set.teamId,
  line: set.place.line,
  station: set.place.station,
  source: set.source && {
    repository: set.source.repository.value,
    path: set.source.path,
  },
  files: Object.fromEntries(
    set.memories.map((each) => [each.name.value, each.file.content]),
  ),
});

export class ExportableMemorySets implements ExportableMemorySetsPort {
  constructor(private readonly sets: MemorySetRepository) {}

  async withId(id: string): Promise<ExportableMemorySet | null> {
    const set = await this.sets.withId(MemorySetId.of(id));

    return set ? exportable(set) : null;
  }

  async ofTeam(teamId: TeamId): Promise<readonly ExportableMemorySet[]> {
    return (await this.sets.ofTeam(teamId)).map(exportable);
  }
}
