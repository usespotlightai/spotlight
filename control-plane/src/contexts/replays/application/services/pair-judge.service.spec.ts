import type { JudgedRun } from '@replays/application/ports/judged-runs.port';
import {
  A_JUDGE,
  A_JUDGE_PROFILE,
} from '@replays/application/ports/judges.fake-spec';
import {
  SESSION_WAITING,
  type SessionRefused,
  type SessionFailed,
  type SessionWaiting,
} from '@replays/application/ports/session-outcomes';
import type { SideBySideJudgeRequest } from '@replays/application/ports/side-by-side-judge-sessions.port';
import { AcceptedChanges } from '@replays/application/services/accepted-changes.service';
import { PairJudge } from '@replays/application/services/pair-judge.service';
import {
  CLOCK,
  FakeInsights,
} from '@replays/application/services/replays.fake-spec';
import type { PairVerdict } from '@replays/domain/services/grounded-pair';
import type { PairJudgment } from '@replays/domain/value-objects/pair-judgment';
import type { PairOrder } from '@replays/domain/value-objects/pair-order';
import { SideBySideJudgingRound } from '@replays/domain/value-objects/side-by-side-judging-round.vo';
import { JudgeCriteria } from '@shared-kernel/domain/value-objects/judge-criteria.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { describe, expect, it } from 'vitest';

const ORDERS: readonly PairOrder[] = ['other-first', 'run-first'];

const evidenceOf = (line: string): JudgedRun => ({
  title: 'Drain the queue',
  description: null,
  steps: [],
  hunks: [
    {
      id: 'api/q.ts#1',
      path: 'api/q.ts',
      header: '@@ -1 +1 @@',
      lines: [line],
    },
  ],
  taskBranch: null,
  baseBranch: null,
  blockedTools: [],
  replayed: true,
  handover: null,
  ownChange: null,
  stationRound: null,
});

const ROUND = SideBySideJudgingRound.of({
  runId: RunId.of('replay_1'),
  otherRunId: RunId.of('replay_2'),
  attempt: 1,
});

const judging = async (
  answer: (
    request: SideBySideJudgeRequest,
  ) => PairVerdict | SessionFailed | SessionWaiting,
  evidence: Record<string, JudgedRun> = {
    replay_1: evidenceOf('+drainFast()'),
    replay_2: evidenceOf('+drain()'),
    original_1: evidenceOf('+drainInOrder()'),
  },
  pinned: readonly string[] = [],
) => {
  const requests: SideBySideJudgeRequest[] = [];
  const judgedRuns = {
    of: async (runId: RunId) => evidence[runId.value] ?? null,
  };
  const judgments = new PairJudge(
    judgedRuns,
    new AcceptedChanges(
      judgedRuns,
      { referenceStacks: async () => [], changeOf: async () => null },
      new FakeInsights(),
      CLOCK,
    ),
    {
      judgePair: async (request) => {
        requests.push(request);
        const verdict = answer(request);

        return 'status' in verdict
          ? verdict
          : { status: 'judged', model: 'some/model', verdict };
      },
      withdraw: async () => true,
      roundOf: () => ROUND,
    },
  );
  const judgment = await judgments.judge({
    workspaceId: 'workspace_1',
    judge: A_JUDGE,
    judgeProfile: A_JUDGE_PROFILE,
    round: ROUND,
    reference: RunId.of('original_1'),
    referenceStacks: pinned,
    criteria: JudgeCriteria.of({
      claims: ['It drains.', 'It keeps the order.', 'It logs.'],
    }),
    orders: ORDERS,
  });

  return {
    requests,
    answered: judgment,
    get judgment() {
      return settled(judgment);
    },
  };
};

const fastSide = (request: SideBySideJudgeRequest): 'A' | 'B' =>
  request.a.hunks.some((each) => each.lines.includes('+drainFast()'))
    ? 'A'
    : 'B';

const settled = (
  answer: PairJudgment | SessionWaiting | SessionRefused,
): PairJudgment => {
  if ('status' in answer) {
    throw new Error('expected a settled judgment');
  }

  return answer;
};

