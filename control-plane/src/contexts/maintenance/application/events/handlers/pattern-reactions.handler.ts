import type { FixChecksPort } from '@maintenance/application/ports/fix-checks.port';
import type { LinesPort } from '@maintenance/application/ports/lines.port';
import type { PatternNoticesPort } from '@maintenance/application/ports/pattern-notices.port';
import type { RoutesPort } from '@maintenance/application/ports/routes.port';
import type { WorkPort } from '@maintenance/application/ports/work.port';
import type { OutsideChanges } from '@maintenance/application/services/outside-changes.service';
import type {
  PatternFiling,
  RefusalsAt,
} from '@maintenance/application/services/pattern-filing.service';
import { SEARCH_CLAIM_MS } from '@maintenance/domain/aggregates/pattern.aggregate';
import type { PatternChangeWorse } from '@maintenance/domain/events/pattern-change-worse.event';
import type { PatternFixJudged } from '@maintenance/domain/events/pattern-fix-judged.event';
import type { PatternFixReverted } from '@maintenance/domain/events/pattern-fix-reverted.event';
import type { PatternReopened } from '@maintenance/domain/events/pattern-reopened.event';
import type { PatternRevertOver } from '@maintenance/domain/events/pattern-revert-over.event';
import type { PatternSearchEnded } from '@maintenance/domain/events/pattern-search-ended.event';
import type { PatternSearchedAgain } from '@maintenance/domain/events/pattern-searched-again.event';
import type { PatternSettled } from '@maintenance/domain/events/pattern-settled.event';
import type { PatternSlotFreed } from '@maintenance/domain/events/pattern-slot-freed.event';
import type { PatternSurfaced } from '@maintenance/domain/events/pattern-surfaced.event';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import {
  conclusionOf,
  FIX_PROOF_CHECK,
  fixProofReport,
} from '@maintenance/domain/services/fix-proof';
import { searchesLeftAt } from '@maintenance/domain/services/pattern-links';
import { LeftAtStopError } from '@shared-kernel/application/errors/left-at-stop.error';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

const reopenedNoteOf = (event: PatternReopened): string =>
  event.source === 'corrections'
    ? `The agents were corrected for this again after the fix: ${event.summary}. The pattern is open again in Insights.`
    : `The runs after the fix still show this: ${event.summary}. The pattern is open again in Insights.`;

const UNPERMITTED: ReadonlySet<number> = new Set([403, 404]);

// GitHub refuses a check run with 403 or 404 when the App lacks Checks: read and write. A rate limit's 403 is retryable, so it is not one.
const unpermitted = (error: unknown): boolean =>
  error instanceof UpstreamError &&
  !error.retryable &&
  error.status !== null &&
  UNPERMITTED.has(error.status);

export class PatternReactions {
  constructor(
    private readonly notices: PatternNoticesPort,
    private readonly filing: PatternFiling,
    private readonly work: WorkPort,
    private readonly lines: LinesPort,
    private readonly checks: FixChecksPort,
    private readonly patterns: PatternRepository,
    private readonly routes: RoutesPort,
    private readonly outside: OutsideChanges,
    private readonly logger: LoggerPort,
  ) {}

  // The pattern may have settled before its notice was made, its settling then finding no notice: the pattern is read again, as it is now.
  async onSurfaced(event: PatternSurfaced): Promise<void> {
    await this.notices.surfaced({
      patternId: event.patternId,
      workspaceId: event.workspaceId,
      teamId: event.teamId,
      summary: event.summary,
      evidence: event.evidence,
      toTeam: event.toTeam,
      at: event.at,
    });

    const pattern = await this.patterns.find(event.patternId);

    if (pattern?.keepsNoticeOpen) {
      return;
    }

    const dismissedAt = pattern?.dismissal?.at ?? null;

    await this.notices.settled(
      event.patternId,
      event.teamId,
      dismissedAt !== null && dismissedAt.getTime() > event.at.getTime()
        ? dismissedAt
        : event.at,
    );
  }

  // A pattern that surfaced may go into a free slot, and a freed slot may take a waiting pattern.
  async onSlotsMayFill(
    event: PatternSurfaced | PatternSlotFreed,
    stopping?: AbortSignal,
  ): Promise<void> {
    await this.filled(this.filing.fillSlots(event.lineId, stopping), stopping);
  }

  // A line switched to filing or searching by itself, or given more slots or a higher limit, fills them now rather than on the next sweep. An outside change first has the searches it may have made needless wait on its runs, before the line's refusals are asked again (R11-P2-82).
  // A failure to read them leaves them to the hourly sweep, and still fills the line.
  async onLineChanged(lineId: LineId, stopping?: AbortSignal): Promise<void> {
    try {
      await this.outside.lineChanged(lineId, stopping);
    } catch (error) {
      this.logger.warn(
        { err: error, lineId: lineId.value },
        'Not following the outside changes of a line; Spotlight tries again at its next sweep',
      );
    }

    await this.filled(this.filing.lineChanged(lineId, stopping), stopping);
  }

  // A replay let go of a station's replay set, so the station may now take a search it refused while the set was in use.
  async onReplayLetGoOfSet(
    lineId: LineId,
    stationId: StationId,
    stopping?: AbortSignal,
  ): Promise<void> {
    await this.filled(
      this.filing.stationReleased(lineId, stationId, stopping),
      stopping,
    );
  }

