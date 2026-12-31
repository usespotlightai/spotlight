import type { RunEndedIntegrationEvent } from '@shared-kernel/application/integration-events/run-ended.integration-event';
import { firstOf } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { ChatOutcomes } from '@work/application/events/handlers/chat-outcomes.handler';
import type { RunJournalReaderPort } from '@work/application/ports/run-journal-reader.port';
import {
  requestedBy,
  runEnded,
  runExhausted,
  runFailed,
  runUnprovisioned,
} from '@work/application/ports/runs.fake-spec';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import { ChatRunEnded } from '@work/domain/events/chat-run-ended.event';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { HarnessSession } from '@work/domain/value-objects/harness-session.vo';
import { MessagePosition } from '@work/domain/value-objects/message-position.vo';
import { ProposalPlacement } from '@work/domain/value-objects/proposal-placement.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-09-14T09:00:00.000Z');

const LATER = new Date('2026-09-14T09:05:00.000Z');

const IN_CHAT = requestedBy.chat('chat_1');

const working = () =>
  Chat.start({
    agent: AgentId.of('agent_juno'),
    lines: [],
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    startedBy: UserId.of('user_1'),
    harness: HarnessId.of('claude-code'),
    body: ChatMessageBody.of('Plan the retries.'),
    now: NOW,
    newId: () => 'chat_1',
  }).assignRun(RunId.of('run_1'), NOW);

const handedAgain = () =>
  working()
    .runEnded(RunId.of('run_1'), {
      session: HarnessSession.of('session_1'),
      claimedBy: RunnerId.of('runner_1'),
      lastWordsAt: null,
      endedAt: NOW,
    })
    .chat.addMessage({
      by: UserId.of('user_1'),
      body: ChatMessageBody.of('Split it.'),
      at: NOW,
    })
    .assignRun(RunId.of('run_2'), NOW);

const completed = (part: Partial<RunEndedIntegrationEvent> = {}) =>
  runEnded({
    requester: IN_CHAT,
    claimedBy: 'runner_1',
    session: 'session_1',
    ...part,
  });

const outcomesOf = (chat: Chat | null, lastWordsAt: Date | null = null) => {
  const save = vi.fn(async (_saved: Chat) => undefined);
  const takenUp = vi.fn(async (taken: Chat) =>
    taken.assignRun(RunId.of('run_2'), NOW),
  );
  const lastWordsReceivedAt = vi.fn(async (_runId: RunId) => lastWordsAt);
  const outcomes = new ChatOutcomes(
    partial<ChatRepository>({
      find: vi.fn(async () => chat),
      save,
    }),
    { takenUp },
    partial<RunJournalReaderPort>({ lastWordsReceivedAt }),
    { finished: async (each) => each },
    { toldOfLate: async (each) => each },
  );

  return { outcomes, save, takenUp, lastWordsReceivedAt };
};

