import type { RunJournalReadingsPort } from '@runs/application/ports/run-journal-readings.port';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { RunJournalReaderPort } from '@work/application/ports/run-journal-reader.port';
import type { Task } from '@work/domain/aggregates/task.aggregate';
import {
  claimedChecksIn,
  type KnownPullRequest,
  misstatedPullRequests,
  unopenedClaim,
  type UnbackedClaim,
  unbackedClaims,
} from '@work/domain/services/claimed-checks';
import type { Handover } from '@work/domain/value-objects/handover.vo';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';

/** Holds what a hand-over note claims against the commands its run journalled and the task's pull requests. */
export class ClaimEvidence {
  constructor(
    private readonly journals: RunJournalReaderPort,
    private readonly readings: RunJournalReadingsPort,
  ) {}

  async unbackedIn(
    runId: RunId,
    handover: Handover | null,
    task: Task,
    line: LineMap | null,
    lastWords: string | null = null,
  ): Promise<readonly UnbackedClaim[]> {
    const known = task.ownedPullRequests.map(
      ({ url, lastClose }): KnownPullRequest => ({
        url,
        open: lastClose === null,
        merged: lastClose?.merged ?? false,
      }),
    );
    const unopened = unopenedClaim({
      suggestsClosing: handover?.suggestsClosing() ?? false,
      lastWords: handover ? null : lastWords,
      opensPullRequests:
        line?.stationAt(task.stationId)?.opensPullRequests ?? false,
      known,
    });

    if (!handover) {
      return unopened;
    }

    return [
      ...unopened,
      ...misstatedPullRequests(handover.note, known),
      ...(await this.checksIn(runId, handover)),
    ];
  }

  private async checksIn(
    runId: RunId,
    handover: Handover,
  ): Promise<readonly UnbackedClaim[]> {
    if (claimedChecksIn(handover.note).length === 0) {
      return [];
    }

    const steps = this.readings.stepsThrough(
      await this.journals.attemptsOfRun(runId),
      null,
    );

    return steps === null
      ? []
      : unbackedClaims(
          handover.note,
          steps.map(({ index, step }) => ({
            index,
            kind: step.kind,
            tool: step.tool,
            status: step.status,
            text: step.text,
            input: step.input,
            // What a command printed arrives as the tool step's detail, not its output.
            output: step.output ?? (step.kind === 'tool' ? step.detail : null),
            changed: step.change !== null,
          })),
        );
  }
}
