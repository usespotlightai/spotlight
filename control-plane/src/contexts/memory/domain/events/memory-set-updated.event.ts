import type { MemorySetId } from '@memory/domain/value-objects/memory-set-id.vo';
import type { ConfigurationChanged } from '@shared-kernel/domain/events/configuration-changed';
import type { ConfigurationChange } from '@shared-kernel/domain/value-objects/configuration-change.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

export class MemorySetUpdated implements ConfigurationChanged {
  readonly kind = 'memory-set.updated';

  constructor(
    readonly id: MemorySetId,
    readonly teamId: TeamId,
    readonly stood: readonly string[],
    readonly gone: readonly string[],
    readonly change: ConfigurationChange,
  ) {}
}
