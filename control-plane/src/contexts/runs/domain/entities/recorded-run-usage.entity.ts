import { RunUsageRecorded } from '@runs/domain/events/run-usage-recorded.event';
import type { Money } from '@runs/domain/value-objects/money.vo';
import type { RunAttempt } from '@runs/domain/value-objects/run-attempt.vo';
import type { RunRequester } from '@runs/domain/value-objects/run-requester.vo';
import {
  type AttemptReading,
  RunUsage,
  sessionTotalsAcross,
  type UnknownUsageReason,
  UnknownRunUsage,
} from '@runs/domain/value-objects/run-usage.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export interface UsingRun {
  readonly id: RunId;
  readonly workspaceId: WorkspaceId;
  readonly requester: RunRequester;
  readonly listed: boolean;
  readonly attempt: RunAttempt;
}

const NO_TOTALS: ReadonlyMap<string, Money> = new Map();

export class RecordedRunUsage {
  private constructor(
    readonly run: UsingRun,
    readonly usage: RunUsage,
    // To keep as the usage is first recorded. Empty where the usage is unknown, so the next run of these sessions counts what this one cost.
    readonly sessionTotals: ReadonlyMap<string, Money>,
  ) {}

  static of(input: {
    run: UsingRun;
    readings: () => readonly AttemptReading[];
    skillHomes: readonly string[];
  }): RecordedRunUsage {
    let totals = NO_TOTALS;
    const usage = RunUsage.readFrom(() => {
      const readings = input.readings();
      totals = sessionTotalsAcross(readings);
      return readings;
    }, input.skillHomes);

    return new RecordedRunUsage(
      input.run,
      usage,
      usage.known ? totals : NO_TOTALS,
    );
  }

  static unknown(input: {
    run: UsingRun;
    reason: UnknownUsageReason;
  }): RecordedRunUsage {
    return new RecordedRunUsage(
      input.run,
      UnknownRunUsage.because(input.reason),
      NO_TOTALS,
    );
  }

  static rehydrate(run: UsingRun, usage: RunUsage): RecordedRunUsage {
    return new RecordedRunUsage(run, usage, NO_TOTALS);
  }

  recordedFirst(inserted: boolean): RunUsageRecorded | null {
    return inserted ? this.announced() : null;
  }

  announced(): RunUsageRecorded {
    const { run, usage } = this;

    return new RunUsageRecorded(
      run.id,
      run.workspaceId,
      run.requester,
      run.listed,
      run.attempt,
      usage,
    );
  }
}
