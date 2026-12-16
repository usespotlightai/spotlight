import {
  InMemoryChangeJudgings,
  InMemorySideBySideJudgings,
} from '@replays/application/services/judgings.fake-spec';
import { ReleaseHeldJudgings } from '@replays/application/services/release-held-judgings.service';
import { ChangeJudging } from '@replays/domain/aggregates/change-judging.aggregate';
import { NOW } from '@replays/domain/replays.fake-spec';
import { InMemoryJudgeRefusals } from '@replays/domain/repositories/judge-refusal.fake-spec';
import { JudgeCriteria } from '@shared-kernel/domain/value-objects/judge-criteria.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const LATER = new Date(NOW.getTime() + 60_000);

const judgingOf = (run: string, team: string) =>
  ChangeJudging.requested({
    runId: RunId.of(run),
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of(team),
    criteria: JudgeCriteria.of({ claims: ['It drains.'] }),
    reference: RunId.of('original_1'),
    referenceStacks: [],
    judgedBy: null,
    now: NOW,
  });

describe('ReleaseHeldJudgings', () => {
  it('makes judging held for the team due once its judge changes, leaving other teams held', async () => {
    const changes = new InMemoryChangeJudgings();
    await changes.add(
      judgingOf('replay_1', 'team_1').leaseJob(NOW).holdJob(NOW),
    );
    await changes.add(
      judgingOf('replay_2', 'team_2').leaseJob(NOW).holdJob(NOW),
    );

    await new ReleaseHeldJudgings(
      changes,
      new InMemorySideBySideJudgings(),
      new InMemoryJudgeRefusals(),
      {
        now: () => LATER,
        sleep: async () => {},
      },
    ).judgeChanged(TeamId.of('team_1'));

    expect((await changes.of(RunId.of('replay_1'), 1))?.job?.isDue(LATER)).toBe(
      true,
    );
    expect((await changes.of(RunId.of('replay_2'), 1))?.job?.isDue(LATER)).toBe(
      false,
    );
  });
});
