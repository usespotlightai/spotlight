import type { LinesPort } from '@maintenance/application/ports/lines.port';
import type { PatternNoticesPort } from '@maintenance/application/ports/pattern-notices.port';
import type { WorkPort } from '@maintenance/application/ports/work.port';
import type { PatternFiling } from '@maintenance/application/services/pattern-filing.service';
import type { PatternFixReverted } from '@maintenance/domain/events/pattern-fix-reverted.event';
import type { PatternReopened } from '@maintenance/domain/events/pattern-reopened.event';
import type { PatternSearchEnded } from '@maintenance/domain/events/pattern-search-ended.event';
import type { PatternSettled } from '@maintenance/domain/events/pattern-settled.event';
import type { PatternSurfaced } from '@maintenance/domain/events/pattern-surfaced.event';

const reopenedNoteOf = (event: PatternReopened): string =>
  event.source === 'corrections'
    ? `People corrected the agents for this again after the fix: ${event.summary}. The pattern is open again in Insights.`
    : `The runs after the fix still show this: ${event.summary}. The pattern is open again in Insights.`;

export class PatternReactions {
  constructor(
    private readonly notices: PatternNoticesPort,
    private readonly filing: PatternFiling,
    private readonly work: WorkPort,
    private readonly lines: LinesPort,
  ) {}

  async onSurfaced(event: PatternSurfaced): Promise<void> {
    await this.notices.surfaced({
      patternId: event.patternId,
      workspaceId: event.workspaceId,
      teamId: event.teamId,
      summary: event.summary,
      evidence: event.evidence,
    });
    await this.filing.fileAutomatically(event.patternId);
  }

  async onSearchEnded(event: PatternSearchEnded): Promise<void> {
    const line = await this.lines.line(event.lineId);
    const station = line?.stations.find((each) =>
      each.id.equals(event.stationId),
    );

    await this.notices.searchEnded({
      patternId: event.patternId,
      workspaceId: event.workspaceId,
      teamId: event.teamId,
      stationName: station?.name ?? null,
      reason: event.reason,
      at: event.at,
    });
  }

  onFixReverted(event: PatternFixReverted): Promise<void> {
    return this.notices.fixReverted({
      patternId: event.patternId,
      workspaceId: event.workspaceId,
      teamId: event.teamId,
      revertedBy: event.revertedBy,
      reason: event.reason,
      at: event.at,
    });
  }

  onSettled(event: PatternSettled): Promise<void> {
    return this.notices.settled(event.patternId, event.teamId);
  }

  async onReopened(event: PatternReopened): Promise<void> {
    if (event.fixedIn) {
      await this.work.note(event.fixedIn, reopenedNoteOf(event));
    }
  }
}
