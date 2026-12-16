import type {
  ControlPlaneFacts,
  UnreadableFacts,
} from '@runs/application/ports/run-journal.port';
import {
  HOOK_BRIEFED,
  HOOK_CALLED,
  HOOK_UNBRIEFED,
  PROVISION_FAILED,
  RUN_PAUSED,
  RUNNER_UPDATED,
  TOOL_METERED,
} from '@runs/domain/value-objects/journal-entry-type';

export const controlPlaneEntryText = (
  facts: ControlPlaneFacts | UnreadableFacts,
): string => {
  switch (facts.type) {
    case HOOK_CALLED:
      return `Hook ${facts.call.hook} · ${facts.call.step} → ${facts.call.target}`;
    case PROVISION_FAILED:
      return `Provisioning failed · ${facts.failure}`;
    case RUN_PAUSED:
      return facts.resumesAtOnce
        ? 'Messages came in during the turn. The run starts again to read them.'
        : 'Waiting for a person';
    case TOOL_METERED:
      return `${facts.call.tool} used ${facts.call.model ?? 'a model'}`;
    case HOOK_BRIEFED:
      return `Hook ${facts.hook} added to the briefing`;
    case HOOK_UNBRIEFED:
      return `Hook ${facts.hook} no longer adds to the briefing`;
    case RUNNER_UPDATED:
      return 'Moved to the updated runner.';
    case 'unreadable':
      return `Unreadable journal entry · ${facts.entryType}`;
  }
};
