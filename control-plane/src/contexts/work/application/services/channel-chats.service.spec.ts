import type { MemberDirectoryPort } from '@identity/application/ports/member-directory.port';
import type {
  HarnessCatalogueEntry,
  HarnessLaunchPort,
} from '@runs/application/ports/harness-launch.port';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { Happening } from '@shared-kernel/domain/value-objects/happening.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerImage } from '@shared-kernel/domain/value-objects/runner-image.vo';
import { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { ReceivedHappening } from '@work/application/mappers/happened.mapper';
import type { ChannelNoticesPort } from '@work/application/ports/channel-notices.port';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import { ChannelReplies } from '@work/application/rendering/channel-replies';
import {
  type ChannelAnswer,
  ChannelChats,
} from '@work/application/services/channel-chats.service';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import { Anchor } from '@work/domain/value-objects/anchor.vo';
import { Attachment } from '@work/domain/value-objects/attachment.vo';
import { ChatMark } from '@work/domain/value-objects/chat-mark.vo';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { CorrelationKeys } from '@work/domain/value-objects/correlation-keys.vo';
import { HarnessSession } from '@work/domain/value-objects/harness-session.vo';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import type { LineRepositories } from '@work/domain/value-objects/line-repositories.vo';
import { Mark } from '@work/domain/value-objects/mark.vo';
import { ProposalPlacement } from '@work/domain/value-objects/proposal-placement.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-11-01T09:00:00.000Z');
const WORKSPACE = WorkspaceId.of('ws_1');
const TEAM = TeamId.of('team_1');
const ADA = UserId.of('user_ada');
const GRACE = UserId.of('user_grace');

const THREAD = Mark.of('slack.thread', 'C1:1700.1');

const threadKeys = (): CorrelationKeys => {
  const keys = CorrelationKeys.of({ marks: [THREAD] });

  if (!keys) {
    throw new Error('expected correlation keys for the thread');
  }

  return keys;
};
const CHANNEL = Mark.of('slack.channel', 'C1');
const MARKS = [ChatMark.finding(THREAD), ChatMark.ambient(CHANNEL)];

const mentioned = (
  said: string,
  { email = 'ada@example.com', harness = null as string | null } = {},
): ReceivedHappening & { chat: NonNullable<ReceivedHappening['chat']> } => ({
  payload: {
    happening: Happening.of('slack.app_mention'),
    summary: 'Mentioned Spotlight in Slack.',
    answers: false,
    state: 'raised',
  },
  correlationKeys: threadKeys(),
  anchor: said ? Anchor.of({ body: said }) : null,
  authorEmail: null,
  ourOwn: false,
  opens: null,
  chat: { email, harness, marks: MARKS },
  continuesChat: false,
  attachments: [],
});

const replied = (
  said: string,
  { email = 'ada@example.com' }: { readonly email?: string | null } = {},
): ReceivedHappening => ({
  ...mentioned(said),
  payload: {
    happening: Happening.of('slack.message.replied'),
    summary: 'Replied in a Slack thread.',
    answers: true,
    state: 'raised',
  },
  authorEmail: email,
  chat: null,
  continuesChat: true,
});

const startedChat = () =>
  Chat.start({
    lines: [],
    workspaceId: WORKSPACE,
    teamId: TEAM,
    startedBy: ADA,
    harness: HarnessId.of('claude-code'),
    body: ChatMessageBody.fromInput('Why do retries fail?'),
    marks: MARKS,
    now: NOW,
    newId: () => 'chat_1',
  });

const proposingChat = () =>
  startedChat()
    .assignRun(RunId.of('run_1'), NOW)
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
    .runEnded(RunId.of('run_1'), {
      session: HarnessSession.of('session_1'),
      claimedBy: null,
      lastWordsAt: null,
      endedAt: NOW,
    }).chat;

