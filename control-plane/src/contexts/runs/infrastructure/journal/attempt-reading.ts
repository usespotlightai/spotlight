import type { AttemptReading } from '@runs/domain/value-objects/run-usage.vo';
import type { JournalBuilder } from '@runs/infrastructure/journal/journal-builder';

export const readingOf = (
  journal: JournalBuilder,
  handedOver: boolean,
): AttemptReading => ({
  handedOver,
  ms: journal.ms(),
  steps: journal
    .steps()
    .map((step) => ({ status: step.status, change: step.change })),
  spent: journal.spent(),
  spentBySession: journal.spentBySession(),
  tokens: journal.tokens(),
  metered: journal.metered(),
  calls: journal.calls(),
  usageUnreadable: journal.usageUnreadable(),
  contextOverflowed: journal.contextOverflowed(),
});
