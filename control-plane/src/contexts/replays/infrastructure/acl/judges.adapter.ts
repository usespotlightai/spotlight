import type { TeamJudgeReadingsPort } from '@configuration/application/ports/team-judge-readings.port';
import type { JudgesPort } from '@replays/application/ports/judges.port';
import type { JudgeRefusalRepository } from '@replays/domain/repositories/judge-refusal.repository';
import {
  judgingOnly,
  readingAfter,
  type JudgeReading,
  TeamJudge,
} from '@replays/domain/value-objects/team-judge.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

export class Judges implements JudgesPort {
  constructor(
    private readonly readings: TeamJudgeReadingsPort,
    private readonly refusals: Pick<JudgeRefusalRepository, 'ofTeam'>,
  ) {}

  // The team's judge as configuration reads it, unusable while runs refuse its run as it is.
  async of(teamId: TeamId): Promise<JudgeReading> {
    return readingAfter(
      await this.configured(teamId),
      await this.refusals.ofTeam(teamId),
    );
  }

  private async configured(teamId: TeamId): Promise<JudgeReading> {
    const reading = await this.readings.of(teamId);

    switch (reading.status) {
      case 'unset':
        return { status: 'unset' };
      case 'set':
        return {
          status: 'set',
          judge: TeamJudge.of(reading.judge),
          profile: judgingOnly(reading.profile),
        };
      case 'unusable':
        return {
          status: 'unusable',
          judge: TeamJudge.of(reading.judge),
          reason: reading.reason,
        };
    }
  }
}
