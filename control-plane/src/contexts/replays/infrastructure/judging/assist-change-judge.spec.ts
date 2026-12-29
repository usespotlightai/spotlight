import type { ChangeJudgeRequest } from '@replays/application/ports/change-judge-sessions.port';
import {
  A_JUDGE,
  A_JUDGE_PROFILE,
} from '@replays/application/ports/judges.fake-spec';
import { SESSION_WAITING } from '@replays/application/ports/session-outcomes';
import { MAX_REASONS_PER_CRITERION } from '@replays/domain/services/grounded-verdict';
import { ChangeJudgingRound } from '@replays/domain/value-objects/change-judging-round.vo';
import {
  AssistChangeJudge,
  CHANGE_VERDICT,
} from '@replays/infrastructure/judging/assist-change-judge';
import { referenceDescriptionOf } from '@replays/infrastructure/judging/assist-results';
import {
  FakeAssistSessions,
  submitted,
} from '@replays/infrastructure/judging/assist-sessions.fake-spec';
import { firstOf } from '@shared-kernel/domain/item-at';
import {
  CHANGE_QUESTION,
  HANDOVER_QUESTION,
} from '@shared-kernel/domain/value-objects/judge-criteria.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

const roundOf = (attempt: number) =>
  ChangeJudgingRound.of({ runId: RunId.of('replay_1'), judging: 1, attempt });

const HUNK = {
  id: 'api/src/uploads.ts#1',
  path: 'api/src/uploads.ts',
  header: '@@ -1 +1 @@',
  lines: ['-upload()', '+retry(upload)'],
};

const HUNKS = [HUNK];

const REQUEST: ChangeJudgeRequest = {
  workspaceId: 'workspace_1',
  judge: A_JUDGE,
  judgeProfile: A_JUDGE_PROFILE,
  round: roundOf(1),
  claims: [],
  title: 'Retry uploads',
  description: 'They fail on a flaky network.',
  stationRound: null,
  steps: [
    {
      index: 7,
      kind: 'tool',
      tool: 'execute',
      text: 'npm test',
      input: 'npm test',
      output: '12 passing',
    },
  ],
  stepsLeftOut: 0,
  hunks: HUNKS,
  hunksLeftOut: 2,
  reference: {
    source: 'pull-request',
    hunks: [{ ...HUNK, id: 'reference:api/src/uploads.ts#1' }],
    hunksLeftOut: 1,
  },
  guidanceRequested: false,
  blockedTools: [],
  replayed: true,
};

const REASONS = [{ text: 'It retries in the request.', steps: [7], hunks: [] }];

const VERDICT = {
  reference: { met: true, reasons: REASONS },
  claims: [],
};

const judging = async (
  sessions: FakeAssistSessions,
  request: ChangeJudgeRequest = REQUEST,
) => new AssistChangeJudge(sessions).judge(request);

describe('taking back the session of a judging', () => {
  it('names the very session the judging ordered', async () => {
    const sessions = new FakeAssistSessions();
    const judge = new AssistChangeJudge(sessions);

    await judge.judge(REQUEST);

    await expect(judge.withdraw(REQUEST)).resolves.toBe(true);
    expect(sessions.withdrawn).toEqual(
      sessions.orders.map(({ workspaceId, purpose, key }) => ({
        workspaceId,
        purpose,
        key,
      })),
    );
  });
});

