import type {
  ControlPlaneEntry,
  RunJournalPort,
} from '@runs/application/ports/run-journal.port';
import type { RunStreamPort } from '@runs/application/ports/run-stream.port';
import { controlPlaneEntryText } from '@runs/application/rendering/journal-entry.text';
import type { RunBriefed } from '@runs/domain/events/run-briefed.event';
import {
  HOOK_BRIEFED,
  HOOK_UNBRIEFED,
} from '@runs/domain/value-objects/journal-entry-type';
import type { OutboxRecord } from '@shared-kernel/application/ports/domain-event-subscriber.port';

interface BriefingMark {
  readonly hook: string;
  readonly entry: ControlPlaneEntry;
}

export class BriefingMarks {
  constructor(
    private readonly journal: RunJournalPort,
    private readonly stream: RunStreamPort,
  ) {}

  async onRunBriefed(event: RunBriefed, record: OutboxRecord): Promise<void> {
    const entries: readonly BriefingMark[] = [
      ...event.removed.map((hook): BriefingMark => ({
        hook,
        entry: { type: HOOK_UNBRIEFED, hook, at: event.at },
      })),
      ...event.added.map(({ hook, text }): BriefingMark => ({
        hook,
        entry: { type: HOOK_BRIEFED, hook, text, at: event.at },
      })),
    ];

    for (const { hook, entry } of entries) {
      const written = await this.journal.appendControlPlaneEntry(
        event.attempt,
        entry,
        `${record.id}/${entry.type}/${hook}`,
      );

      if (!written.inserted) {
        continue;
      }

      this.stream.publish(event.runId.value, [
        {
          type: written.type,
          data: written.data,
          message: controlPlaneEntryText(entry),
          seq: written.seq,
          attempt: event.attempt.number,
          at: event.at.toISOString(),
        },
      ]);
    }
  }
}