  // What a station's refusal was decided on changed: a search or its config pull request settled, a calibration was read, its replay set grew or shrank, or a month was committed or freed.
  async onSearchTermsChanged(
    at: RefusalsAt,
    stopping?: AbortSignal,
  ): Promise<void> {
    await this.filled(this.filing.refusalsAskedAgain(at, stopping), stopping);
  }

  // Filling slots may ask for many searches in a row, so it ends early at a stop. The event is then delivered again once the claim of the ask that was cut off lapsed: until then that pattern holds its slot, and a filling would find nothing to do.
  private async filled(
    filling: Promise<void>,
    stopping: AbortSignal | undefined,
  ): Promise<void> {
    try {
      await filling;
    } catch (error) {
      if (!stopping?.aborted) {
        throw error;
      }

      this.logger.warn(
        { err: error },
        'Filling slots failed before Spotlight stopped; the event is delivered again',
      );
    }

    if (stopping?.aborted) {
      throw new LeftAtStopError(SEARCH_CLAIM_MS);
    }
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

  async onSearchedAgain(event: PatternSearchedAgain): Promise<void> {
    const line = await this.lines.line(event.lineId);
    const station = line?.stations.find((each) =>
      each.id.equals(event.stationId),
    );

    await this.notices.searchedAgain({
      patternId: event.patternId,
      workspaceId: event.workspaceId,
      teamId: event.teamId,
      stationName: station?.name ?? null,
      why: event.why,
      endedAt: event.endedAt,
      at: event.at,
    });
  }

  // A pattern no longer waits for the search at the station: the search stops once no pattern of the workspace waits for it, linked ones that went to it included.
  async onSearchLeft(event: PatternSearchEnded): Promise<void> {
    const patterns = await this.patterns.ofWorkspace(event.workspaceId);

    await this.routes.withdraw({
      workspaceId: event.workspaceId,
      stationId: event.stationId,
      patternIds: searchesLeftAt(patterns, event.stationId),
    });
  }

  // The task may have landed a fix again before its notice was made, as in onSurfaced.
  async onFixReverted(event: PatternFixReverted): Promise<void> {
    await this.notices.fixReverted({
      patternId: event.patternId,
      workspaceId: event.workspaceId,
      teamId: event.teamId,
      revertedBy: event.revertedBy,
      reason: event.reason,
      at: event.at,
    });

    const pattern = await this.patterns.find(event.patternId);

    if (pattern?.isPastRevertAt(event.at)) {
      await this.notices.revertPassed(event.patternId, event.teamId, event.at);
    }
  }

  onRevertOver(event: PatternRevertOver): Promise<void> {
    return this.notices.revertPassed(
      event.patternId,
      event.teamId,
      event.revertedAt,
    );
  }

  onChangeWorse(event: PatternChangeWorse): Promise<void> {
    return this.notices.revertSuggested({
      patternId: event.patternId,
      workspaceId: event.workspaceId,
      teamId: event.teamId,
      pullRequest: event.pullRequest,
      before: event.before,
      after: event.after,
      counts: event.counts,
      afterDays: event.afterDays,
      sinceTake: event.sinceTake,
    });
  }

  // A worse change of Spotlight's is undone first by a revert pull request, which needs no search: a search of the worse config is sized on its runs (R11-P3-45).
  async revertWorseChange(event: PatternChangeWorse): Promise<void> {
    const outcome = await this.routes.revert({
      workspaceId: event.workspaceId,
      pullRequest: event.pullRequest,
    });

    if (outcome.outcome === 'refused') {
      this.logger.info(
        {
          patternId: event.patternId.value,
          pullRequest: event.pullRequest.value,
          reason: outcome.reason,
        },
        'Spotlight proposed no revert of the worse change',
      );
    }
  }

  onSettled(event: PatternSettled): Promise<void> {
    return this.notices.settled(event.patternId, event.teamId, event.at);
  }

  async onReopened(event: PatternReopened): Promise<void> {
    if (event.fixedIn) {
      await this.work.note(event.fixedIn, reopenedNoteOf(event));
    }
  }

  // A new verdict on the head of a maintenance fix: GitHub shows it as a check on the head, where people merge.
  async onFixJudged(event: PatternFixJudged): Promise<void> {
    const report = fixProofReport(event.proof, event.head);

    try {
      await this.checks.publish(event.workspaceId, event.pullRequest, {
        name: FIX_PROOF_CHECK,
        head: event.head,
        conclusion: conclusionOf(event.proof.kind),
        title: report.title,
        summary: report.summary,
      });
    } catch (error) {
      // Any other failure reaches the delivery, which tries again: the saved verdict raises no new event for this head.
      if (!unpermitted(error)) {
        throw error;
      }

      this.logger.warn(
        { err: error, pullRequest: event.pullRequest, head: event.head },
        'Spotlight could not post its check of a maintenance fix on GitHub: the App needs the repository permission Checks: read and write',
      );
    }
  }

  // The task notes a verdict that changed, so that a person and the reviewing station read it before the merge.
  async onFixVerdictChanged(event: PatternFixJudged): Promise<void> {
    const report = fixProofReport(event.proof, event.head);

    if (event.before !== event.proof.kind) {
      await this.work.note(
        event.fixedIn,
        `Does this fix remove the pattern’s cause? ${report.title} (${event.pullRequest}).\n\n${report.summary}`,
      );
    }
  }
}
