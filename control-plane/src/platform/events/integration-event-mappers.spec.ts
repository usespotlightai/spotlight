import { IntegrationEventMappers } from '@platform/events/integration-event-mappers';
import {
  mapping,
  publishingWhere,
} from '@shared-kernel/application/ports/integration-event-mapper.port';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { describe, expect, it } from 'vitest';

const AT = new Date('2026-12-06T10:00:00.000Z');

const tagged = (event: DomainEvent): event is DomainEvent & { tag: string } =>
  'tag' in event;

const mappers = () => {
  const registry = new IntegrationEventMappers();
  registry.register([
    mapping('task.opened', () => ({ kind: 'work.task-opened.v1' })),
  ]);
  registry.registerMatching([
    publishingWhere('identity.tagged', tagged, () => ({
      kind: 'identity.tagged.v1',
    })),
  ]);

  return registry;
};

describe('IntegrationEventMappers', () => {
  it('publishes from the mappers of the event’s kind and from every matcher that matches it', () => {
    const opened = { kind: 'task.opened', tag: 'x' };

    expect(mappers().of(opened, AT)).toEqual([
      { kind: 'work.task-opened.v1' },
      { kind: 'identity.tagged.v1' },
    ]);
  });

  it('publishes nothing for an event no mapper or matcher takes', () => {
    expect(mappers().of({ kind: 'task.moved' }, AT)).toEqual([]);
  });
});
