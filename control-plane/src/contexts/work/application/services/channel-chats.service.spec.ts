import type {
  AgentsPort,
  TeamAgent,
} from '@agents/application/ports/agents.port';
import type { MemberDirectoryPort } from '@identity/application/ports/member-directory.port';
import type { PersonReaderPort } from '@identity/application/ports/person-reader.port';
import type { TeamDirectoryPort } from '@identity/application/ports/team-directory.port';
import type {
  HarnessCatalogueEntry,
  HarnessLaunchPort,
} from '@runs/application/ports/harness-launch.port';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { firstOf, lastOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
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
import type {
  AsksAgent,
  ReceivedHappening,
} from '@work/application/mappers/happened.mapper';
import type { ChannelNoticesPort } from '@work/application/ports/channel-notices.port';
import type {
  ChatRepliesPort,
  SaidWords,
} from '@work/application/ports/chat-replies.port';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import { ChannelReplies } from '@work/application/rendering/channel-replies';
import { AgentThreads } from '@work/application/services/agent-threads.service';
import {
  type ChannelAnswer,
  ChannelChats,
} from '@work/application/services/channel-chats.service';
import { ContinueChat } from '@work/application/services/continue-chat.service';
import { NamedAgents } from '@work/application/services/named-agents.service';
import { ThreadWords } from '@work/application/services/thread-words.service';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import { Anchor } from '@work/domain/value-objects/anchor.vo';
import { Attachment } from '@work/domain/value-objects/attachment.vo';
import { ChatMark } from '@work/domain/value-objects/chat-mark.vo';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { ChatScope } from '@work/domain/value-objects/chat-scope.vo';
import { CorrelationKeys } from '@work/domain/value-objects/correlation-keys.vo';
import { HarnessSession } from '@work/domain/value-objects/harness-session.vo';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import type { LineRepositories } from '@work/domain/value-objects/line-repositories.vo';
import { Mark } from '@work/domain/value-objects/mark.vo';
import { ProposalPlacement } from '@work/domain/value-objects/proposal-placement.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { TeamStanding } from '@work/domain/value-objects/team-standing.vo';
import { describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-11-01T09:00:00.000Z');
const WORKSPACE = WorkspaceId.of('ws_1');
const TEAM = TeamId.of('team_1');
const ADA = UserId.of('user_ada');
const GRACE = UserId.of('user_grace');
const OUTSIDER = UserId.of('user_outsider');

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
  chat: { email, harness, agent: null, surroundings: null, marks: MARKS },
  asksAgent: null,
  continuesChat: false,
  heardBy: null,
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

const teamAgent = (name: string, teamId = TEAM): TeamAgent => ({
  id: AgentId.of(`agent_${name}`),
  workspaceId: WORKSPACE,
  teamId,
  key: name.toLowerCase(),
  name,
  role: null,
  avatar: { shape: 'star', color: 'amber' },
  prompt: null,
  harness: HarnessId.of('claude-code'),
  model: null,
  effort: null,
  repositories: 'all',
  tools: [],
  taskPolicy: { lineIds: [], file: 'propose', maxOpen: 2 },
  paused: false,
  standing: 'active',
  managedBy: 'app',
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
  there = existing ? [existing] : ([] as readonly Chat[]),
  agents = [] as readonly TeamAgent[],
  member = true,
  images = [null, null] as readonly (string | null)[],
  repositories = ['acme/api', 'acme/api'] as readonly string[],
  words = [] as readonly SaidWords[],
}: {
  existing?: Chat | null;
  there?: readonly Chat[];
  agents?: readonly TeamAgent[];
  member?: boolean;
  images?: readonly (string | null)[];
  repositories?: readonly string[];
  // Newest first.
  words?: readonly SaidWords[];
} = {}) => {
  const added: Chat[] = [];
  const saved: Chat[] = [];
  const notify = vi.fn(async () => undefined);
  const warn = vi.fn();
  const chats = partial<ChatRepository>({
    allByCorrelation: vi.fn(async () => there),
    add: vi.fn(async (chat: Chat) => {
      added.push(chat);
    }),
    save: vi.fn(async (chat: Chat) => {
      saved.push(chat);
    }),
  });
  const lines = images.map((image, at) => {
    const repository = Repository.of(repositories[at] ?? 'acme/api');

    return partial<LineMap>({
      teamId: TEAM,
      repositories: partial<LineRepositories>({ all: [repository] }),
      names: (each) => each.equals(repository),
      image: nonEmpty(image) ? RunnerImage.of(image) : null,
      runsIn: RunnerPlacement.anywhere(),
    });
  });
  const linesOfTeams = partial<LineMapsPort>({
    ofTeam: vi.fn(async () => lines),
    ofWorkspace: vi.fn(async () => lines),
  });
  const latest = vi.fn<ChatRepliesPort['latest']>(async (chatIds, after) =>
    words.filter(
      (each) =>
        chatIds.some((id) => id.value === each.chatId) &&
        (after === null || each.at > after),
    ),
  );
  const known = partial<AgentsPort>({
    ofTeam: async (teamId) =>
      agents.filter((each) => each.teamId.equals(teamId)),
    find: async (id) => agents.find((each) => each.id.equals(id)) ?? null,
    byName: async (_, name) =>
      agents.find((each) => each.name.toLowerCase() === name.toLowerCase()) ??
      null,
    oldestOfTeam: async (teamId) =>
      agents.find((each) => each.teamId.equals(teamId)) ?? null,
  });
  const dispatch = { takenUp: vi.fn(async (chat: Chat) => chat) };
  const clock = partial<ClockPort>({ now: () => NOW });
  const ids = { generate: () => `chat_${added.length + 1}` };
  const access = {
    seesTeam: vi.fn(async () => member),
    standingOn: async (_: TeamId, person: UserId) =>
      TeamStanding.of({
        seesTeam: true,
        actsOnTeam: member && !person.equals(OUTSIDER),
        memberOfTeam: member && !person.equals(OUTSIDER),
      }),
    opensChat: async (chat: Chat, person: UserId) =>
      chat.scope.isShared
        ? member && !person.equals(OUTSIDER)
        : chat.isStartedBy(person),
  };
  const continues = new ContinueChat(chats, dispatch, clock);
  const service = new ChannelChats(
    chats,
    linesOfTeams,
    {
      byEmail: vi.fn(
        async (_, email: string) =>
          new Map([
            ['ada@example.com', ADA],
            ['grace@example.com', GRACE],
            ['outsider@example.com', OUTSIDER],
          ]).get(email) ?? null,
      ),
      byGitHubAccount: async (_, account) => (account === '42' ? ADA : null),
    } satisfies MemberDirectoryPort,
    access,
    partial<HarnessLaunchPort>({
      catalogue: () => [
        partial<HarnessCatalogueEntry>({ id: 'claude-code' }),
        partial<HarnessCatalogueEntry>({ id: 'codex' }),
      ],
    }),
    HarnessId.of('claude-code'),
    dispatch,
    { notify } satisfies ChannelNoticesPort,
    clock,
    ids,
    partial<LoggerPort>({ info: vi.fn(), warn }),
    new AgentThreads(
      known,
      new NamedAgents(
        known,
        linesOfTeams,
        partial<PersonReaderPort>({}),
        partial<TeamDirectoryPort>({}),
        { provided: async () => [] },
        { mainMessage: async () => null },
      ),
      chats,
      linesOfTeams,
      access,
      continues,
      dispatch,
      clock,
      ids,
      new ThreadWords({ latest }, known, {
        findMany: async (people) =>
          new Map(
            people.map((id) => [id.value, { id, name: 'Ada', image: null }]),
          ),
      }),
    ),
    continues,
  );

  return { service, added, saved, notify, warn };
};

const refusalOf = (refusals: readonly ChannelAnswer[]) =>
  firstOf(refusals)?.body ?? null;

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
    ).toEqual([]);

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
    ).toEqual([]);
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
    ).toEqual([]);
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
    ).toEqual([]);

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
      ).toEqual({ taken: true, answers: [] });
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
        answers: [
          {
            body: ChannelReplies.noSuch(2),
            event: 'chat.refused',
            marks: MARKS,
          },
        ],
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
          answers: [],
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
    ).toMatchObject([{ body: ChannelReplies.noSuch(2), marks: MARKS }]);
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
        agent: null,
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
      agent: null,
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
        agent: null,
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
      agent: null,
    });

    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({ body: '' }),
      'chat.acknowledged',
    );
  });

  describe('a message for a named agent', () => {
    const JUNO = teamAgent('Juno');
    const ROWAN = teamAgent('Rowan');
    const FAR = teamAgent('Far', TeamId.of('team_2'));

    const threadOf = (agent: TeamAgent, answeredAt: Date | null = null) => {
      const thread = Chat.startThread({
        lines: [],
        workspaceId: WORKSPACE,
        teamId: agent.teamId,
        agent: agent.id,
        startedBy: ADA,
        harness: HarnessId.of('claude-code'),
        body: ChatMessageBody.fromInput(`@${agent.name} why?`),
        marks: MARKS,
        now: NOW,
        newId: () => `thread_${agent.name}`,
      });

      return answeredAt
        ? thread.assignRun(RunId.of('run_1'), NOW).runEnded(RunId.of('run_1'), {
            session: HarnessSession.of('session_1'),
            claimedBy: null,
            lastWordsAt: answeredAt,
            endedAt: answeredAt,
          }).chat
        : thread;
    };

    it('starts a thread with the agent it names, opened by who tagged it', async () => {
      const { service, added } = channels({ agents: [JUNO, ROWAN] });

      expect(
        await service.reached(
          WORKSPACE,
          TEAM,
          mentioned('<@U1> ask rowan why retries fail'),
          [],
        ),
      ).toEqual([]);

      const chat = firstOf(added);
      expect(chat?.scope).toEqual(ChatScope.thread(ROWAN.id));
      expect(chat?.startedBy).toEqual(ADA);
      expect(chat?.marks).toEqual(MARKS);
      expect(chat?.messages[0]?.body.value).toBe(
        '<@U1> ask rowan why retries fail',
      );
    });

    it('starts it with the oldest agent of the team when it names none', async () => {
      const { service, added } = channels({ agents: [JUNO, ROWAN] });

      await service.reached(WORKSPACE, TEAM, mentioned('Why?'), []);

      expect(added[0]?.scope).toEqual(ChatScope.thread(JUNO.id));
    });

    it('starts it with the agent whose own app heard it', async () => {
      const { service, added } = channels({ agents: [JUNO, ROWAN] });
      const heard = mentioned('Why?');

      await service.reached(
        WORKSPACE,
        TEAM,
        { ...heard, chat: { ...heard.chat, agent: ROWAN.id } },
        [],
      );

      expect(added.map((each) => each.scope)).toEqual([
        ChatScope.thread(ROWAN.id),
      ]);
    });

    it('tells each agent who else was tagged, and what is written there', async () => {
      const { service, added } = channels({ agents: [JUNO, ROWAN] });
      const said = mentioned('@Rowan @Juno why do retries fail?');
      const happened = {
        ...said,
        chat: { ...said.chat, surroundings: 'Bea: retries fail\nsince noon' },
      };
      const addressees = await service.addresseesOf(WORKSPACE, happened);

      expect(addressees).toEqual([ROWAN.id, JUNO.id]);

      for (const to of addressees) {
        await service.reached(WORKSPACE, TEAM, happened, [], to);
      }

      expect(added.map((each) => each.messages[0]?.body.value)).toEqual([
        [
          '@Rowan @Juno why do retries fail?',
          'Also tagged here: Juno. If this is one piece of work, you do it.',
          'What is written there, from outside Spotlight:',
          '> Bea: retries fail\n> since noon',
        ].join('\n\n'),
        [
          '@Rowan @Juno why do retries fail?',
          'Also tagged here: Rowan. If this is one piece of work, Rowan does it, and you only add what is missing.',
          'What is written there, from outside Spotlight:',
          '> Bea: retries fail\n> since noon',
        ].join('\n\n'),
      ]);
    });

    describe('in a thread where another agent answered', () => {
      const LATER = new Date(NOW.getTime() + 60_000);
      const wrote = (
        chat: Chat,
        body: string,
        at = NOW,
        authorId: string | null = null,
      ): SaidWords => ({ chatId: chat.id.value, at, authorId, body });
      const SAID = '@Rowan is Juno right?';
      const asksRowan = () => mentioned(SAID);

      it('tells the agent what was said there', async () => {
        const juno = threadOf(JUNO, NOW);
        const { service, added } = channels({
          agents: [JUNO, ROWAN],
          there: [juno],
          words: [
            wrote(juno, SAID, LATER, ADA.value),
            wrote(juno, 'Node 22.'),
            wrote(
              juno,
              '@Juno which Node?\n\nWhat is written there, from outside Spotlight:\n\n> Bea: hi',
              NOW,
              ADA.value,
            ),
          ],
        });

        await service.reached(WORKSPACE, TEAM, asksRowan(), [], ROWAN.id);

        expect(added[0]?.messages[0]?.body.value).toBe(
          [
            SAID,
            'What was said in this thread before:',
            '> Ada: @Juno which Node?\n>\n> Juno: Node 22.',
          ].join('\n\n'),
        );
      });

      it('tells an agent that was here before only what it missed', async () => {
        const juno = threadOf(JUNO, LATER);
        const { service, saved } = channels({
          agents: [JUNO, ROWAN],
          there: [juno, threadOf(ROWAN, NOW)],
          words: [wrote(juno, 'Now Node 24.', LATER), wrote(juno, 'Node 22.')],
        });

        await service.reached(WORKSPACE, TEAM, asksRowan(), [], ROWAN.id);

        expect(lastOf(saved[0]?.messages ?? [])?.body.value).toBe(
          `${SAID}\n\nWhat was said in this thread before:\n\n> Juno: Now Node 24.`,
        );
      });

      it('tells it with a reply that tags nobody too', async () => {
        const juno = threadOf(JUNO, NOW);
        const { service, saved } = channels({
          agents: [JUNO, ROWAN],
          there: [juno, threadOf(ROWAN, LATER)],
          words: [
            wrote(juno, 'Node 24.', LATER),
            wrote(juno, 'Which Node?', LATER, ADA.value),
            wrote(juno, 'Which Node?', LATER, ADA.value),
          ],
        });

        await service.replied(WORKSPACE, TEAM, replied('So?'), []);

        expect(lastOf(saved[0]?.messages ?? [])?.body.value).toBe(
          'So?\n\nWhat was said in this thread before:\n\n> Ada: Which Node?\n>\n> Juno: Node 24.',
        );
      });

      it('names the file of a reply without words', async () => {
        const juno = threadOf(JUNO, NOW);
        const { service, saved } = channels({
          agents: [JUNO, ROWAN],
          there: [juno, threadOf(ROWAN, LATER)],
          words: [wrote(juno, 'Node 24.', LATER)],
        });

        await service.replied(WORKSPACE, TEAM, replied(''), [
          Attachment.of({
            id: 'file_1',
            name: 'a.png',
            contentType: 'image/png',
            size: 1,
          }),
        ]);

        expect(lastOf(saved[0]?.messages ?? [])?.body.value).toMatch(
          /^Attached a\.png\.\n\nWhat was said/,
        );
      });

      it('keeps the question whole, however much was said before', async () => {
        const juno = threadOf(JUNO, NOW);
        const { service, added } = channels({
          agents: [JUNO, ROWAN],
          there: [juno],
          words: [wrote(juno, `Start.\n${'a\n'.repeat(15_000)}The end.`)],
        });
        const said = `@Rowan is Juno right? ${'b'.repeat(12_000)}`;

        await service.reached(WORKSPACE, TEAM, mentioned(said), [], ROWAN.id);

        const body = added[0]?.messages[0]?.body.value ?? '';

        expect(body.startsWith(said)).toBe(true);
        expect(body.endsWith('> The end.')).toBe(true);
        expect(body).not.toContain('Start.');
      });

      it('never tells what an agent said in a private chat', async () => {
        const secret = startedChat();
        const { service, added } = channels({
          agents: [ROWAN],
          there: [secret],
          words: [wrote(secret, 'Only for Ada.')],
        });

        await service.reached(WORKSPACE, TEAM, asksRowan(), [], ROWAN.id);

        expect(added[0]?.messages[0]?.body.value).toBe(SAID);
      });

      it('keeps what another team said to itself', async () => {
        const other = teamAgent('Ines', TeamId.of('team_2'));
        const theirs = threadOf(other, NOW);
        const { service, added } = channels({
          agents: [ROWAN, other],
          there: [theirs],
          words: [wrote(theirs, 'Only for us.')],
        });

        await service.reached(WORKSPACE, TEAM, asksRowan(), [], ROWAN.id);

        expect(added[0]?.messages[0]?.body.value).toBe(SAID);
      });

      it('does not repeat a thread that the service told already', async () => {
        const juno = threadOf(JUNO, NOW);
        const { service, added } = channels({
          agents: [JUNO, ROWAN],
          there: [juno],
          words: [wrote(juno, 'Node 22.')],
        });
        const said = asksRowan();

        await service.reached(
          WORKSPACE,
          TEAM,
          { ...said, chat: { ...said.chat, surroundings: 'Juno: Node 22.' } },
          [],
          ROWAN.id,
        );

        expect(added[0]?.messages[0]?.body.value).not.toContain(
          'What was said in this thread before',
        );
      });
    });

    it('refuses a member who is not on the team of the agent', async () => {
      const { service, added } = channels({ agents: [JUNO] });

      expect(
        await service.reached(
          WORKSPACE,
          TEAM,
          mentioned('@Juno why?', { email: 'outsider@example.com' }),
          [],
        ),
      ).toMatchObject([
        { body: ChannelReplies.notOnTeamOf('Juno'), agent: { name: 'Juno' } },
      ]);
      expect(added).toEqual([]);
    });

    it('carries the words of an agent of another team over the connection that heard it', async () => {
      const { service, added } = channels({ agents: [JUNO, FAR] });

      await service.reached(WORKSPACE, TEAM, mentioned('@Far why?'), []);

      expect(added[0]?.teamId).toEqual(FAR.teamId);
      expect(added[0]?.channelTeam).toEqual(TEAM);
    });

    it('goes on with the agent that answered last, for anybody on the team', async () => {
      const { service, saved } = channels({
        agents: [JUNO, ROWAN],
        there: [threadOf(JUNO), threadOf(ROWAN, NOW)],
      });

      expect(
        await service.replied(
          WORKSPACE,
          TEAM,
          replied('And the queue?', { email: 'grace@example.com' }),
          [],
        ),
      ).toEqual({ taken: true, answers: [] });
      await service.reached(WORKSPACE, TEAM, mentioned('And now?'), []);

      expect(saved.map((each) => each.scope)).toEqual([
        ChatScope.thread(ROWAN.id),
        ChatScope.thread(ROWAN.id),
      ]);
      expect(saved[0]?.messages[1]?.author).toEqual(GRACE);
    });

    it('goes on with the agent that a reply names, and starts a thread for one that has none there', async () => {
      const { service, saved, added } = channels({
        agents: [JUNO, ROWAN],
        there: [threadOf(JUNO, NOW)],
      });

      await service.replied(WORKSPACE, TEAM, replied('@Juno and now?'), []);
      await service.replied(WORKSPACE, TEAM, replied('@Rowan and you?'), []);

      expect(saved.map((each) => each.scope)).toEqual([
        ChatScope.thread(JUNO.id),
      ]);
      expect(added.map((each) => each.scope)).toEqual([
        ChatScope.thread(ROWAN.id),
      ]);
    });

    it('takes a reply that each app in the thread hears only from the app of the agent that answered last', async () => {
      const heardBy = (agent: TeamAgent) => ({
        agent: agent.id,
        speaker: ChatMark.ambient(Mark.of('slack.agent-person', 'U2')),
      });
      const { service, added, saved } = channels({
        agents: [JUNO, ROWAN],
        there: [threadOf(JUNO, NOW), threadOf(ROWAN)],
      });

      expect(
        await service.replied(
          WORKSPACE,
          null,
          { ...replied('And now, ask Rowan?'), heardBy: heardBy(ROWAN) },
          [],
        ),
      ).toEqual({ taken: true, answers: [] });
      expect([...added, ...saved]).toEqual([]);

      await service.replied(
        WORKSPACE,
        null,
        { ...replied('And now?'), heardBy: heardBy(JUNO) },
        [],
      );
      expect(saved.map((each) => each.scope)).toEqual([
        ChatScope.thread(JUNO.id),
      ]);
    });

    it('says before anything is kept whether a reply is taken', async () => {
      const heardBy = (agent: TeamAgent) => ({
        agent: agent.id,
        speaker: ChatMark.ambient(Mark.of('slack.agent-person', 'U2')),
      });
      const { service } = channels({
        agents: [JUNO, ROWAN],
        there: [threadOf(JUNO, NOW), threadOf(ROWAN)],
      });
      const takes = (reply: ReceivedHappening) =>
        service.takesReply(WORKSPACE, null, reply);
      const outsider = replied('Me too', { email: 'outsider@example.com' });

      expect(await takes({ ...replied('So?'), heardBy: heardBy(JUNO) })).toBe(
        true,
      );
      expect(await takes({ ...replied('So?'), heardBy: heardBy(ROWAN) })).toBe(
        false,
      );
      expect(await takes(outsider)).toBe(false);
      expect(await takes(replied('Me too', { email: null }))).toBe(false);

      const elsewhere = channels({ agents: [JUNO] }).service;

      expect(await elsewhere.takesReply(WORKSPACE, null, replied('So?'))).toBe(
        false,
      );
      expect(
        await elsewhere.hasChatAt(WORKSPACE, Mark.of('slack.thread', 'C1:1')),
      ).toBe(false);
    });

    it('leaves a reply of somebody outside the team to the people there', async () => {
      const { service, saved } = channels({
        agents: [JUNO],
        there: [threadOf(JUNO, NOW)],
      });

      expect(
        await service.replied(
          WORKSPACE,
          TEAM,
          replied('Me too', { email: 'outsider@example.com' }),
          [],
        ),
      ).toEqual({ taken: true, answers: [] });
      expect(saved).toEqual([]);
    });

    describe('in a comment on GitHub', () => {
      const commented = (
        said: string,
        over: Partial<AsksAgent> = {},
      ): ReceivedHappening & { asksAgent: AsksAgent } => ({
        ...mentioned(said),
        chat: null,
        asksAgent: {
          gitHubAccount: '42',
          marks: MARKS,
          surroundings: null,
          role: 'asks',
          unnamed: 'nobody',
          repository: Repository.of('acme/api'),
          ...over,
        },
      });

      it('starts a thread by the GitHub account of the member', async () => {
        const { service, added } = channels({ agents: [JUNO] });

        expect(
          await service.commented(
            WORKSPACE,
            commented('@spotlight ask Juno why'),
            [],
          ),
        ).toEqual({ taken: true, answers: [] });
        expect(added[0]?.scope).toEqual(ChatScope.thread(JUNO.id));
        expect(added[0]?.startedBy).toEqual(ADA);
      });

      it('says nothing to an account that no member has', async () => {
        const { service, added } = channels({ agents: [JUNO] });

        expect(
          await service.commented(
            WORKSPACE,
            commented('@spotlight ask Juno why', { gitHubAccount: '7' }),
            [],
          ),
        ).toEqual({ taken: true, answers: [] });
        expect(added).toEqual([]);
      });

      it('keeps the same comment from the task only when it names an agent', async () => {
        const { service } = channels({ agents: [JUNO] });

        expect(
          await service.commented(
            WORKSPACE,
            commented('@spotlight ask Juno why', { role: 'repeats' }),
            [],
          ),
        ).toEqual({ taken: true, answers: [] });
        expect(
          await service.commented(
            WORKSPACE,
            commented('@spotlight review', { role: 'repeats' }),
            [],
          ),
        ).toEqual({ taken: false });
      });

      it('asks the oldest agent of the team of the repository on an issue', async () => {
        const { service, added } = channels({ agents: [JUNO, ROWAN] });

        await service.commented(
          WORKSPACE,
          commented('@spotlight why?', { unnamed: 'oldest' }),
          [],
        );
        await service.commented(
          WORKSPACE,
          commented('@spotlight why?', {
            unnamed: 'oldest',
            repository: Repository.of('acme/other'),
          }),
          [],
        );

        expect(added.map((each) => each.scope)).toEqual([
          ChatScope.thread(JUNO.id),
        ]);
      });
    });
  });
});
