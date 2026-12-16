import type { AssistPurpose } from '@assist/domain/value-objects/assist-purpose.vo';
import type { AssistSessionId } from '@assist/domain/value-objects/assist-session-id.vo';
import type { AssistSessionKey } from '@assist/domain/value-objects/assist-session-key.vo';
import type { SessionRunsOn } from '@assist/domain/value-objects/session-runs-on';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

/** A session was ordered; assist queues its run in reaction, with the briefing and files it carries. */
export class AssistSessionOrdered implements DomainEvent {
  readonly kind = 'assist.session-ordered';

  constructor(
    readonly sessionId: AssistSessionId,
    readonly workspaceId: WorkspaceId,
    readonly purpose: AssistPurpose,
    readonly key: AssistSessionKey,
    readonly basedOn: RunId,
    readonly run: RunId,
    readonly briefing: string,
    readonly files: Readonly<Record<string, string>>,
    // The harness, profile, model and effort to run on in place of the base run's; null takes the base run's.
    readonly runsOn: SessionRunsOn | null = null,
  ) {}

  // Only on an event stored before sessions named what they run on, when a session pinned its model alone, as judges did.
  declare readonly models?: unknown;
}

/** Whether the session pinned only its model, which nothing runs on now that no model is a default: it cannot run. */
export const pinsModelsOnly = (event: AssistSessionOrdered): boolean =>
  !event.runsOn && event.models !== undefined;
