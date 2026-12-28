import type { CheckoutDiff } from '@runs/application/contracts/run-journal.contract';
import type { AttemptReading } from '@runs/domain/value-objects/run-usage.vo';
import type { JournalBuilder } from '@runs/infrastructure/journal/journal-builder';

const changedLinesIn = (diffs: readonly CheckoutDiff[] | null): number | null =>
  diffs === null
    ? null
    : diffs.reduce((sum, each) => sum + each.changedLines, 0);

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
  sessionTotals: journal.sessionTotals(),
  tokens: journal.tokens(),
  metered: journal.metered(),
  calls: journal.calls(),
  usageUnreadable: journal.usageUnreadable(),
  contextOverflowed: journal.contextOverflowed(),
  workingCopyChangedLines: changedLinesIn(journal.workingCopyDiff()),
});
