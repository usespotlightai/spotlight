import type { JudgeRefusalRepository } from '@replays/domain/repositories/judge-refusal.repository';
import type { JudgeRefusal } from '@replays/domain/value-objects/judge-refusal.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

export class InMemoryJudgeRefusals implements JudgeRefusalRepository {
  readonly stored = new Map<string, JudgeRefusal>();

  async ofTeam(teamId: TeamId): Promise<JudgeRefusal | null> {
    return this.stored.get(teamId.value) ?? null;
  }

  async record(refusal: JudgeRefusal): Promise<void> {
    this.stored.set(refusal.teamId.value, refusal);
  }

  async clearOfTeam(teamId: TeamId): Promise<void> {
    this.stored.delete(teamId.value);
  }
}
