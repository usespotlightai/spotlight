import { candidateOf } from '@replays/domain/replays.fake-spec';
import { judgingRequestOf } from '@replays/domain/services/judging-request';
import { AcceptedReference } from '@replays/domain/value-objects/accepted-reference.vo';
import { JudgeCriteria } from '@shared-kernel/domain/value-objects/judge-criteria.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { describe, expect, it } from 'vitest';

const ACCEPTED = AcceptedReference.of({
  run: RunId.of('run_accepted'),
  stacks: ['cs_1'],
});

describe('judgingRequestOf', () => {
  it('fails as interrupted when the candidate is gone', () => {
    expect(judgingRequestOf(null, ACCEPTED)).toEqual({
      judged: false,
      failure: 'interrupted',
    });
  });

  it('fails with no reference when the task has no accepted change', () => {
    expect(judgingRequestOf(candidateOf('searched'), undefined)).toEqual({
      judged: false,
      failure: 'no-reference',
    });
  });

  it('asks the candidate’s judge on behalf of its team, against the accepted change', () => {
    const judged = candidateOf(
      'searched',
      'candidate_judged',
      JudgeCriteria.of({ claims: ['It is terse.'] }),
    );

    expect(judgingRequestOf(judged, ACCEPTED)).toEqual({
      judged: true,
      teamId: judged.teamId,
      criteria: judged.judge,
      reference: ACCEPTED,
    });
    expect(judgingRequestOf(candidateOf('searched'), ACCEPTED)).toMatchObject({
      judged: true,
      criteria: JudgeCriteria.of({ claims: [] }),
    });
  });
});
