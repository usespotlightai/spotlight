import { randomUUID } from 'node:crypto';

import type { OnApplicationShutdown } from '@nestjs/common';
import { InMemoryWorkSignals } from '@platform/signals/in-memory-work-signals';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TelemetryPort } from '@shared-kernel/application/ports/telemetry.port';
import {
  isWorkTopic,
  type WorkSignalsPort,
  type WorkTopic,
} from '@shared-kernel/application/ports/work-signals.port';

const PREFIX = 'spotlight-wake:';
const RETRY_MS = 1_000;
const PUBLISH_FAILURES_METRIC = 'spotlight.work_signals.publish_failures';

export interface WorkSignalPublisher {
  publish(channel: string, message: string): Promise<unknown>;
}

export interface WorkSignalSubscriber {
  psubscribe(pattern: string): Promise<unknown>;
  on(
    event: 'pmessage',
    listener: (pattern: string, channel: string, message: string) => void,
  ): unknown;
  on(event: 'ready', listener: () => void): unknown;
}

export class RedisWorkSignals
  implements WorkSignalsPort, OnApplicationShutdown
{
  readonly #local = new InMemoryWorkSignals();
  readonly #sender = randomUUID();
  #connected = false;
  #closed = false;
  #retry: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly publisher: WorkSignalPublisher,
    private readonly subscriber: WorkSignalSubscriber,
    private readonly logger: LoggerPort,
    private readonly telemetry: TelemetryPort,
    private readonly retryMs = RETRY_MS,
  ) {
    subscriber.on('pmessage', (_pattern, channel, sender) =>
      this.heard(channel, sender),
    );
    subscriber.on('ready', () => {
      if (this.#connected) {
        this.#local.signalEveryone();
      }

      this.#connected = true;
    });
    this.subscribed();
  }

  onApplicationShutdown(): void {
    this.#closed = true;

    if (this.#retry) {
      clearTimeout(this.#retry);
      this.#retry = null;
    }
  }

  signal(topics: readonly WorkTopic[]): void {
    this.#local.signal(topics);

    for (const topic of topics) {
      this.publisher
        .publish(PREFIX + topic, this.#sender)
        .catch((error: unknown) => {
          this.logger.warn({ err: error, topic }, 'Publishing a work signal');
          this.telemetry.count(PUBLISH_FAILURES_METRIC, {
            'spotlight.work_signal.kind': topic.slice(0, topic.indexOf(':')),
          });
        });
    }
  }

  watch(topics: readonly WorkTopic[], signalled: () => void): () => void {
    return this.#local.watch(topics, signalled);
  }

  private heard(channel: string, sender: string): void {
    const topic = channel.slice(PREFIX.length);

    if (
      sender === this.#sender ||
      !channel.startsWith(PREFIX) ||
      !isWorkTopic(topic)
    ) {
      return;
    }

    this.#local.signal([topic]);
  }

  private subscribed(): void {
    this.subscriber.psubscribe(`${PREFIX}*`).then(
      () => {
        if (this.#retry !== null) {
          this.#local.signalEveryone();
        }

        this.#retry = null;
      },
      (error: unknown) => {
        this.logger.warn({ err: error }, 'Watching work signals');

        if (this.#closed) {
          return;
        }

        this.#retry = setTimeout(() => this.subscribed(), this.retryMs);
        this.#retry.unref();
      },
    );
  }
}
