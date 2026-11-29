import {
  changeJudgingRequestsFor,
  InMemoryChangeJudgings,
  InMemorySideBySideJudgings,
  sideBySideJudgingRequestsFor,
} from '@replays/application/services/judgings.fake-spec';
import { AcceptedReference } from '@replays/domain/value-objects/accepted-reference.vo';
import { JudgeCriteria } from '@shared-kernel/domain/value-objects/judge-criteria.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const PINNED = AcceptedReference.of({
  run: RunId.of('accepted_1'),
  stacks: ['cs_1'],
});

const requestOf = (run: string) => ({
  run: RunId.of(run),
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_1'),
  criteria: JudgeCriteria.of({ claims: ['It drains.'] }),
  reference: PINNED,
});

describe('RequestChangeJudging', () => {
  it('stores the reference the set pinned, and keeps the first one when asked again', async () => {
    const judgings = new InMemoryChangeJudgings();
    const requests = changeJudgingRequestsFor(judgings);

    await requests.request(requestOf('baseline_1'));
    await requests.request({
      ...requestOf('baseline_1'),
      reference: AcceptedReference.of({
        run: RunId.of('accepted_1'),
        stacks: ['cs_2'],
      }),
    });

    const stored = await judgings.of(RunId.of('baseline_1'), 1);
    expect(stored?.reference).toEqual(RunId.of('accepted_1'));
    expect(stored?.referenceStacks).toEqual(['cs_1']);
  });

  it('stores the pinned reference on a side-by-side judging', async () => {
    const judgings = new InMemorySideBySideJudgings();

    await sideBySideJudgingRequestsFor(judgings).request({
      ...requestOf('baseline_1'),
      other: RunId.of('candidate_1'),
    });

    expect(
      (await judgings.of(RunId.of('baseline_1'), RunId.of('candidate_1')))
        ?.referenceStacks,
    ).toEqual(['cs_1']);
  });
});
