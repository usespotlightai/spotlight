import type { StandingMemoriesPort } from '@memory/application/ports/standing-memories.port';
import type { WorkPort } from '@memory/application/ports/work.port';
import type { RecordMemoryUses } from '@memory/application/services/record-memory-uses.service';
import type { UsingRun } from '@memory/domain/entities/memory-uses.entity';
import { keysRead } from '@memory/domain/services/memory-folder';
import { MemoryRevisionId } from '@memory/domain/value-objects/memory-revision-id.vo';

export class RecordRunMemoryUses {
  constructor(
    private readonly recording: RecordMemoryUses,
    private readonly work: WorkPort,
    private readonly standing: StandingMemoriesPort,
  ) {}

  async runBriefed(
    run: UsingRun,
    revisions: readonly string[],
    drivenByAPerson: boolean,
  ): Promise<void> {
    if (drivenByAPerson) {
      return;
    }

    await this.recording.recorded(
      run,
      'briefed',
      await this.standing.withRevisions(
        revisions.map((each) => MemoryRevisionId.of(each)),
      ),
    );
  }

  async runEnded(run: UsingRun, drivenByAPerson: boolean): Promise<void> {
    if (drivenByAPerson) {
      return;
    }

    const remembered = await this.work.run(run.id);

    if (!remembered || remembered.trial) {
      return;
    }

    const runContext = await this.work.contextOfRun(run.id);
    const keys = keysRead((await this.work.memoryFilesRead(run.id)) ?? []);

    if (!runContext || keys.length === 0) {
      return;
    }

    const read = (
      await this.standing.withKeys(
        runContext.teamId,
        keys,
        remembered.startedAt,
      )
    ).filter((each) => each.laidOutFor(runContext, remembered.startedAt));

    await this.recording.recorded(run, 'read', read);
  }
}
