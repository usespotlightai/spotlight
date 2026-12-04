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

  it('asks for each mark of a search’s pattern claim once, on the claim alone and against the same reference, with no guidance', async () => {
    const judgings = new InMemoryChangeJudgings();
    const requests = changeJudgingRequestsFor(judgings);
    const { criteria: _criteria, ...asked } = requestOf('candidate_1');

    await requests.requestClaim({ ...asked, claim: 'It skips no step.' });
    await requests.requestClaim({ ...asked, claim: 'It skips no step.' });

    const marks = await Promise.all(
      ([3, 4] as const).map((attempt) =>
        judgings.of(RunId.of('candidate_1'), attempt),
      ),
    );

    expect(
      marks.map((each) => [
        each?.attempt,
        each?.criteria.claims,
        each?.reference,
        each?.guidanceRequested,
      ]),
    ).toEqual([
      [3, ['It skips no step.'], RunId.of('accepted_1'), false],
      [4, ['It skips no step.'], RunId.of('accepted_1'), false],
    ]);
    expect(await judgings.of(RunId.of('candidate_1'), 1)).toBeNull();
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
