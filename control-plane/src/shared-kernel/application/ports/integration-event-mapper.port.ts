import type { IntegrationEvent } from '@shared-kernel/application/integration-events/integration-event';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';

export interface IntegrationEventMapper {
  readonly from: string;

  map(event: DomainEvent, at: Date): IntegrationEvent | null;
}

export const mapping = <E extends DomainEvent>(
  from: string,
  publish: (event: E, at: Date) => IntegrationEvent | null,
): IntegrationEventMapper => ({
  from,
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  map: (event, at) => publish(event as E, at),
});

export interface IntegrationEventMatcher {
  readonly name: string;

  map(event: DomainEvent, at: Date): IntegrationEvent | null;
}

export const publishingWhere = <E extends DomainEvent>(
  name: string,
  matches: (event: DomainEvent) => event is E,
  publish: (event: E, at: Date) => IntegrationEvent | null,
): IntegrationEventMatcher => ({
  name,
  map: (event, at) => (matches(event) ? publish(event, at) : null),
});
