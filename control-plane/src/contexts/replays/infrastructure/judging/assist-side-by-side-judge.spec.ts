import {
  A_JUDGE,
  A_JUDGE_PROFILE,
} from '@replays/application/ports/judges.fake-spec';
import { SESSION_WAITING } from '@replays/application/ports/session-outcomes';
import type { SideBySideJudgeRequest } from '@replays/application/ports/side-by-side-judge-sessions.port';
import { MAX_REASONS } from '@replays/domain/services/grounded-verdict';
import { SideBySideJudgingRound } from '@replays/domain/value-objects/side-by-side-judging-round.vo';
import {
  FakeAssistSessions,
  submitted,
} from '@replays/infrastructure/judging/assist-sessions.fake-spec';
import {
  AssistSideBySideJudge,
  PAIR_RESULT,
} from '@replays/infrastructure/judging/assist-side-by-side-judge';
import { firstOf } from '@shared-kernel/domain/item-at';
import {
  CHANGE_QUESTION,
  HANDOVER_QUESTION,
} from '@shared-kernel/domain/value-objects/judge-criteria.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

const hunk = (id: string, line: string) => ({
  id,
  path: 'api/q.ts',
  header: '@@ -1 +1 @@',
  lines: [line],
});

const REQUEST: SideBySideJudgeRequest = {
  workspaceId: 'workspace_1',
  judge: A_JUDGE,
  judgeProfile: A_JUDGE_PROFILE,
  round: SideBySideJudgingRound.of({
    runId: RunId.of('replay_1'),
    otherRunId: RunId.of('replay_2'),
    attempt: 1,
  }),
  pass: 'run-first',
  claims: ['It drains.'],
  title: 'Drain the queue',
  description: null,
  a: {
    hunks: [hunk('A:api/q.ts#1', '+drainFast()')],
    hunksLeftOut: 0,
    steps: [],
    stepsLeftOut: 0,
  },
  b: {
    hunks: [hunk('B:api/q.ts#1', '+drain()')],
    hunksLeftOut: 1,
    steps: [],
    stepsLeftOut: 0,
  },
  reference: {
    source: 'pull-request',
    hunks: [hunk('reference:api/q.ts#1', '+drainInOrder()')],
    hunksLeftOut: 0,
  },
};

const VERDICT = {
  preferred: 'A',
  reasons: [{ text: 'It drains fast.', hunks: ['A:api/q.ts#1'] }],
};

const judging = (sessions: FakeAssistSessions) =>
  new AssistSideBySideJudge(sessions).judgePair(REQUEST);

describe('taking back the sessions of a comparison', () => {
  it('withdraws both of its round, as they were ordered, and says when no verdict comes any more and none is left to start', async () => {
    const sessions = new FakeAssistSessions();
    const judge = new AssistSideBySideJudge(sessions);

    await judge.judgePair(REQUEST);
    await judge.judgePair({ ...REQUEST, pass: 'other-first' });

    expect(await judge.withdraw(REQUEST)).toBe(true);
    expect(sessions.withdrawn).toEqual(
      sessions.orders.map(({ workspaceId, purpose, key }) => ({
        workspaceId,
        purpose,
        key,
      })),
    );
  });

  it.each([
    ['withdrawn', 'withdrawn', true],
    ['under-way', 'withdrawn', true],
    ['withdrawn', 'under-way', true],
    ['under-way', 'under-way', false],
    ['not-queued-yet', 'withdrawn', false],
    ['withdrawn', 'not-queued-yet', false],
    ['not-queued-yet', 'under-way', false],
    ['not-queued-yet', 'not-queued-yet', false],
  ] as const)(
    'where one is %s and the other %s, the comparison is over: %s',
    async (one, other, over) => {
      const sessions = new FakeAssistSessions();
      const judge = new AssistSideBySideJudge(sessions);

      await judge.judgePair(REQUEST);
      await judge.judgePair({ ...REQUEST, pass: 'other-first' });
      sessions.orders.forEach((each, at) =>
        sessions.withdrawals.set(each.key, at === 0 ? one : other),
      );

      expect(await judge.withdraw(REQUEST)).toBe(over);
      expect(sessions.withdrawn).toHaveLength(2);
    },
  );
});

