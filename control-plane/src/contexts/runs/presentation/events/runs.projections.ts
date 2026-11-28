import type { RunUsageWriterPort } from '@runs/application/ports/run-usage-writer.port';
import type { RunCancelled } from '@runs/domain/events/run-cancelled.event';
import type { RunEnded } from '@runs/domain/events/run-ended.event';
import type { RunExhausted } from '@runs/domain/events/run-exhausted.event';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import {
  type EventProjection,
  projecting,
} from '@shared-kernel/application/ports/event-projection.port';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';

const ENDINGS: ReadonlySet<string> = new Set([
  'run.ended',
  'run.exhausted',
  'run.cancelled',
]);

const endedARun = (
  event: DomainEvent,
): event is RunEnded | RunExhausted | RunCancelled => ENDINGS.has(event.kind);

export const runsProjections = (
  usages: RunUsageWriterPort,
  clock: ClockPort,
): readonly EventProjection[] => [
  projecting('runs.note-usage-due', endedARun, (event) =>
    usages.noteDue(event.runId, clock.now()),
  ),
];
