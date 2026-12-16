import type { TeamJudgeReadingsPort } from '@configuration/application/ports/team-judge-readings.port';
import type { JudgesPort } from '@replays/application/ports/judges.port';
import {
  type JudgeReading,
  TeamJudge,
} from '@replays/domain/value-objects/team-judge.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

export class Judges implements JudgesPort {
  constructor(private readonly readings: TeamJudgeReadingsPort) {}

  async of(teamId: TeamId): Promise<JudgeReading> {
    const reading = await this.readings.of(teamId);

    switch (reading.status) {
      case 'unset':
        return { status: 'unset' };
      case 'set':
        return {
          status: 'set',
          judge: TeamJudge.of(reading.judge),
          profile: reading.profile,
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
