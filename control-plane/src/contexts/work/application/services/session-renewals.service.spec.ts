import type { NotebooksPort } from '@agents/application/ports/notebooks.port';
import type { RunJournalReadingsPort } from '@runs/application/ports/run-journal-readings.port';
import type { RunUsageRecordedIntegrationEvent } from '@shared-kernel/application/integration-events/run-usage-recorded.integration-event';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { RunJournalReaderPort } from '@work/application/ports/run-journal-reader.port';
import type { DispatchChat } from '@work/application/services/dispatch-chat.service';
import type { NamedAgents } from '@work/application/services/named-agents.service';
import { SessionRenewals } from '@work/application/services/session-renewals.service';
import { WorkRequesters } from '@work/application/services/work-requesters';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { ChatSetup } from '@work/domain/value-objects/chat-setup.vo';
import { ChatTitle } from '@work/domain/value-objects/chat-title.vo';
import { HarnessSession } from '@work/domain/value-objects/harness-session.vo';
import { SessionSize } from '@work/domain/value-objects/session-size.vo';
import { describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-12-27T09:00:00.000Z');
const RUN = RunId.of('run_1');
const TEAM = TeamId.of('team_1');
const setup = ChatSetup.of({
  harness: HarnessId.of('claude-code'),
  model: null,
  effort: null,
  repositories: [],
});

const idle = () =>
  Chat.openMain({
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TEAM,
    agent: AgentId.of('agent_juno'),
    title: ChatTitle.of('Juno'),
    now: NOW,
    newId: () => 'chat_1',
  })
    .assignRun(RUN, NOW, setup)
    .runEnded(RUN, {
      session: HarnessSession.of('session_1'),
      claimedBy: null,
      lastWordsAt: null,
      endedAt: NOW,
    }).chat;

const renewalsOf = (
  chat: Chat,
  over: {
    summary?: string | null;
    active?: boolean;
    page?: (after: ChatId | null) => readonly ChatId[];
  } = {},
) => {
  const save = vi.fn(async (_saved: Chat) => undefined);
  const renewed = vi.fn(async (each: Chat) =>
    each.summarize(RunId.of('run_2'), 'quiet'),
  );
  const renewedUnlessQuiet = vi.fn(async (each: Chat) => each);
  const warn = vi.fn();
  const renewals = new SessionRenewals(
    partial<ChatRepository>({
      find: async () => chat,
      quietSince: async (_at, _limit, after) => over.page?.(after) ?? [chat.id],
      save,
    }),
    partial<DispatchChat>({ renewed, renewedUnlessQuiet }),
    partial<NamedAgents>({
      setupFor: async () => setup,
      worksByItself: async () => over.active ?? true,
    }),
    partial<NotebooksPort>({
      current: async () => ({ revision: 4, body: 'Notes' }),
    }),
    partial<RunJournalReaderPort>({ attemptsOfRun: async () => [] }),
    partial<RunJournalReadingsPort>({
      lastWordsIn: () => over.summary ?? null,
    }),
    { inTransaction: (work) => work() },
    { now: () => NOW, sleep: async () => {} },
    { debug: vi.fn(), info: vi.fn(), warn, error: vi.fn() },
  );

  return { renewals, save, renewed, renewedUnlessQuiet, warn };
};

const used = (usage: Partial<RunUsageRecordedIntegrationEvent['usage']>) =>
  partial<RunUsageRecordedIntegrationEvent>({
    runId: RUN.value,
    requester: WorkRequesters.chat(idle().id, TEAM),
    usage: partial<RunUsageRecordedIntegrationEvent['usage']>(usage),
  });

describe('SessionRenewals', () => {
  it('keeps the last words of the run as the summary, with the notebook of that time', async () => {
    const chat = idle().summarize(RunId.of('run_2'), 'size');
    const { renewals } = renewalsOf(chat, { summary: 'So far' });

    const next = await renewals.finished(chat, RunId.of('run_2'), NOW);

    expect(next.lastRenewal).toMatchObject({
      summary: 'So far',
      notebookRevision: 4,
    });
  });

  it('goes on, and says so in the log, when the run wrote no summary', async () => {
    const chat = idle().summarize(RunId.of('run_2'), 'size');
    const { renewals, warn } = renewalsOf(chat);

    const next = await renewals.finished(chat, RunId.of('run_2'), NOW);

    expect(next.running).toBe(false);
    expect(next.session).toBeNull();
    expect(warn).toHaveBeenCalledOnce();
  });

  it.each([
    [
      'its context',
      { contextTokens: 90_000, contextOverflowed: false },
      90_000,
    ],
    [
      'a full window after an overflow',
      { contextTokens: 5, contextOverflowed: true },
      200_000,
    ],
  ])('records %s as the size of the session', async (_what, usage, tokens) => {
    const { renewals, save } = renewalsOf(idle());

    await renewals.onUsage(
      used({ known: true, contextWindow: 200_000, ...usage }),
    );

    expect(save.mock.calls[0]?.[0].sessionSize).toEqual(
      SessionSize.of(tokens, 200_000),
    );
  });

  it('records nothing for a run that did not say what it used', async () => {
    const { renewals, save } = renewalsOf(idle());

    await renewals.onUsage(used({ known: false }));

    expect(save).not.toHaveBeenCalled();
  });

  it('renews a quiet session only for an agent that starts work by itself', async () => {
    const active = renewalsOf(idle());
    const paused = renewalsOf(idle(), { active: false });

    await active.renewals.renewQuiet();
    await paused.renewals.renewQuiet();

    expect(active.save.mock.calls[0]?.[0].purpose).toBe('summarizing');
    expect(paused.save).not.toHaveBeenCalled();
  });

  it('looks past the chats of paused agents', async () => {
    const pages: (string | null)[] = [];
    const { renewals } = renewalsOf(idle(), {
      active: false,
      page: (after) => {
        pages.push(after?.value ?? null);

        return pages.length > 1
          ? []
          : Array.from({ length: 20 }, (_, at) => ChatId.of(`chat_${at}`));
      },
    });

    await renewals.renewQuiet();

    expect(pages).toEqual([null, 'chat_19']);
  });
});
