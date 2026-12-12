import type { CandidateRepository } from '@replays/domain/repositories/candidate.repository';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { PlannedMemorySet } from '@work/application/ports/station-memories.port';
import type { TrialPlannedMemoriesPort } from '@work/application/ports/trial-planned-memories.port';

/** The memory sets a replay run is briefed with as planned: its candidate's, when it replays a planned change. */
export class PlannedRunMemories implements TrialPlannedMemoriesPort {
  constructor(
    private readonly replays: Pick<ReplayRepository, 'ranAs'>,
    private readonly candidates: Pick<CandidateRepository, 'find'>,
  ) {}

  async ofTrial(run: RunId): Promise<readonly PlannedMemorySet[]> {
    const replay = await this.replays.ranAs(run);
    const candidate =
      replay && (await this.candidates.find(replay.candidateId));

    return candidate?.memories.value ?? [];
  }
}