describe('PairJudge', () => {
  it('shows the judge both changes labelled A and B beside the accepted one, in the orders asked, and names the winner by its run', async () => {
    const { requests, judgment } = await judging((request) => ({
      preferred: fastSide(request),
      reasons: [
        { text: 'It drains fast.', hunks: [`${fastSide(request)}:api/q.ts#1`] },
      ],
    }));

    expect(requests.map(fastSide)).toEqual(['B', 'A']);
    expect(
      requests[0]?.reference.source === 'accepted-handover'
        ? null
        : requests[0]?.reference.hunks[0]?.lines,
    ).toEqual(['+drainInOrder()']);
    expect(requests[0]?.claims).toHaveLength(3);
    expect(judgment.judged && judgment.passes).toEqual([
      {
        ownShownFirst: false,
        outcome: 'win',
        reasons: [
          {
            text: 'It drains fast.',
            ownHunks: ['api/q.ts#1'],
            theirHunks: [],
            ownSteps: [],
            theirSteps: [],
          },
        ],
      },
      {
        ownShownFirst: true,
        outcome: 'win',
        reasons: [
          {
            text: 'It drains fast.',
            ownHunks: ['api/q.ts#1'],
            theirHunks: [],
            ownSteps: [],
            theirSteps: [],
          },
        ],
      },
    ]);
  });

  it('asks for one judging session per order, each a pass of the order’s round', async () => {
    const { requests } = await judging((request) => ({
      preferred: fastSide(request),
      reasons: [],
    }));

    expect(requests.map((each) => [each.round, each.pass])).toEqual([
      [ROUND, 'other-first'],
      [ROUND, 'run-first'],
    ]);
  });

  it('orders both sessions before it waits for the one still running', async () => {
    const asked: string[] = [];

    const { answered } = await judging((request) => {
      asked.push(request.pass);
      return request.pass === 'run-first'
        ? SESSION_WAITING
        : { preferred: fastSide(request), reasons: [] };
    });

    expect(answered).toEqual(SESSION_WAITING);
    expect(asked).toHaveLength(2);
  });

  it('fails with no reference once the stacks it pinned are erased, asking nobody', async () => {
    const { requests, judgment } = await judging(
      () => ({ preferred: 'tie', reasons: [] }),
      undefined,
      ['cs_erased'],
    );

    expect(requests).toEqual([]);
    expect(judgment).toMatchObject({ judged: false, failure: 'no-reference' });
  });

  it('fails with no accepted change to set beside them, asking nobody', async () => {
    const { requests, judgment } = await judging(
      () => ({ preferred: 'tie', reasons: [] }),
      {
        replay_1: evidenceOf('+drainFast()'),
        replay_2: evidenceOf('+drain()'),
      },
    );

    expect(requests).toEqual([]);
    expect(judgment).toMatchObject({ judged: false, failure: 'no-reference' });
  });

  it('says a pass that rests on nothing shown, or gives no reason, after asking both ways', async () => {
    const { requests, judgment } = await judging(() => ({
      preferred: 'A',
      reasons: [{ text: 'It drains.', hunks: ['A:elsewhere.ts#9'] }],
    }));

    expect(requests).toHaveLength(2);
    expect(judgment).toMatchObject({ judged: false, failure: 'ungrounded' });
  });

  it('fails the way a failed pass session failed, once no pass waits', async () => {
    const { judgment } = await judging((request) => {
      if (request.pass === 'run-first') {
        return { status: 'failed', failure: 'request-failed' };
      }
      return {
        preferred: fastSide(request),
        reasons: [
          {
            text: 'It drains fast.',
            hunks: [`${fastSide(request)}:api/q.ts#1`],
          },
        ],
      };
    });

    expect(judgment).toMatchObject({
      judged: false,
      failure: 'request-failed',
    });
  });

  it('compares two runs that changed no file by their steps, beside the note people accepted, and names the winner by its run', async () => {
    const { requests, judgment } = await judging(
      (request) => ({
        preferred: handsToSpec(request),
        reasons: [
          {
            text: 'It hands the task to Spec.',
            hunks: [],
            steps: [`${handsToSpec(request)}:4`],
          },
        ],
      }),
      {
        replay_1: notedOf('Clear to plan: yes. Hand to Spec.'),
        replay_2: notedOf('Clear to plan: no. Ask a person.'),
        original_1: {
          ...notedOf('Clear to plan: yes.'),
          handover: {
            note: 'Clear to plan: yes.',
            to: { kind: 'station', name: 'Spec' },
          },
        },
      },
    );

    expect(requests.map((each) => each.a.hunks.length)).toEqual([0, 0]);
    expect(requests.map((each) => each.a.steps.length > 0)).toEqual([
      true,
      true,
    ]);
    expect(requests[0]?.reference).toEqual({
      source: 'accepted-handover',
      handover: {
        note: 'Clear to plan: yes.',
        to: { kind: 'station', name: 'Spec' },
      },
    });
    expect(
      judgment.judged && judgment.passes.map((each) => each.outcome),
    ).toEqual(['win', 'win']);
    expect(judgment.judged && judgment.passes[0]?.reasons[0]?.ownSteps).toEqual(
      [4],
    );
  });

  it('fails a pair of a run that changed files and one that changed none as unlike, asking nobody', async () => {
    const { requests, judgment } = await judging(
      () => {
        throw new Error('the judge was asked');
      },
      {
        replay_1: evidenceOf('+drainFast()'),
        replay_2: notedOf('Clear to plan: yes.'),
        original_1: evidenceOf('+drainInOrder()'),
      },
    );

    expect(requests).toEqual([]);
    expect(judgment).toEqual({ judged: false, failure: 'unlike-pair' });
  });
});

function notedOf(text: string): JudgedRun {
  return {
    title: 'Drain the queue',
    description: null,
    steps: [
      {
        index: 4,
        kind: 'message',
        tool: null,
        text,
        input: null,
        output: null,
      },
    ],
    hunks: [],
    taskBranch: null,
    baseBranch: null,
    blockedTools: [],
    replayed: true,
    handover: null,
    ownChange: null,
    stationRound: null,
  };
}

function handsToSpec(request: SideBySideJudgeRequest): 'A' | 'B' {
  return request.a.steps.some((each) => each.text.includes('Hand to Spec'))
    ? 'A'
    : 'B';
}
