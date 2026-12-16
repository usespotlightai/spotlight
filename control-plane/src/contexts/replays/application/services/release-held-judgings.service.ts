import { ChangeJudgingVersionConflictError } from '@replays/domain/exceptions/change-judging-version-conflict.error';
import { SideBySideJudgingVersionConflictError } from '@replays/domain/exceptions/side-by-side-judging-version-conflict.error';
import type { ChangeJudgingRepository } from '@replays/domain/repositories/change-judging.repository';
import type { JudgeRefusalRepository } from '@replays/domain/repositories/judge-refusal.repository';
import type { SideBySideJudgingRepository } from '@replays/domain/repositories/side-by-side-judging.repository';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

const raced = (error: unknown): boolean =>
  error instanceof ChangeJudgingVersionConflictError ||
  error instanceof SideBySideJudgingVersionConflictError;

// The team's judge changed: each judging held for it looks again now, rather than at its next look up to HOLD_MS away.
export class ReleaseHeldJudgings {
  constructor(
    private readonly changes: Pick<ChangeJudgingRepository, 'ofTeam' | 'save'>,
    private readonly pairs: Pick<
      SideBySideJudgingRepository,
      'ofTeam' | 'save'
    >,
    private readonly refusals: Pick<JudgeRefusalRepository, 'clearOfTeam'>,
    private readonly clock: ClockPort,
  ) {}

  // A deleted team's judge is refused no more.
  async teamDeleted(teamId: TeamId): Promise<void> {
    await this.refusals.clearOfTeam(teamId);
  }

  // A calibration resumed under a ceiling that pays for the judgings it held: they are looked at now, not at their next try.
  async replayResumed(teamId: TeamId): Promise<void> {
    await this.judgeChanged(teamId);
  }

  async judgeChanged(teamId: TeamId): Promise<void> {
    const now = this.clock.now();

    for (const judging of await this.changes.ofTeam(teamId)) {
      const released = judging.released(now);

      if (released !== judging) {
        await this.changes.save(released).catch(ignoreRace);
      }
    }

    for (const judging of await this.pairs.ofTeam(teamId)) {
      const released = judging.released(now);

      if (released !== judging) {
        await this.pairs.save(released).catch(ignoreRace);
      }
    }
  }
}

// A judging its worker took meanwhile is already being looked at.
const ignoreRace = (error: unknown): void => {
  if (!raced(error)) {
    throw error;
  }
};
