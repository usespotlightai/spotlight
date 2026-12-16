import type { TeamJudgeId } from '@configuration/domain/value-objects/team-judge-id.vo';
import type { ConfigurationChanged } from '@shared-kernel/domain/events/configuration-changed';
import type { ConfigurationChange } from '@shared-kernel/domain/value-objects/configuration-change.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

export class TeamJudgeUpdated implements ConfigurationChanged {
  readonly kind = 'team-judge.updated';

  constructor(
    readonly id: TeamJudgeId,
    readonly teamId: TeamId,
    readonly change: ConfigurationChange,
  ) {}
}