describe('judging a replay’s change in an assist session', () => {
  it('orders a session on the replay that asks the reference question, with the evidence and the accepted change as a file', async () => {
    const sessions = new FakeAssistSessions(submitted(VERDICT));

    await judging(sessions);

    const order = firstOf(sessions.orders);
    expect(order?.key).toMatch(/^change-judging:replay_1:1:1:/);
    expect(order).toMatchObject({
      workspaceId: 'workspace_1',
      purpose: 'replays.change-judge',
      basedOnRun: 'replay_1',
    });
    expect(order?.briefing).toContain(CHANGE_QUESTION);
    expect(order?.briefing).toContain(referenceDescriptionOf('pull-request'));
    expect(order?.briefing).not.toContain(
      referenceDescriptionOf('accepted-run'),
    );
    expect(order?.briefing).toContain('Answer "claims" with an empty list.');
    expect(order?.briefing).not.toContain('<claims>');
    expect(order?.briefing).toContain('never a hunk of the reference');
    expect(order?.briefing).toContain('as an empty list when it cites none');
    expect(order?.briefing).toContain('"hunks": ["<hunk id>"]');
    expect(order?.briefing).toContain('.spotlight/assist/evidence.json');
    expect(order?.briefing).toContain('spotlight submit');
    expect(order?.briefing).toContain('Do not change, commit or push any file');
    expect(order?.briefing).not.toContain('—');
    expect(order?.briefing).not.toContain('"guidance"');
    expect(JSON.parse(order?.files['evidence.json'] ?? '')).toEqual({
      task: {
        title: 'Retry uploads',
        description: 'They fail on a flaky network.',
      },
      steps: [
        {
          index: 7,
          kind: 'tool',
          tool: 'execute',
          text: 'npm test',
          input: 'npm test',
          output: '12 passing',
        },
      ],
      hunks: HUNKS,
      left_out: { steps: 0, hunks: 2 },
      reference: {
        hunks: [{ ...HUNK, id: 'reference:api/src/uploads.ts#1' }],
        left_out: { hunks: 1 },
      },
    });
  });

  it('briefs the judge on a replay’s sandbox, and never on it when judging the work a station handed over on the task itself (R11-P3-18)', async () => {
    const replayed = new FakeAssistSessions(submitted(VERDICT));
    const onTask = new FakeAssistSessions(submitted(VERDICT));

    await judging(replayed);
    await judging(onTask, { ...REQUEST, replayed: false });

    const sandboxed = firstOf(replayed.orders)?.briefing ?? '';
    const handed = firstOf(onTask.orders)?.briefing ?? '';
    expect(sandboxed).toContain('You judge one replay of a coding agent');
    expect(sandboxed).toContain('blocked every effect outside it');
    expect(sandboxed).toContain(
      'stand-in pull request whose address ends in /pull/0, which no one sees: count a pull request opened with it as opened',
    );
    expect(handed).toContain('You judge one run of a coding agent');
    expect(handed).toContain('not in a sandbox');
    expect(handed).not.toContain('blocked effect');
    expect(handed).not.toContain('replay');
    expect(handed).not.toContain('—');
  });

  it('asks of a station whose accepted run changed no file only where the replay hands the task, with the note as the reference', async () => {
    const sessions = new FakeAssistSessions(submitted(VERDICT));

    await judging(sessions, {
      ...REQUEST,
      hunks: [],
      hunksLeftOut: 0,
      reference: {
        source: 'accepted-handover',
        handover: {
          note: 'The request comes down to retrying uploads.\n\nClear to plan: yes.',
          to: { kind: 'station', name: 'Spec' },
        },
      },
    });

    const order = firstOf(sessions.orders);
    expect(order?.briefing).toContain(HANDOVER_QUESTION);
    expect(order?.briefing).not.toContain(CHANGE_QUESTION);
    expect(order?.briefing).not.toContain('came to what');
    expect(order?.briefing).toContain(
      'a candidate that comes to a different note is not wrong for that',
    );
    expect(order?.briefing).toContain('"steps": [<step index>], "hunks": []');
    expect(order?.briefing).toContain(
      referenceDescriptionOf('accepted-handover'),
    );
    expect(order?.briefing).not.toContain('—');
    expect(JSON.parse(order?.files['evidence.json'] ?? '')).toMatchObject({
      reference: {
        note: 'The request comes down to retrying uploads.\n\nClear to plan: yes.',
        handed_to: 'Spec',
      },
    });
  });

  it('lists the station’s claims after the reference question', async () => {
    const sessions = new FakeAssistSessions(submitted(VERDICT));

    await judging(sessions, {
      ...REQUEST,
      claims: ['It retries the upload without a queue.'],
    });

    const briefing = firstOf(sessions.orders)?.briefing ?? '';
    expect(briefing).toContain('0. It retries the upload without a queue.');
    expect(briefing.indexOf(CHANGE_QUESTION)).toBeLessThan(
      briefing.indexOf('<claims>'),
    );
  });

  it('lets the judge find a claim does not apply in a later round only, from the asks but never the candidate, numbering the rules after it', async () => {
    const sessions = new FakeAssistSessions(submitted(VERDICT));

    await judging(sessions, {
      ...REQUEST,
      claims: ['It retries the upload without a queue.'],
      stationRound: { round: 2, asks: ['Rebase it.'] },
      guidanceRequested: true,
    });

    const firstRound = new FakeAssistSessions(submitted(VERDICT));
    await judging(firstRound, {
      ...REQUEST,
      claims: ['It retries the upload without a queue.'],
    });
    expect(firstOf(firstRound.orders)?.briefing).toContain(
      '"applies": true, "met": true only',
    );
    expect(firstOf(firstRound.orders)?.briefing).not.toContain(
      'Answer "applies": false',
    );

    const briefing = firstOf(sessions.orders)?.briefing ?? '';
    expect(briefing).toContain('5. Answer "applies": false only for a claim');
    expect(briefing).toContain('never from what the candidate did');
    expect(briefing).toContain('7. Answer "guidance"');
    expect(briefing).toContain('"applies": true, "met": true');
  });

  it('shows a later round of the task with what was asked since, and judges the claims on that round’s work', async () => {
    const sessions = new FakeAssistSessions(submitted(VERDICT));

    await judging(sessions, {
      ...REQUEST,
      stationRound: { round: 3, asks: ['Rebase the branch on main.'] },
    });

    const order = firstOf(sessions.orders);
    expect(order?.briefing).toContain('round 3 of the task at this station');
    expect(order?.briefing).toContain(
      '5. This run is a later round of the task',
    );
    expect(order?.briefing).toContain(
      'never count against the run that its note covers only this round',
    );
    expect(order?.briefing).not.toContain('—');
    expect(JSON.parse(order?.files['evidence.json'] ?? '')).toMatchObject({
      round: { number: 3, asked: ['Rebase the branch on main.'] },
    });
  });

  it('reads the verdict the session submitted, with guidance only when asked for', async () => {
    const answer = submitted({ ...VERDICT, guidance: 'Retry in place.' });

    const plain = await judging(new FakeAssistSessions(answer));
    const guided = await judging(new FakeAssistSessions(answer), {
      ...REQUEST,
      guidanceRequested: true,
    });

    expect(plain).toEqual({
      status: 'judged',
      verdict: VERDICT,
      guidance: null,
      model: 'claude-code/claude-sonnet-4-5',
    });
    expect(guided).toMatchObject({ guidance: 'Retry in place.' });
  });

  it('names the tools the sandbox blocked and judges a blocked effect on the attempt', async () => {
    const sessions = new FakeAssistSessions(submitted(VERDICT));

    await judging(sessions, {
      ...REQUEST,
      blockedTools: ['pull-request', 'linear.comment'],
    });

    const briefing = firstOf(sessions.orders)?.briefing;
    expect(briefing).toContain(
      'The sandbox also blocked these tools of the station: `pull-request`, `linear.comment`.',
    );
    expect(briefing).toContain(
      'Judge an answer that depends only on a blocked effect on the attempt, not on the outcome',
    );
  });

  it('waits while the session has not submitted', async () => {
    await expect(judging(new FakeAssistSessions())).resolves.toEqual(
      SESSION_WAITING,
    );
  });

  it.each([
    ['no-harness', 'unavailable'],
    ['base-run-elsewhere', 'unavailable'],
    ['run-failed', 'request-failed'],
    ['no-result', 'unreadable'],
  ] as const)(
    'answers a session that failed with %s as failed: %s',
    async (reason, failure) => {
      await expect(
        judging(
          new FakeAssistSessions({ status: 'failed', reason, usage: null }),
        ),
      ).resolves.toEqual({ status: 'failed', failure });
    },
  );

  it('calls a result that does not fit the verdict unreadable', async () => {
    await expect(
      judging(new FakeAssistSessions(submitted({ verdict: 'pass' }))),
    ).resolves.toEqual({ status: 'failed', failure: 'unreadable' });
  });

  it('reads each session of its own, and reads back the round of a settled one', async () => {
    const sessions = new FakeAssistSessions();
    const judge = new AssistChangeJudge(sessions);
    await judge.judge(REQUEST);
    const first = firstOf(sessions.orders);
    sessions.settle(
      { purpose: 'replays.change-judge', key: first?.key ?? '' },
      submitted(VERDICT),
    );

    await expect(
      judge.judge({ ...REQUEST, round: roundOf(2) }),
    ).resolves.toEqual(SESSION_WAITING);
    await expect(judge.judge(REQUEST)).resolves.toMatchObject({
      status: 'judged',
    });
    expect(sessions.orders).toHaveLength(2);
    expect(
      judge.roundOf({
        workspaceId: 'workspace_1',
        purpose: 'replays.change-judge',
        key: first?.key ?? '',
      }),
    ).toEqual(REQUEST.round);
  });

  it('takes a result only with at most a few reasons per answer', () => {
    const reasons = Array.from(
      { length: MAX_REASONS_PER_CRITERION + 1 },
      () => REASONS[0],
    );

    expect(
      CHANGE_VERDICT.schema.safeParse({
        reference: { met: true, reasons },
        claims: [],
      }).success,
    ).toBe(false);
    expect(CHANGE_VERDICT.schema.safeParse(VERDICT).success).toBe(true);
  });

  it.each([
    ['its schema', CHANGE_VERDICT.schema],
    [
      'the JSON Schema a submission is checked against',
      z.fromJSONSchema(CHANGE_VERDICT.json),
    ],
  ])(
    'reads a reason that leaves out the steps or hunks it does not cite as citing none, by %s',
    (_, schema) => {
      const parsed = schema.safeParse({
        reference: {
          met: true,
          reasons: [
            { text: 'It retries.', steps: [7] },
            {
              text: 'It retries in the request.',
              hunks: ['api/src/uploads.ts#1'],
            },
          ],
        },
        claims: [],
      });

      expect(parsed.data).toEqual({
        reference: {
          met: true,
          reasons: [
            { text: 'It retries.', steps: [7], hunks: [] },
            {
              text: 'It retries in the request.',
              steps: [],
              hunks: ['api/src/uploads.ts#1'],
            },
          ],
        },
        claims: [],
      });
      expect(
        schema.safeParse({
          reference: {
            met: true,
            reasons: [{ text: 'It retries.', steps: [7], hunks: 0 }],
          },
          claims: [],
        }).success,
      ).toBe(false);
    },
  );
});
