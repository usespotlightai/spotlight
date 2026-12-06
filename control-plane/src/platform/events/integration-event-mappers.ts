import { Injectable } from '@nestjs/common';
import type { IntegrationEvent } from '@shared-kernel/application/integration-events/integration-event';
import type {
  IntegrationEventMapper,
  IntegrationEventMatcher,
} from '@shared-kernel/application/ports/integration-event-mapper.port';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';

@Injectable()
export class IntegrationEventMappers {
  readonly #from = new Map<string, IntegrationEventMapper[]>();

  readonly #matchers: IntegrationEventMatcher[] = [];

  register(mappers: readonly IntegrationEventMapper[]): void {
    for (const mapper of mappers) {
      this.#from.set(mapper.from, [
        ...(this.#from.get(mapper.from) ?? []),
        mapper,
      ]);
    }
  }

  registerMatching(matchers: readonly IntegrationEventMatcher[]): void {
    this.#matchers.push(...matchers);
  }

  of(event: DomainEvent, at: Date): readonly IntegrationEvent[] {
    return [...(this.#from.get(event.kind) ?? []), ...this.#matchers].flatMap(
      (each) => {
        const mapped = each.map(event, at);

        return mapped ? [mapped] : [];
      },
    );
  }
}
