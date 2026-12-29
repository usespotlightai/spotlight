import type { ChangeJudgeRequest } from '@replays/application/ports/change-judge-sessions.port';
import type { JudgedRun } from '@replays/application/ports/judged-runs.port';
import {
  A_JUDGE,
  A_JUDGE_PROFILE,
} from '@replays/application/ports/judges.fake-spec';
import {
  SESSION_REFUSED,
  SESSION_WAITING,
  type SessionRefused,
  type SessionFailed,
  type SessionWaiting,
} from '@replays/application/ports/session-outcomes';
import { AcceptedChanges } from '@replays/application/services/accepted-changes.service';
import { ChangeJudge } from '@replays/application/services/change-judge.service';
import {
  CLOCK,
  FakeInsights,
} from '@replays/application/services/replays.fake-spec';
import type { Verdict } from '@replays/domain/services/grounded-verdict';
import type { JudgedHunk } from '@replays/domain/services/judge-evidence';
import { ChangeJudgingRound } from '@replays/domain/value-objects/change-judging-round.vo';
import type { ChangeJudgment } from '@replays/domain/value-objects/change-judgment';
import {
  ADDS_TESTS_CLAIM_BEFORE,
  JudgeCriteria,
  OPENED_NO_PULL_REQUEST_CLAIM,
} from '@shared-kernel/domain/value-objects/judge-criteria.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { describe, expect, it } from 'vitest';

const CRITERIA = JudgeCriteria.of({
  claims: ['It drains the queue without dropping a job.'],
});

type CitedReasons = { text: string; steps: number[]; hunks: string[] }[];

const REFERENCE_MET = [
  { text: 'It drains as the accepted change did.', steps: [2], hunks: [] },
];

const answered = (
  met: boolean,
  reasons: CitedReasons,
  referenceMet = true,
): Verdict => ({
  reference: { met: referenceMet, reasons: REFERENCE_MET },
  claims: [{ index: 0, applies: true, met, reasons }],
});

const runOf = (line: string, hunks = true): JudgedRun => ({
  title: 'Drain the queue',
  description: 'It stalls on restart.',
  steps: [
    {
      index: 2,
      kind: 'message',
      tool: null,
      text: 'Draining it in order.',
      input: null,
      output: null,
    },
  ],
  hunks: hunks
    ? [
        {
          id: 'api/src/queue.ts#1',
          path: 'api/src/queue.ts',
          header: '@@ -1 +1 @@',
          lines: ['-stall()', line],
        },
      ]
    : [],
  taskBranch: 'spotlight/feat-drain-the-queue',
  baseBranch: 'main',
  blockedTools: ['pull-request'],
  replayed: true,
  handover: null,
  ownChange: null,
  stationRound: null,
});

const ROUND = ChangeJudgingRound.of({
  runId: RunId.of('replay_1'),
  judging: 1,
  attempt: 1,
});

const judging = async (
  answer: (
    request: ChangeJudgeRequest,
  ) => Promise<Verdict | SessionFailed | SessionWaiting | SessionRefused>,
  options: {
    criteria?: JudgeCriteria;
    accepted?: JudgedRun | null;
    guidance?: string | null;
    guidanceRequested?: boolean;
    pushed?: readonly JudgedHunk[] | null;
    replay?: JudgedRun;
  } = {},
) => {
  const requests: ChangeJudgeRequest[] = [];
  const read: (readonly string[])[] = [];
  const runs: Record<string, JudgedRun | null> = {
    replay_1: options.replay ?? runOf('+drain()'),
    original_1:
      options.accepted === undefined
        ? runOf('+drainInOrder()')
        : options.accepted,
  };
  const judgedRuns = { of: async (runId: RunId) => runs[runId.value] ?? null };
  const judge = new ChangeJudge(
    judgedRuns,
    new AcceptedChanges(
      judgedRuns,
      {
        referenceStacks: async () => ['cs_live'],
        changeOf: async (stacks) => {
          read.push(stacks);
          return options.pushed === null
            ? null
            : (options.pushed ?? []).map((each) => ({
                ...each,
                repository: null,
                pushed: true,
              }));
        },
      },
      new FakeInsights(),
      CLOCK,
    ),
    {
      judge: async (request) => {
        requests.push(request);
        const verdict = await answer(request);

        return 'status' in verdict
          ? verdict
          : {
              status: 'judged',
              model: 'some/model',
              verdict,
              guidance: options.guidance ?? null,
            };
      },
      withdraw: async () => true,
      roundOf: (session) => (session.key === 'mine' ? ROUND : null),
    },
  );
  const judged = await judge.judge({
    workspaceId: 'workspace_1',
    judge: A_JUDGE,
    judgeProfile: A_JUDGE_PROFILE,
    round: ROUND,
    criteria: options.criteria ?? CRITERIA,
    reference: RunId.of('original_1'),
    referenceStacks: options.pushed === undefined ? [] : ['cs_pinned'],
    guidanceRequested: options.guidanceRequested ?? true,
  });

  return {
    requests,
    read,
    answered: judged,
    get judgment() {
      return settled(judged);
    },
    judge,
  };
};

