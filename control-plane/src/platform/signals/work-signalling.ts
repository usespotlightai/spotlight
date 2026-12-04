import { Inject, Injectable } from '@nestjs/common';
import { WorkSignalMappers } from '@platform/signals/work-signal-mappers';
import {
  LOGGER,
  type LoggerPort,
} from '@shared-kernel/application/ports/logger.port';
import {
  WORK_SIGNALS,
  type WorkSignalsPort,
} from '@shared-kernel/application/ports/work-signals.port';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';

@Injectable()
export class WorkSignalling {
  constructor(
    private readonly mappers: WorkSignalMappers,
    @Inject(WORK_SIGNALS) private readonly signals: WorkSignalsPort,
    @Inject(LOGGER) private readonly logger: LoggerPort,
  ) {}

  committed(events: readonly DomainEvent[]): void {
    const topics = this.mappers.of(events, (name, error) =>
      this.logger.error({ err: error, signal: name }, 'Signalling work'),
    );

    if (topics.length > 0) {
      this.signals.signal(topics);
    }
  }
}
