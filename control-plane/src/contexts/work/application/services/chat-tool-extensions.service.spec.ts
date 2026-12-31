import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { ChatToolExtensionContext } from '@work/application/ports/chat-tool-extensions.port';
import { ChatToolExtensions } from '@work/application/services/chat-tool-extensions.service';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { ChatSetup } from '@work/domain/value-objects/chat-setup.vo';
import { ChatTitle } from '@work/domain/value-objects/chat-title.vo';
import { ChatWakeUp } from '@work/domain/value-objects/chat-wake-up.vo';
import { HarnessSession } from '@work/domain/value-objects/harness-session.vo';
import { MessagePosition } from '@work/domain/value-objects/message-position.vo';
import { ToolInputs } from '@work/domain/value-objects/tool-inputs.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-31T08:00:00Z');

const ADA = UserId.of('user_ada');

const BOB = UserId.of('user_bob');

const SETUP = ChatSetup.of({
  harness: HarnessId.of('dev'),
  model: null,
  effort: null,
  repositories: [],
});

const ENDED = {
  session: HarnessSession.of('session_1'),
  claimedBy: null,
  lastWordsAt: null,
  endedAt: NOW,
};

describe('ChatToolExtensions', () => {
  it('acts for nobody when a person joined a run that woke by itself', () => {
    const woken = Chat.openMain({
      workspaceId: WorkspaceId.of('workspace_1'),
      teamId: TeamId.of('team_1'),
      agent: AgentId.of('agent_1'),
      title: ChatTitle.of('Juno'),
      now: NOW,
      newId: () => 'chat_1',
    })
      .assignRun(RunId.of('run_hello'), NOW, SETUP)
      .runEnded(RunId.of('run_hello'), ENDED)
      .chat.woken(
        ChatWakeUp.of({
          reference: 'wake_1',
          trust: 'internal',
          causes: [
            {
              kind: 'routine',
              subject: 'Check main',
              instruction: null,
              late: false,
              happened: null,
            },
          ],
        }),
        NOW,
      )
      .assignRun(RunId.of('run_woken'), NOW, SETUP)
      .addMessage({ by: ADA, body: ChatMessageBody.of('Look'), at: NOW });
    const joined = woken.acknowledgeUpTo(
      RunId.of('run_woken'),
      MessagePosition.of(2),
      NOW,
    );
    const replaced = joined
      .runEnded(RunId.of('run_woken'), ENDED)
      .chat.addMessage({ by: BOB, body: ChatMessageBody.of('Go on'), at: NOW })
      .assignRun(RunId.of('run_next'), NOW, SETUP);

    expect(joined.requesterOf(RunId.of('run_woken'))).toBeNull();
    expect(replaced.askerOf(RunId.of('run_woken'))).toEqual(ADA);
    expect(replaced.requesterOf(RunId.of('run_woken'))).toBeNull();
  });

  it('acts for the run that calls, also after another one took its place', async () => {
    const chat = Chat.openMain({
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of('team_1'),
      agent: AgentId.of('agent_juno'),
      title: ChatTitle.of('Juno'),
      now: NOW,
      newId: () => 'chat_1',
    })
      .assignRun(RunId.of('run_hello'), NOW, SETUP)
      .runEnded(RunId.of('run_hello'), ENDED)
      .chat.addMessage({ by: ADA, body: ChatMessageBody.of('Look'), at: NOW })
      .assignRun(RunId.of('run_before'), NOW, SETUP)
      .runEnded(RunId.of('run_before'), ENDED)
      .chat.addMessage({ by: BOB, body: ChatMessageBody.of('Go on'), at: NOW })
      .assignRun(RunId.of('run_next'), NOW, SETUP);
    const called: ChatToolExtensionContext[] = [];
    const extensions = new ChatToolExtensions(
      partial<ChatRepository>({ find: async () => chat }),
    );

    extensions.register({
      declaration: { tool: 'note', description: 'Notes', inputs: [] },
      offerFor: async () => ({ offered: true, briefing: null }),
      call: async (context) => {
        called.push(context);

        return null;
      },
    });

    await extensions
      .resolve(Tool.of('note'), {
        kind: 'chat',
        runId: RunId.of('run_before'),
        workspaceId: chat.workspaceId,
        chatId: chat.id,
        teamId: chat.teamId,
        requester: null,
        approver: null,
      })
      ?.call(ToolInputs.of({}));

    expect(
      called.map(({ runId, requester }) => ({ runId, requester })),
    ).toEqual([{ runId: 'run_before', requester: ADA.value }]);
  });
});
