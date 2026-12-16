import type { HarnessProfileCreated } from '@configuration/domain/events/harness-profile-created.event';
import type { HarnessProfileUpdated } from '@configuration/domain/events/harness-profile-updated.event';
import type { TeamJudgeCreated } from '@configuration/domain/events/team-judge-created.event';
import type { TeamJudgeUpdated } from '@configuration/domain/events/team-judge-updated.event';
import {
  TEAM_JUDGE_CHANGED,
  type TeamJudgeChangedIntegrationEvent,
} from '@shared-kernel/application/integration-events/team-judge-changed.integration-event';
import {
  type IntegrationEventMapper,
  mapping,
} from '@shared-kernel/application/ports/integration-event-mapper.port';

type JudgeMayRun =
  | TeamJudgeCreated
  | TeamJudgeUpdated
  | HarnessProfileCreated
  | HarnessProfileUpdated;

const judgeChanged = (
  event: JudgeMayRun,
): TeamJudgeChangedIntegrationEvent => ({
  kind: TEAM_JUDGE_CHANGED,
  teamId: event.teamId.value,
});

// A set judge, or a profile it may now find, lets judging held for the team run at once rather than at its next look.
export const CONFIGURATION_EVENT_MAPPERS: readonly IntegrationEventMapper[] = [
  mapping<TeamJudgeCreated>('team-judge.created', judgeChanged),
  mapping<TeamJudgeUpdated>('team-judge.updated', judgeChanged),
  mapping<HarnessProfileCreated>('harness-profile.created', judgeChanged),
  mapping<HarnessProfileUpdated>('harness-profile.updated', judgeChanged),
];
