import type {
  ReplayStartDecision,
  ReplayStartHooksPort,
} from '@replays/application/ports/replay-start-hooks.port';
import type { CandidateRepository } from '@replays/domain/repositories/candidate.repository';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import { ReplayedHooks } from '@replays/domain/value-objects/replayed-hooks.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export class PlannedStartHooks {
  constructor(
    private readonly hooks: ReplayStartHooksPort,
    private readonly replays: Pick<ReplayRepository, 'ranAs'>,
    private readonly candidates: Pick<CandidateRepository, 'find'>,
  ) {}

  async before(run: RunId, until: Date): Promise<ReplayStartDecision> {
    return this.hooks.before(run, until, await this.plannedFor(run));
  }

  private async plannedFor(run: RunId): Promise<ReplayedHooks> {
    const replay = await this.replays.ranAs(run);
    const candidate =
      replay && (await this.candidates.find(replay.candidateId));

    return candidate?.hooks ?? ReplayedHooks.none();
  }
}
