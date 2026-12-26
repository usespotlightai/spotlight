import type { MemoryReactions } from '@memory/application/events/handlers/memory-reactions.handler';
import type { DeleteMemoryProposalSet } from '@memory/application/services/delete-memory-proposal-set.service';
import type { DeleteTeamMemories } from '@memory/application/services/delete-team-memories.service';
import type { RecordRunMemoryUses } from '@memory/application/services/record-run-memory-uses.service';
import { MemorySetDeleted } from '@memory/domain/events/memory-set-deleted.event';
import { MemorySetId } from '@memory/domain/value-objects/memory-set-id.vo';
import { memorySubscribers } from '@memory/presentation/events/memory.subscribers';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import type { ConfigurationChange } from '@shared-kernel/domain/value-objects/configuration-change.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { describe, expect, it } from 'vitest';

describe('memorySubscribers', () => {
  it('settles what a deleted memory set took with it, and drafts again what waited to learn that', async () => {
    const told: unknown[] = [];
    const event = new MemorySetDeleted(
      MemorySetId.of('set_1'),
      TeamId.of('team_1'),
      ['queues'],
      partial<ConfigurationChange>({}),
    );
    const subscribers = memorySubscribers(
      partial<DeleteMemoryProposalSet>({}),
      partial<DeleteTeamMemories>({}),
      partial<MemoryReactions>({
        onApplied: async ({ id, stood, gone }) => {
          told.push(['applied', id.value, stood, gone]);
        },
        onFoldersChanged: async (teamId) => {
          told.push(['folders changed', teamId.value]);
        },
      }),
      partial<RecordRunMemoryUses>({}),
    );

    for (const each of subscribers) {
      if (each.kinds.includes(event.kind)) {
        await each.handle(event, {
          id: 'record_1',
          recordedAt: new Date('2026-12-10T09:00:00Z'),
        });
      }
    }

    expect(told).toEqual([
      ['folders changed', 'team_1'],
      ['applied', 'set_1', [], ['queues']],
    ]);
  });
});