describe('judging two changes side by side in an assist session', () => {
  it('orders a side-by-side session with the reference question and the claims in its briefing and both changes and the reference as a file', async () => {
    const sessions = new FakeAssistSessions(submitted(VERDICT));

    const answer = await judging(sessions);

    const order = firstOf(sessions.orders);
    expect(order?.key).toMatch(
      /^side-by-side-judging:replay_1:replay_2:1:run-first:/,
    );
    expect(order).toMatchObject({
      purpose: 'replays.side-by-side-judge',
      basedOnRun: 'replay_1',
    });
    expect(order?.briefing).toContain(CHANGE_QUESTION);
    expect(order?.briefing).toContain('0. It drains.');
    expect(order?.briefing).toContain('.spotlight/assist/evidence.json');
    expect(order?.briefing).toContain('spotlight submit');
    expect(order?.briefing).not.toContain('—');
    expect(JSON.parse(order?.files['evidence.json'] ?? '')).toMatchObject({
      a: { hunks: [{ lines: ['+drainFast()'] }] },
      b: { left_out: 1 },
      reference: { hunks: [{ id: 'reference:api/q.ts#1' }] },
    });
    expect(answer).toEqual({
      status: 'judged',
      verdict: VERDICT,
      model: 'claude-code/claude-sonnet-4-5',
    });
    expect(
      new AssistSideBySideJudge(sessions).roundOf({
        workspaceId: 'workspace_1',
        purpose: order?.purpose ?? '',
        key: order?.key ?? '',
      }),
    ).toEqual(REQUEST.round);
  });

  it('waits while the session has not submitted', async () => {
    await expect(judging(new FakeAssistSessions())).resolves.toEqual(
      SESSION_WAITING,
    );
  });

  it('names a failed session as a failed request', async () => {
    await expect(
      judging(
        new FakeAssistSessions({
          status: 'failed',
          reason: 'run-failed',
          usage: null,
        }),
      ),
    ).resolves.toEqual({ status: 'failed', failure: 'request-failed' });
  });

  it('takes a result only with a side or a tie and a few reasons', () => {
    const reasons = Array.from(
      { length: MAX_REASONS + 1 },
      () => VERDICT.reasons[0],
    );

    expect(PAIR_RESULT.schema.safeParse(VERDICT).success).toBe(true);
    expect(
      PAIR_RESULT.schema.safeParse({ ...VERDICT, preferred: 'C' }).success,
    ).toBe(false);
    expect(PAIR_RESULT.schema.safeParse({ ...VERDICT, reasons }).success).toBe(
      false,
    );
  });

  it('reads a reason that leaves out the hunks it does not cite as citing none', () => {
    const verdict = {
      preferred: 'A',
      reasons: [{ text: 'It hands to Spec.', steps: ['A:4'] }],
    };

    for (const schema of [
      PAIR_RESULT.schema,
      z.fromJSONSchema(PAIR_RESULT.json),
    ]) {
      expect(schema.safeParse(verdict).data).toEqual({
        preferred: 'A',
        reasons: [{ text: 'It hands to Spec.', hunks: [], steps: ['A:4'] }],
      });
      expect(
        schema.safeParse({ ...verdict, reasons: [{ text: 'x', hunks: 'A:1' }] })
          .success,
      ).toBe(false);
    }
  });

  it('asks of two runs that changed no file which came nearer the note people accepted, with their steps and that note as the file', async () => {
    const sessions = new FakeAssistSessions(
      submitted({
        preferred: 'A',
        reasons: [{ text: 'It hands to Spec.', hunks: [], steps: ['A:4'] }],
      }),
    );
    const stepOf = (text: string) => ({
      index: 4,
      kind: 'message',
      tool: null,
      text,
      input: null,
      output: null,
    });

    const answer = await new AssistSideBySideJudge(sessions).judgePair({
      ...REQUEST,
      a: {
        hunks: [],
        hunksLeftOut: 0,
        steps: [stepOf('Clear to plan: yes.')],
        stepsLeftOut: 2,
      },
      b: {
        hunks: [],
        hunksLeftOut: 0,
        steps: [stepOf('Clear to plan: no.')],
        stepsLeftOut: 0,
      },
      reference: {
        source: 'accepted-handover',
        handover: {
          note: 'The request comes down to retrying uploads.',
          to: { kind: 'station', name: 'Spec' },
        },
      },
    });

    const order = firstOf(sessions.orders);
    expect(order?.briefing).toContain(HANDOVER_QUESTION);
    expect(order?.briefing).not.toContain(CHANGE_QUESTION);
    expect(order?.briefing).toContain('"steps": ["<step id>"]');
    expect(order?.briefing).not.toContain('—');
    expect(JSON.parse(order?.files['evidence.json'] ?? '')).toMatchObject({
      a: { steps: [{ id: 'A:4', text: 'Clear to plan: yes.' }], left_out: 2 },
      b: { steps: [{ id: 'B:4' }] },
      reference: {
        note: 'The request comes down to retrying uploads.',
        handed_to: 'Spec',
      },
    });
    expect(answer).toMatchObject({
      status: 'judged',
      verdict: { reasons: [{ steps: ['A:4'] }] },
    });
  });
});
