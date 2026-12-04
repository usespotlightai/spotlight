import { Injectable } from '@nestjs/common';
import type { WorkTopic } from '@shared-kernel/application/ports/work-signals.port';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';

export interface WorkSignalMapper {
  readonly name: string;
  readonly kinds: readonly string[];

  topics(event: DomainEvent): readonly WorkTopic[];
}

export const signalling = <E extends DomainEvent>(
  name: string,
  kinds: readonly string[],
  topics: (event: E) => WorkTopic | readonly WorkTopic[],
): WorkSignalMapper => ({
  name,
  kinds,
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  topics: (event) => [topics(event as E)].flat(),
});

@Injectable()
export class WorkSignalMappers {
  readonly #named = new Set<string>();
  readonly #of = new Map<string, WorkSignalMapper[]>();

  register(mappers: readonly WorkSignalMapper[]): void {
    for (const mapper of mappers) {
      if (this.#named.has(mapper.name)) {
        throw new Error(`Two work signals are both called ${mapper.name}`);
      }

      this.#named.add(mapper.name);

      for (const kind of mapper.kinds) {
        this.#of.set(kind, [...(this.#of.get(kind) ?? []), mapper]);
      }
    }
  }

  of(
    events: readonly DomainEvent[],
    failed: (name: string, error: unknown) => void,
  ): readonly WorkTopic[] {
    const topics = new Set<WorkTopic>();

    for (const event of events) {
      for (const mapper of this.#of.get(event.kind) ?? []) {
        try {
          for (const topic of mapper.topics(event)) {
            topics.add(topic);
          }
        } catch (error) {
          failed(mapper.name, error);
        }
      }
    }

    return [...topics];
  }
}
