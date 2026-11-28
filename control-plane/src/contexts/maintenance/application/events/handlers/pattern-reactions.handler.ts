import type { PatternNoticesPort } from '@maintenance/application/ports/pattern-notices.port';
import type { WorkPort } from '@maintenance/application/ports/work.port';
import type { PatternFiling } from '@maintenance/application/services/pattern-filing.service';
import type { PatternReopened } from '@maintenance/domain/events/pattern-reopened.event';
import type { PatternSettled } from '@maintenance/domain/events/pattern-settled.event';
import type { PatternSurfaced } from '@maintenance/domain/events/pattern-surfaced.event';

export class PatternReactions {
  constructor(
    private readonly notices: PatternNoticesPort,
    private readonly filing: PatternFiling,
    private readonly work: WorkPort,
  ) {}

  async onSurfaced(event: PatternSurfaced): Promise<void> {
    await this.notices.surfaced({
      patternId: event.patternId,
      workspaceId: event.workspaceId,
      teamId: event.teamId,
      lineId: event.lineId,
      summary: event.summary,
      corrections: event.corrections,
      tasks: event.tasks,
      reopened: false,
    });
    await this.filing.fileAutomatically(event.patternId);
  }

  onSettled(event: PatternSettled): Promise<void> {
    return this.notices.settled(event.patternId, event.teamId);
  }

  async onReopened(event: PatternReopened): Promise<void> {
    if (event.fixedIn) {
      await this.work.note(
        event.fixedIn,
        `People corrected the agents for this again after the fix: ${event.summary}. The pattern is open again in Insights.`,
      );
    }
  }
}