const channels = ({
  existing = null as Chat | null,
  member = true,
  images = [null, null] as readonly (string | null)[],
  repositories = ['acme/api', 'acme/api'] as readonly string[],
}: {
  existing?: Chat | null;
  member?: boolean;
  images?: readonly (string | null)[];
  repositories?: readonly string[];
} = {}) => {
  const added: Chat[] = [];
  const saved: Chat[] = [];
  const notify = vi.fn(async () => undefined);
  const warn = vi.fn();
  const service = new ChannelChats(
    partial<ChatRepository>({
      findByCorrelation: vi.fn(async () => existing),
      add: vi.fn(async (chat: Chat) => {
        added.push(chat);
      }),
      save: vi.fn(async (chat: Chat) => {
        saved.push(chat);
      }),
    }),
    partial<LineMapsPort>({
      ofTeam: vi.fn(async () =>
        images.map((image, at) => {
          const repository = Repository.of(repositories[at] ?? 'acme/api');

          return partial<LineMap>({
            repositories: partial<LineRepositories>({
              all: [repository],
            }),
            names: (each) => each.equals(repository),
            image: nonEmpty(image) ? RunnerImage.of(image) : null,
            runsIn: RunnerPlacement.anywhere(),
          });
        }),
      ),
    }),
    {
      byEmail: vi.fn(async (_, email: string) =>
        email === 'ada@example.com'
          ? ADA
          : email === 'grace@example.com'
            ? GRACE
            : null,
      ),
    } satisfies MemberDirectoryPort,
    { seesTeam: vi.fn(async () => member) },
    partial<HarnessLaunchPort>({
      catalogue: () => [
        partial<HarnessCatalogueEntry>({ id: 'claude-code' }),
        partial<HarnessCatalogueEntry>({ id: 'codex' }),
      ],
    }),
    HarnessId.of('claude-code'),
    {
      takenUp: vi.fn(async (chat: Chat) => chat),
    },
    { notify } satisfies ChannelNoticesPort,
    partial<ClockPort>({ now: () => NOW }),
    { generate: () => 'chat_1' },
    partial<LoggerPort>({ info: vi.fn(), warn }),
  );

  return { service, added, saved, notify, warn };
};

const refusalOf = (refusal: ChannelAnswer | null) => refusal?.body ?? null;