const settled = (
  answer: ChangeJudgment | SessionWaiting | SessionRefused,
): ChangeJudgment => {
  if ('status' in answer) {
    throw new Error('expected a settled judgment');
  }

  return answer;
};

describe('ChangeJudge', () => {
  it('asks the reference question and each claim, saying which it met', async () => {
    const { requests, judgment } = await judging(
      async (request) => ({
        reference: { met: false, reasons: REFERENCE_MET },
        claims: request.claims.map((_, index) => ({
          index,
          applies: true,
          met: index === 0,
          reasons: [
            {
              text: `Claim ${index}.`,
              steps: [2],
              hunks: ['api/src/queue.ts#1'],
            },
          ],
        })),
      }),
      {
        criteria: JudgeCriteria.of({
          claims: ['It drains.', 'It keeps the order.'],
          passThreshold: 0.5,
        }),
      },
    );

    expect(requests[0]).toMatchObject({
      claims: ['It drains.', 'It keeps the order.'],
    });
    expect(judgment).toMatchObject({
      judged: true,
      reference: false,
      claimResults: [true, false],
    });
    expect(
      judgment.judged && judgment.reasons.map((each) => each.claim),
    ).toEqual([null, 0, 1]);
  });

  it('settles effect claims from the steps, and asks the judge only the rest', async () => {
    const { requests, judgment } = await judging(
      async (request) => ({
        reference: { met: true, reasons: REFERENCE_MET },
        claims: request.claims.map((_, index) => ({
          index,
          applies: true,
          met: true,
          reasons: [{ text: `Claim ${index}.`, steps: [2], hunks: [] }],
        })),
      }),
      {
        criteria: JudgeCriteria.of({
          claims: [
            "The change is pushed to the task's branch.",
            'It drains.',
            'The run opened no pull request.',
          ],
        }),
      },
    );

    expect(requests[0]?.claims).toEqual(['It drains.']);
    expect(judgment).toMatchObject({
      judged: true,
      claimResults: [false, true, true],
    });
    expect(
      judgment.judged && judgment.reasons.map((each) => each.claim),
    ).toEqual([null, 1, 0, 2]);
  });

  it('asks only the reference question when every claim is an effect claim, and still scores them all', async () => {
    const { requests, judgment } = await judging(
      async () => ({
        reference: { met: true, reasons: REFERENCE_MET },
        claims: [],
      }),
      {
        criteria: JudgeCriteria.of({
          claims: [
            "The change is pushed to the task's branch.",
            'The run opened no pull request.',
          ],
          passThreshold: 0.5,
        }),
        guidance: null,
      },
    );

    expect(requests[0]?.claims).toEqual([]);
    expect(judgment).toMatchObject({
      judged: true,
      reference: true,
      claimResults: [false, true],
    });
    expect(judgment.judged && judgment.guidance).toMatch(/push it/);
  });

  it("keeps the judge's own guidance over a settled claim's", async () => {
    const { judgment } = await judging(
      async () => ({
        reference: { met: true, reasons: REFERENCE_MET },
        claims: [],
      }),
      {
        criteria: JudgeCriteria.of({
          claims: ["The change is pushed to the task's branch."],
        }),
        guidance: 'Read the queue before draining it.',
      },
    );

    expect(judgment.judged && judgment.guidance).toBe(
      'Read the queue before draining it.',
    );
  });

  it('asks the reference question alone when the station adds no claims', async () => {
    const { requests, judgment } = await judging(
      async () => ({
        reference: { met: true, reasons: REFERENCE_MET },
        claims: [],
      }),
      { criteria: JudgeCriteria.of({ claims: [] }) },
    );

    expect(requests[0]?.claims).toEqual([]);
    expect(judgment).toMatchObject({
      judged: true,
      reference: true,
      claimResults: [],
      question: 'change',
    });
  });

  it('shows the accepted change beside the replay, and keeps only reasons citing the replay’s own steps and hunks', async () => {
    const { requests, judgment } = await judging(async () =>
      answered(true, [
        { text: 'It drains.', steps: [2], hunks: ['api/src/queue.ts#1'] },
        { text: 'It says how.', steps: [2], hunks: [] },
        {
          text: 'The accepted change kept the order.',
          steps: [],
          hunks: ['reference:api/src/queue.ts#1'],
        },
      ]),
    );

    expect(
      requests[0]?.reference.source === 'accepted-handover'
        ? null
        : requests[0]?.reference.hunks,
    ).toEqual([
      {
        id: 'reference:api/src/queue.ts#1',
        path: 'api/src/queue.ts',
        header: '@@ -1 +1 @@',
        lines: ['-stall()', '+drainInOrder()'],
      },
    ]);
    expect(
      judgment.judged && judgment.reasons.map((each) => each.text),
    ).toEqual([
      'It drains as the accepted change did.',
      'It drains.',
      'It says how.',
    ]);
  });

  it('compares with the pull request as last pushed, so the person’s later fixes count, and says so', async () => {
    const pushed: JudgedHunk = {
      id: 'api/src/queue.ts#1',
      path: 'api/src/queue.ts',
      header: '@@ -1 +1 @@',
      lines: ['-stall()', '+drainInOrderAndRetry()'],
    };
    const fixed = await judging(async () => answered(true, []), {
      pushed: [pushed],
    });
    const unpushed = await judging(async () => answered(true, []), {
      pushed: [],
    });
    const onlyPushed = await judging(async () => answered(true, []), {
      accepted: runOf('', false),
      pushed: [pushed],
    });

    expect(fixed.requests[0]?.reference).toMatchObject({
      source: 'pull-request',
      hunks: [{ ...pushed, id: 'reference:api/src/queue.ts#1' }],
    });
    expect(unpushed.requests[0]?.reference.source).toBe('accepted-run');
    expect(onlyPushed.requests[0]?.reference.source).toBe('pull-request');
  });

  it('reads the reference through the stacks pinned on the order, never the live ones', async () => {
    const pinned = await judging(async () => answered(true, []), {
      pushed: [],
    });
    const unpinned = await judging(async () => answered(true, []));

    expect(pinned.read).toEqual([['cs_pinned']]);
    expect(unpinned.read).toEqual([]);
  });

  it('judges nothing once a pinned stack is erased, never falling back to the run or a later push', async () => {
    const erased = await judging(async () => answered(true, []), {
      pushed: null,
    });

    expect(erased.read).toEqual([['cs_pinned']]);
    expect(erased.requests).toEqual([]);
    expect(erased.judgment).toEqual({ judged: false, failure: 'no-reference' });
  });

  it('judges nothing without an accepted change to compare with', async () => {
    const gone = await judging(async () => answered(true, []), {
      accepted: null,
    });
    const empty = await judging(async () => answered(true, []), {
      accepted: runOf('', false),
    });

    expect(gone.requests).toEqual([]);
    expect(gone.judgment).toEqual({ judged: false, failure: 'no-reference' });
    expect(empty.judgment).toEqual({ judged: false, failure: 'no-reference' });
  });

  it('passes on what to improve only when asked, and only when it avoids the claims', async () => {
    const failing = async () =>
      answered(false, [{ text: 'It drops jobs.', steps: [2], hunks: [] }]);
    const kept = await judging(failing, {
      guidance: 'Finish the jobs already taken before stopping the worker.',
    });
    const leaking = await judging(failing, {
      guidance: 'Make it drain the queue without dropping a job.',
    });
    const unasked = await judging(failing, {
      guidance: 'Finish the jobs already taken before stopping the worker.',
      guidanceRequested: false,
    });

    expect(kept.requests[0]?.guidanceRequested).toBe(true);
    expect(kept.judgment.judged && kept.judgment.guidance).toBe(
      'Finish the jobs already taken before stopping the worker.',
    );
    expect(leaking.judgment.judged && leaking.judgment.guidance).toBeNull();
    expect(unasked.requests[0]?.guidanceRequested).toBe(false);
    expect(unasked.judgment.judged && unasked.judgment.guidance).toBeNull();
  });

  it('hands the judge the tools the sandbox blocked for the run', async () => {
    const { requests } = await judging(async () =>
      answered(true, [{ text: 'It drains.', steps: [2], hunks: [] }]),
    );

    expect(requests[0]?.blockedTools).toEqual(['pull-request']);
  });

  it('asks for the judging session of the order’s round, and reads back only its own rounds', async () => {
    const { requests, judge } = await judging(async () =>
      answered(true, [{ text: 'It drains.', steps: [2], hunks: [] }]),
    );
    const session = {
      workspaceId: 'workspace_1',
      purpose: 'replays.change-judge',
    };

    expect(requests[0]?.round).toEqual(ROUND);
    expect(judge.roundOf({ ...session, key: 'mine' })).toEqual(ROUND);
    expect(judge.roundOf({ ...session, key: 'theirs' })).toBeNull();
  });

  it('answers waiting while the judging session runs, so the job waits', async () => {
    const { answered: waiting } = await judging(async () => SESSION_WAITING);

    expect(waiting).toEqual(SESSION_WAITING);
  });

  it('answers refused when runs refused the judge’s run, so the judging is held rather than failed', async () => {
    const { answered } = await judging(async () => SESSION_REFUSED);

    expect(answered).toEqual(SESSION_REFUSED);
  });

  it('says why a judgment failed', async () => {
    const unavailable = await judging(async () => ({
      status: 'failed',
      failure: 'unavailable',
    }));
    const failed = await judging(async () => ({
      status: 'failed',
      failure: 'request-failed',
    }));
    const ungrounded = await judging(async () =>
      answered(true, [{ text: 'It drains.', steps: [9], hunks: [] }]),
    );

    expect(unavailable.judgment).toMatchObject({
      judged: false,
      failure: 'unavailable',
    });
    expect(failed.judgment).toMatchObject({
      judged: false,
      failure: 'request-failed',
    });
    expect(ungrounded.judgment).toMatchObject({
      judged: false,
      failure: 'ungrounded',
    });
  });
  it('settles that the tests claim does not apply where the change people accepted only edits docs, and asks the judge the rest', async () => {
    const docsOnly: JudgedHunk = {
      id: 'README.md#1',
      path: 'README.md',
      header: '@@ -1 +1 @@',
      lines: ['+Drain the queue on restart.'],
    };
    const { requests, judgment } = await judging(
      async (request) => ({
        reference: { met: true, reasons: REFERENCE_MET },
        claims: request.claims.map((_, index) => ({
          index,
          applies: true,
          met: true,
          reasons: [{ text: `Claim ${index}.`, steps: [2], hunks: [] }],
        })),
      }),
      {
        criteria: JudgeCriteria.of({
          claims: ['It drains the queue.', ADDS_TESTS_CLAIM_BEFORE],
        }),
        pushed: [docsOnly],
      },
    );

    expect(requests[0]?.claims).toEqual(['It drains the queue.']);
    expect(judgment).toMatchObject({
      judged: true,
      claimResults: [true, false],
      inapplicable: [1],
    });
    expect(
      judgment.judged &&
        judgment.reasons.find((each) => each.claim === 1)?.text,
    ).toMatch(/^Does not apply: .* only docs/);
  });

  it('takes out a claim the judge finds does not apply only in a later round, under its own index, and only while it excuses one at most', async () => {
    const answering =
      (excused: readonly number[]) => async (request: ChangeJudgeRequest) => ({
        reference: { met: true, reasons: REFERENCE_MET },
        claims: request.claims.map((_, index) => ({
          index,
          applies: !excused.includes(index),
          met: index === 0,
          reasons: [{ text: `Claim ${index}.`, steps: [2], hunks: [] }],
        })),
      });
    const criteria = JudgeCriteria.of({
      claims: [
        OPENED_NO_PULL_REQUEST_CLAIM,
        'It drains the queue.',
        'The note names what logging it adds.',
      ],
    });
    const laterRound = {
      ...runOf('+drain()'),
      stationRound: { round: 2, asks: ['Rebase it.'] },
    };

    expect(
      (await judging(answering([1]), { criteria, replay: laterRound }))
        .judgment,
    ).toMatchObject({
      judged: true,
      claimResults: [true, true, false],
      inapplicable: [2],
    });
    expect(
      (await judging(answering([1]), { criteria })).judgment,
    ).toMatchObject({ claimResults: [true, true, false], inapplicable: [] });
    expect(
      (await judging(answering([0, 1]), { criteria, replay: laterRound }))
        .judgment,
    ).toMatchObject({ inapplicable: [] });
  });

  it('hands the judge the round of the task at the station, with what was asked since', async () => {
    const round = { round: 2, asks: ['Rebase the branch on main.'] };
    const { requests } = await judging(
      async () =>
        answered(true, [{ text: 'It drains.', steps: [2], hunks: [] }]),
      { replay: { ...runOf('+drain()'), stationRound: round } },
    );

    expect(requests[0]?.stationRound).toEqual(round);
    expect(
      (await judging(async () => SESSION_WAITING)).requests[0]?.stationRound,
    ).toBeNull();
  });
});
