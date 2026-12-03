import type { RunJournalReadingsPort } from '@runs/application/ports/run-journal-readings.port';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { RunJournalReaderPort } from '@work/application/ports/run-journal-reader.port';
import {
  claimedChecksIn,
  type UnbackedClaim,
  unbackedClaims,
} from '@work/domain/services/claimed-checks';
import type { Handover } from '@work/domain/value-objects/handover.vo';

/** Holds what a hand-over note claims passes against the commands its run journalled. */
export class ClaimEvidence {
  constructor(
    private readonly journals: RunJournalReaderPort,
    private readonly readings: RunJournalReadingsPort,
  ) {}

  async unbackedIn(
    runId: RunId,
    handover: Handover | null,
  ): Promise<readonly UnbackedClaim[]> {
    if (!handover || claimedChecksIn(handover.note).length === 0) {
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