describe('ChatOutcomes', () => {
  it('does not look for when the agent last wrote while the chat is not resolved', async () => {
    const { outcomes, lastWordsReceivedAt } = outcomesOf(working());

    await outcomes.onRunEnded(completed());

    expect(lastWordsReceivedAt).not.toHaveBeenCalled();
  });

  it('releases the run and keeps the session for the next one', async () => {
    const { outcomes, save, takenUp } = outcomesOf(working());

    await outcomes.onRunEnded(completed());

    const saved = firstOf(save.mock.calls)?.[0];
    expect(saved?.running).toBe(false);
    expect(saved?.session?.value).toBe('session_1');
    expect(saved?.claimedBy?.value).toBe('runner_1');
    expect(takenUp).not.toHaveBeenCalled();
  });

  it('takes up again the messages sent after the agent last got one', async () => {
    const withMessage = working().addMessage({
      by: UserId.of('user_1'),
      body: ChatMessageBody.of('And one more thing.'),
      at: NOW,
    });
    const { outcomes, save, takenUp } = outcomesOf(withMessage);

    await outcomes.onRunEnded(completed());

    expect(takenUp).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0]?.[0].currentRunId?.value).toBe('run_2');
  });

  it('takes up the messages the agent did not get when the person stopped it', async () => {
    const withMessage = working().addMessage({
      by: UserId.of('user_1'),
      body: ChatMessageBody.of('Look at the task briefing instead.'),
      at: NOW,
    });
    const { outcomes, save, takenUp } = outcomesOf(withMessage);

    await outcomes.onRunEnded(completed({ stopped: true, handsOver: false }));

    expect(takenUp).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0]?.[0].currentRunId?.value).toBe('run_2');
  });

  it.each(['session_1', null])(
    'says that a person stopped it, and of no other end (session: %s)',
    async (session) => {
      const saysStopped = async (stopped: boolean) => {
        const { outcomes, save } = outcomesOf(working());

        await outcomes.onRunEnded(completed({ stopped, session }));

        return firstOf(save.mock.calls)?.[0]
          .pullEvents()
          .flatMap((each) =>
            each instanceof ChatRunEnded ? [each.stopped] : [],
          );
      };

      expect(await saysStopped(true)).toEqual([true]);
      expect(await saysStopped(false)).toEqual([false]);
    },
  );

  it('waits for the person when the agent was stopped with nothing left to take', async () => {
    const { outcomes, takenUp } = outcomesOf(working());

    await outcomes.onRunEnded(completed({ stopped: true, handsOver: false }));

    expect(takenUp).not.toHaveBeenCalled();
  });

  it.each([
    [
      'a run that never started',
      runUnprovisioned({ runId: 'run_2', requester: IN_CHAT }),
    ],
    [
      'a run whose runner failed before briefing it',
      runFailed({
        runId: 'run_2',
        requester: IN_CHAT,
        exitCode: -1,
        message: 'checkout failed',
        claimedBy: 'runner_1',
      }),
    ],
  ])(
    'unacknowledges what %s acknowledged, and waits for the person',
    async (_, ended) => {
      const { outcomes, save, takenUp } = outcomesOf(handedAgain());

      await outcomes.onRunEnded(ended);

      const saved = firstOf(save.mock.calls)?.[0];
      expect(saved?.running).toBe(false);
      expect(saved?.session?.value).toBe('session_1');
      expect(saved?.unacknowledged.map((each) => each.position.value)).toEqual([
        1,
      ]);
      expect(takenUp).not.toHaveBeenCalled();
    },
  );

  describe('when the proposed task was created before the run ended', () => {
    const position = MessagePosition.of(1);
    const resolved = () =>
      working()
        .propose({
          runId: RunId.of('run_1'),
          placement: ProposalPlacement.of({
            lineId: LineId.of('line_1'),
            stationId: StationId.of('station_1'),
          }),
          title: TaskTitle.of('Back off exponentially'),
          description: null,
          base: null,
          at: NOW,
        })
        .accept(position, UserId.of('user_1'), LATER)
        .proposalBecame(position, TaskId.of('task_1'), LATER);

    it('keeps the chat resolved when the agent last wrote before that', async () => {
      const { outcomes, save, lastWordsReceivedAt } = outcomesOf(
        resolved(),
        NOW,
      );

      await outcomes.onRunEnded(completed());

      expect(lastWordsReceivedAt).toHaveBeenCalledWith(RunId.of('run_1'));
      expect(save.mock.calls[0]?.[0].resolvedAt).toEqual(LATER);
    });

    it('opens the chat again, as of the run end, when the agent wrote after that', async () => {
      const { outcomes, save } = outcomesOf(
        resolved(),
        new Date('2026-09-14T09:06:00.000Z'),
      );

      await outcomes.onRunEnded(
        completed({ endedAt: '2026-09-14T09:07:00.000Z' }),
      );

      const saved = firstOf(save.mock.calls)?.[0];
      expect(saved?.resolvedAt).toBeNull();
      expect(saved?.reopenedAt).toEqual(new Date('2026-09-14T09:07:00.000Z'));
    });
  });

  it('ignores a run the chat has already moved past', async () => {
    const { outcomes, save } = outcomesOf(working());

    await outcomes.onRunEnded(completed({ runId: 'run_0' }));

    expect(save).not.toHaveBeenCalled();
  });

  it('ignores a run that works a task', async () => {
    const { outcomes, save } = outcomesOf(working());

    await outcomes.onRunEnded(
      completed({ requester: requestedBy.task('task_1', 0) }),
    );

    expect(save).not.toHaveBeenCalled();
  });

  it('releases a run no runner finished, and unacknowledges what it acknowledged', async () => {
    const { outcomes, save, takenUp } = outcomesOf(handedAgain());

    await outcomes.onRunEnded(
      runExhausted({ runId: 'run_2', requester: IN_CHAT }),
    );

    const saved = firstOf(save.mock.calls)?.[0];
    expect(saved?.running).toBe(false);
    expect(saved?.unacknowledged.map((each) => each.position.value)).toEqual([
      1,
    ]);
    expect(takenUp).not.toHaveBeenCalled();
  });

  describe('when the run fails', () => {
    const failuresIn = (saved: Chat | undefined) =>
      saved?.messages
        .filter((each) => each.kind === 'failed')
        .map((each) => ({
          body: each.body.value,
          runId: each.runId?.value,
          at: each.at,
        }));

    it('records the reason the run gave, as of the run end', async () => {
      const { outcomes, save } = outcomesOf(working());

      await outcomes.onRunEnded(
        runFailed({
          requester: IN_CHAT,
          session: 'session_1',
          message: "Internal error: You've hit your weekly limit",
          endedAt: '2026-09-14T09:07:00.000Z',
        }),
      );

      expect(failuresIn(firstOf(save.mock.calls)?.[0])).toEqual([
        {
          body: "Internal error: You've hit your weekly limit",
          runId: 'run_1',
          at: new Date('2026-09-14T09:07:00.000Z'),
        },
      ]);
    });

    it('says in one sentence that the usage limit kept stopping it, not the harness’s words (R11-P3-4)', async () => {
      const { outcomes, save } = outcomesOf(working());

      await outcomes.onRunEnded(
        runFailed({
          requester: IN_CHAT,
          session: 'session_1',
          failure: 'usage-limited',
          message: "Internal error: You've hit your 5-hour limit",
          endedAt: '2026-09-14T09:07:00.000Z',
        }),
      );

      expect(failuresIn(firstOf(save.mock.calls)?.[0])).toEqual([
        {
          body: 'The usage limit kept stopping the run; send it again later.',
          runId: 'run_1',
          at: new Date('2026-09-14T09:07:00.000Z'),
        },
      ]);
    });

    it('records the exit code of a run that gave no reason', async () => {
      const { outcomes, save } = outcomesOf(working());

      await outcomes.onRunEnded(
        runFailed({ requester: IN_CHAT, exitCode: 2, message: null }),
      );

      expect(
        failuresIn(firstOf(save.mock.calls)?.[0])?.map((each) => each.body),
      ).toEqual(['Exit code: 2']);
    });

    it('records the failure of a run that ended without a session', async () => {
      const { outcomes, save } = outcomesOf(handedAgain());

      await outcomes.onRunEnded(
        runFailed({
          runId: 'run_2',
          requester: IN_CHAT,
          message: 'checkout failed',
          endedAt: '2026-09-14T09:07:00.000Z',
        }),
      );

      expect(failuresIn(firstOf(save.mock.calls)?.[0])).toEqual([
        {
          body: 'checkout failed',
          runId: 'run_2',
          at: new Date('2026-09-14T09:07:00.000Z'),
        },
      ]);
    });

    it('records the attempts of a run no runner finished', async () => {
      const { outcomes, save } = outcomesOf(handedAgain());

      await outcomes.onRunEnded(
        runExhausted({
          runId: 'run_2',
          requester: IN_CHAT,
          failure: 'runner-lost',
        }),
      );

      expect(
        failuresIn(firstOf(save.mock.calls)?.[0])?.map((each) => each.body),
      ).toEqual(['The run did not finish after 3 attempts.']);
    });

    it('records nothing when a person stopped the run', async () => {
      const { outcomes, save } = outcomesOf(working());

      await outcomes.onRunEnded(
        completed({
          stopped: true,
          handsOver: false,
          failure: 'cancelled',
          message: 'A person stopped the run.',
        }),
      );

      expect(failuresIn(firstOf(save.mock.calls)?.[0])).toEqual([]);
    });

    it('records nothing for a run that ended well', async () => {
      const { outcomes, save } = outcomesOf(working());

      await outcomes.onRunEnded(completed());

      expect(failuresIn(firstOf(save.mock.calls)?.[0])).toEqual([]);
    });
  });
});