describe('ChannelChats', () => {
  it('starts a chat for the person on the team, with the repositories of its lines', async () => {
    const { service, added } = channels();

    expect(
      await service.reached(
        WORKSPACE,
        TEAM,
        mentioned('Why do retries fail?'),
        [],
      ),
    ).toBeNull();

    const chat = firstOf(added);
    expect(chat?.startedBy).toEqual(ADA);
    expect(chat?.teamId).toEqual(TEAM);
    expect(chat?.harness).toEqual(HarnessId.of('claude-code'));
    expect(chat?.repositories).toEqual([Repository.of('acme/api')]);
    expect(chat?.marks).toEqual(MARKS);
    expect(chat?.messages[0]?.body.value).toBe('Why do retries fail?');
  });

  it('starts it on the harness the integration names', async () => {
    const { service, added } = channels();

    await service.reached(
      WORKSPACE,
      TEAM,
      mentioned('Why?', { harness: 'codex' }),
      [],
    );

    expect(added[0]?.harness).toEqual(HarnessId.of('codex'));
  });

  it('refuses a person who is not a member, or not on the team', async () => {
    expect(
      refusalOf(
        await channels().service.reached(
          WORKSPACE,
          TEAM,
          mentioned('Why?', { email: 'stranger@example.com' }),
          [],
        ),
      ),
    ).toBe(ChannelReplies.unknownPerson);
    expect(
      refusalOf(
        await channels({ member: false }).service.reached(
          WORKSPACE,
          TEAM,
          mentioned('Why?'),
          [],
        ),
      ),
    ).toBe(ChannelReplies.notInTeam);
  });

  it('refuses a mention with nothing said, or a harness Spotlight does not know', async () => {
    const { service, added } = channels();

    expect(
      refusalOf(await service.reached(WORKSPACE, TEAM, mentioned(''), [])),
    ).toBe(ChannelReplies.nothingSaid);
    expect(
      refusalOf(
        await service.reached(
          WORKSPACE,
          TEAM,
          mentioned('Why?', { harness: 'gemini' }),
          [],
        ),
      ),
    ).toBe(ChannelReplies.unknownHarness('gemini'));
    expect(added).toEqual([]);
  });

  it('starts a chat when the lines run in different images and one works in every repository', async () => {
    const { service, added } = channels({ images: ['node:22', 'python:3'] });

    expect(
      await service.reached(WORKSPACE, TEAM, mentioned('Why?'), []),
    ).toBeNull();
    expect(added).toHaveLength(1);
  });

  it('refuses a team whose lines run in different images and none works in every repository', async () => {
    const { service, added } = channels({
      images: ['node:22', 'python:3'],
      repositories: ['acme/api', 'acme/web'],
    });

    expect(
      refusalOf(await service.reached(WORKSPACE, TEAM, mentioned('Why?'), [])),
    ).toBe(ChannelReplies.mixedImages);
    expect(added).toEqual([]);
  });

  it('refuses a person who is not a member in the thread of a chat', async () => {
    expect(
      refusalOf(
        await channels({ existing: startedChat() }).service.reached(
          WORKSPACE,
          TEAM,
          mentioned('Me too', { email: 'stranger@example.com' }),
          [],
        ),
      ),
    ).toBe(ChannelReplies.unknownPerson);
  });

  it('starts no chat for a word that no team reads', async () => {
    const { service, added } = channels();

    expect(
      await service.reached(WORKSPACE, null, mentioned('Why?'), []),
    ).toBeNull();
    expect(added).toEqual([]);
  });

  it('adds a reply in the thread to the chat it started', async () => {
    const { service, saved, added } = channels({ existing: startedChat() });

    await service.reached(WORKSPACE, TEAM, mentioned('And the queue?'), []);

    expect(added).toEqual([]);
    expect(saved[0]?.messages.map((each) => each.body.value)).toEqual([
      'Why do retries fail?',
      'And the queue?',
    ]);
  });

  it('lets only the starter talk to the chat', async () => {
    const { service, saved } = channels({ existing: startedChat() });

    expect(
      refusalOf(
        await service.reached(
          WORKSPACE,
          TEAM,
          mentioned('Me too', { email: 'grace@example.com' }),
          [],
        ),
      ),
    ).toBe(ChannelReplies.notTheStarter);
    expect(saved).toEqual([]);
  });

  it('accepts the open proposal from a reply', async () => {
    const { service, saved } = channels({ existing: proposingChat() });

    expect(
      await service.reached(WORKSPACE, TEAM, mentioned('accept'), []),
    ).toBeNull();

    expect(saved[0]?.openProposals).toEqual([]);
    expect(saved[0]?.pullEvents().map((each) => each.kind)).toContain(
      'proposal.accepted',
    );
  });

  it('dismisses the open proposal from a reply', async () => {
    const { service, saved } = channels({ existing: proposingChat() });

    await service.reached(WORKSPACE, TEAM, mentioned('dismiss 1'), []);

    expect(saved[0]?.pullEvents().map((each) => each.kind)).toContain(
      'chat.proposal-dismissed',
    );
  });

  it('says why it cannot decide on a proposal', async () => {
    expect(
      refusalOf(
        await channels({ existing: startedChat() }).service.reached(
          WORKSPACE,
          TEAM,
          mentioned('accept'),
          [],
        ),
      ),
    ).toBe(ChannelReplies.noneOpen);
    expect(
      refusalOf(
        await channels({ existing: proposingChat() }).service.reached(
          WORKSPACE,
          TEAM,
          mentioned('accept 2'),
          [],
        ),
      ),
    ).toBe(ChannelReplies.noSuch(2));
  });

  describe('a reply that starts no chat', () => {
    it('continues the chat when the person who started it wrote it', async () => {
      const { service, saved, added } = channels({ existing: startedChat() });

      expect(
        await service.replied(WORKSPACE, TEAM, replied('And the queue?'), []),
      ).toEqual({ taken: true, answer: null });
      expect(added).toEqual([]);
      expect(saved[0]?.messages.map((each) => each.body.value)).toEqual([
        'Why do retries fail?',
        'And the queue?',
      ]);
    });

    it('decides on a proposal, and says in the thread why it cannot', async () => {
      const { service, saved } = channels({ existing: proposingChat() });

      await service.replied(WORKSPACE, TEAM, replied('dismiss 1'), []);
      expect(saved[0]?.pullEvents().map((each) => each.kind)).toContain(
        'chat.proposal-dismissed',
      );

      expect(
        await service.replied(WORKSPACE, TEAM, replied('accept 2'), []),
      ).toMatchObject({
        taken: true,
        answer: {
          body: ChannelReplies.noSuch(2),
          event: 'chat.refused',
          marks: MARKS,
        },
      });
    });

    it('leaves what anybody else writes, and an empty reply, without an answer', async () => {
      const { service, saved } = channels({ existing: startedChat() });

      for (const reply of [
        replied('Me too', { email: 'grace@example.com' }),
        replied('Me too', { email: 'stranger@example.com' }),
        replied('Me too', { email: null }),
        replied(''),
      ]) {
        expect(await service.replied(WORKSPACE, TEAM, reply, [])).toEqual({
          taken: true,
          answer: null,
        });
      }

      expect(saved).toEqual([]);
    });

    it('continues the chat with only a file', async () => {
      const { service, saved } = channels({ existing: startedChat() });
      const file = Attachment.of({
        id: 'file_1',
        name: 'trace.png',
        contentType: 'image/png',
        size: 3,
      });

      await service.replied(WORKSPACE, TEAM, replied(''), [file]);

      expect(saved[0]?.messages[1]?.attachments).toEqual([file]);
    });

    it('leaves the chat of another team to the integration of that team', async () => {
      const { service, saved } = channels({ existing: startedChat() });

      expect(
        await service.replied(
          WORKSPACE,
          TeamId.of('team_2'),
          replied('accept'),
          [],
        ),
      ).toEqual({ taken: false });
      expect(saved).toEqual([]);
    });

    it('starts no chat in a thread that has none', async () => {
      const { service, added } = channels();

      expect(
        await service.replied(WORKSPACE, TEAM, replied('And the queue?'), []),
      ).toEqual({ taken: false });
      expect(added).toEqual([]);
    });
  });

  it('answers a button, which knows only its thread, where the chat is', async () => {
    const clicked = mentioned('accept 2');
    const { service } = channels({ existing: proposingChat() });

    expect(
      await service.reached(
        WORKSPACE,
        TEAM,
        {
          ...clicked,
          chat: { ...clicked.chat, marks: [ChatMark.finding(THREAD)] },
        },
        [],
      ),
    ).toMatchObject({ body: ChannelReplies.noSuch(2), marks: MARKS });
  });

  it('logs a refusal it cannot post, and goes on', async () => {
    const { service, notify, warn } = channels();
    notify.mockRejectedValueOnce(new Error('no definitions'));

    await expect(
      service.answer({
        workspaceId: WORKSPACE,
        teamId: TEAM,
        happened: mentioned('Why?'),
        marks: MARKS,
        event: 'chat.refused',
        body: ChannelReplies.notInTeam,
      }),
    ).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledOnce();
  });

  it('posts a refusal back to where it came from', async () => {
    const { service, notify } = channels();

    await service.answer({
      workspaceId: WORKSPACE,
      teamId: TEAM,
      happened: mentioned('Why?'),
      marks: MARKS,
      event: 'chat.refused',
      body: ChannelReplies.notInTeam,
    });

    expect(notify).toHaveBeenCalledWith(
      {
        workspaceId: 'ws_1',
        teamId: 'team_1',
        marks: [
          { kind: 'slack.thread', value: 'C1:1700.1' },
          { kind: 'slack.channel', value: 'C1' },
        ],
        body: ChannelReplies.notInTeam,
        proposals: [],
        chatId: null,
        taskId: null,
      },
      'chat.refused',
    );
  });

  it('posts an acknowledgement back to where it came from', async () => {
    const { service, notify } = channels();

    await service.answer({
      workspaceId: WORKSPACE,
      teamId: TEAM,
      happened: mentioned('Why?'),
      marks: MARKS,
      event: 'chat.acknowledged',
      body: '',
    });

    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({ body: '' }),
      'chat.acknowledged',
    );
  });
});
