import {
  changeJudgingRequestsFor,
  InMemoryChangeJudgings,
  InMemorySideBySideJudgings,
  sideBySideJudgingRequestsFor,
} from '@replays/application/services/judgings.fake-spec';
import { AcceptedReference } from '@replays/domain/value-objects/accepted-reference.vo';
import {
  ONE_CLAIM_MARK,
  TWO_CLAIM_MARKS,
} from '@replays/domain/value-objects/judging-attempt';
import { present } from '@shared-kernel/domain/present.fake-spec';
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
  judgedBy: 'judge_1',
});

describe('RequestChangeJudging', () => {
  it('asks again for a judging its replay’s ceiling stopped before any session, once the replay resumed, but not for one that failed otherwise', async () => {
    const judgings = new InMemoryChangeJudgings();
    const requests = changeJudgingRequestsFor(judgings);
    const at = new Date('2026-12-01T00:00:00.000Z');

    await requests.request(requestOf('stopped_1'));
    await requests.request(requestOf('interrupted_1'));
    await judgings.save(
      present(await judgings.of(RunId.of('stopped_1'), 1)).stoppedBeforeJudging(
        at,
      ),
    );
    await judgings.save(
      present(await judgings.of(RunId.of('interrupted_1'), 1)).deadLetter(at),
    );

    await requests.request(requestOf('stopped_1'));
    await requests.request(requestOf('interrupted_1'));

    expect((await judgings.of(RunId.of('stopped_1'), 1))?.hasPendingJob).toBe(
      true,
    );
    expect(
      (await judgings.of(RunId.of('interrupted_1'), 1))?.failure?.code,
    ).toBe('interrupted');
  });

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

  it('asks with the judging for one mark of a search’s pattern claim, once, on the claim alone and against the same reference, with no guidance (R11-P1-78)', async () => {
    const judgings = new InMemoryChangeJudgings();
    const requests = changeJudgingRequestsFor(judgings);
    const asked = {
      ...requestOf('candidate_1'),
      claim: { text: 'It skips no step.', marks: ONE_CLAIM_MARK },
    };

    await requests.request(asked);
    await requests.request(asked);

    expect(
      [...judgings.stored.values()].map((each) => [
        each.attempt,
        each.criteria.claims,
        each.reference,
      ]),
    ).toEqual([
      [1, ['It drains.'], RunId.of('accepted_1')],
      [3, ['It skips no step.'], RunId.of('accepted_1')],
    ]);
    expect(
      (await judgings.of(RunId.of('candidate_1'), 3))?.guidanceRequested,
    ).toBe(false);
  });

  it('asks for both marks on a search that asked two before R11-P1-78', async () => {
    const judgings = new InMemoryChangeJudgings();
    const requests = changeJudgingRequestsFor(judgings);
    const asked = {
      ...requestOf('candidate_1'),
      claim: { text: 'It skips no step.', marks: TWO_CLAIM_MARKS },
    };

    await requests.request(asked);
    await requests.request(asked);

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
    expect(
      (await judgings.of(RunId.of('candidate_1'), 1))?.criteria.claims,
    ).toEqual(['It drains.']);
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
