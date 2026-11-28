import type {
  ControlPlaneEntry,
  RunJournalPort,
} from '@runs/application/ports/run-journal.port';
import type { RunStreamPort } from '@runs/application/ports/run-stream.port';
import type { RunUsageWriterPort } from '@runs/application/ports/run-usage-writer.port';
import type {
  MeteredToolCall,
  MeterOutcome,
  ToolMetersPort,
} from '@runs/application/ports/tool-meters.port';
import { controlPlaneEntryText } from '@runs/application/rendering/journal-entry.text';
import type { RunRepository } from '@runs/domain/repositories/run.repository';
import { TOOL_METERED } from '@runs/domain/value-objects/journal-entry-type';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export class ToolMeters implements ToolMetersPort {
  constructor(
    private readonly runs: RunRepository,
    private readonly usages: RunUsageWriterPort,
    private readonly journal: RunJournalPort,
    private readonly stream: RunStreamPort,
    private readonly ids: IdGeneratorPort,
  ) {}

  async record(
    runId: string,
    call: MeteredToolCall,
    at: Date,
  ): Promise<MeterOutcome> {
    const run = await this.runs.findById(RunId.of(runId));

    const attempt = run?.attemptNumbered(call.attempt);

    if (!run || !attempt) {
      return 'no-run';
    }

    const entry: ControlPlaneEntry = { type: TOOL_METERED, call, at };
    const metered = await this.usages.beforeUsageRecorded(run.id, () =>
      this.journal.appendControlPlaneEntry(attempt, entry, this.ids.generate()),
    );

    if (metered.recorded) {
      return 'after-usage';
    }

    const written = metered.done;

    this.stream.publish(run.id.value, [
      {
        type: written.type,
        data: written.data,
        message: controlPlaneEntryText(entry),
        seq: written.seq,
        attempt: call.attempt,
        at: at.toISOString(),
      },
    ]);

    return 'journalled';
  }
}
