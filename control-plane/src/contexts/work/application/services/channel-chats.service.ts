import type { TeamAgent } from '@agents/application/ports/agents.port';
import type { MemberDirectoryPort } from '@identity/application/ports/member-directory.port';
import type { HarnessLaunchPort } from '@runs/application/ports/harness-launch.port';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { distinct } from '@shared-kernel/domain/distinct';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { ChatNoticeKind } from '@work/application/contracts/bindable-chat-events.contract';
import type {
  AsksAgent,
  ReceivedHappening,
  StartsChat,
} from '@work/application/mappers/happened.mapper';
import type {
  ChannelNoticeDto,
  ChannelNoticesPort,
} from '@work/application/ports/channel-notices.port';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import { ChannelReplies } from '@work/application/rendering/channel-replies';
import type {
  AgentThreads,
  TaggedAgents,
} from '@work/application/services/agent-threads.service';
import type { ContinueChat } from '@work/application/services/continue-chat.service';
import type { ChatDispatching } from '@work/application/services/dispatch-chat.service';
import type { WorkAccess } from '@work/application/services/work-access.service';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import { EmptyChatMessageError } from '@work/domain/exceptions/empty-chat-message.error';
import { MixedRunnerImagesError } from '@work/domain/exceptions/mixed-runner-images.error';
import { MixedWorkingCopyStoresError } from '@work/domain/exceptions/mixed-working-copy-stores.error';
import { NotTheChatStarterError } from '@work/domain/exceptions/not-the-chat-starter.error';
import { UnknownChatHarnessError } from '@work/domain/exceptions/unknown-chat-harness.error';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import { lastToAnswer } from '@work/domain/services/chat-threads';
import type { Attachment } from '@work/domain/value-objects/attachment.vo';
import type { ChatMark } from '@work/domain/value-objects/chat-mark.vo';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { CorrelationKeys } from '@work/domain/value-objects/correlation-keys.vo';
import { HarnessCatalogue } from '@work/domain/value-objects/harness-catalogue.vo';
import type { Mark } from '@work/domain/value-objects/mark.vo';

export interface ChannelAnswer {
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly happened: ReceivedHappening;
  readonly marks: readonly ChatMark[];
  readonly event: Exclude<ChatNoticeKind, 'chat.replied'>;
  readonly body: string;
  readonly agent: Pick<TeamAgent, 'id' | 'name'> | null;
}

export type ChannelReply =
  | { readonly taken: false }
  | { readonly taken: true; readonly answers: readonly ChannelAnswer[] };

type Reached = ReceivedHappening & { readonly chat: StartsChat };

type Asks = ReceivedHappening & { readonly asksAgent: AsksAgent };

const addressed = (
  { asked }: TaggedAgents,
  to: AgentId | null,
): TeamAgent | null =>
  (to ? asked.find((each) => each.id.equals(to)) : asked[0]) ?? null;

// An answer that only the person who wrote it may see goes to them, not to the person who started the chat.
const markedFor = (
  marks: readonly ChatMark[],
  { heardBy }: ReceivedHappening,
): readonly ChatMark[] =>
  heardBy
    ? marks.map((each) =>
        each.mark.kind === heardBy.speaker.mark.kind ? heardBy.speaker : each,
      )
    : marks;

const NOBODY_TAGGED: TaggedAgents = { asked: [], named: [] };

const NOT_TAKEN: ChannelReply = { taken: false };

const NOTHING_TO_ANSWER: ChannelReply = { taken: true, answers: [] };

export class ChannelChats {
  constructor(
    private readonly chats: ChatRepository,
    private readonly lines: LineMapsPort,
    private readonly members: MemberDirectoryPort,
    private readonly access: Pick<WorkAccess, 'seesTeam' | 'opensChat'>,
    private readonly launch: HarnessLaunchPort,
    private readonly defaultHarness: HarnessId,
    private readonly dispatch: ChatDispatching,
    private readonly notices: ChannelNoticesPort,
    private readonly clock: ClockPort,
    private readonly ids: IdGeneratorPort,
    private readonly logger: LoggerPort,
    private readonly threads: AgentThreads,
    private readonly continues: ContinueChat,
  ) {}

  static reaches(happened: ReceivedHappening): happened is Reached {
    return happened.chat !== null;
  }

  static asks(happened: ReceivedHappening): happened is Asks {
    return happened.asksAgent !== null;
  }

  // Each agent of a message hears it on its own, so that what stops one does not stop another. Null when it names none.
  async addresseesOf(
    workspaceId: WorkspaceId,
    happened: ReceivedHappening,
  ): Promise<readonly (AgentId | null)[]> {
    const wakes =
      ChannelChats.reaches(happened) ||
      happened.continuesChat ||
      happened.asksAgent?.role === 'asks';
    const { asked } = wakes
      ? await this.threads.taggedIn(
          workspaceId,
          happened.anchor?.body ?? '',
          happened.chat?.agent ?? null,
        )
      : NOBODY_TAGGED;

    return asked.length > 0 ? asked.map((each) => each.id) : [null];
  }

  async reached(
    workspaceId: WorkspaceId,
    teamId: TeamId | null,
    happened: Reached,
    attachments: readonly Attachment[],
    to: AgentId | null = null,
  ): Promise<readonly ChannelAnswer[]> {
    const { chat: starts } = happened;
    const speaker = nonEmpty(starts.email)
      ? await this.members.byEmail(workspaceId, starts.email)
      : null;
    const said = happened.anchor?.body.trim() ?? '';
    const there = await this.chats.allByCorrelation(
      workspaceId,
      happened.correlationKeys,
    );
    const tagged = await this.threads.taggedIn(workspaceId, said, starts.agent);

    if (tagged.asked.length === 0) {
      const chat = lastToAnswer(
        there.filter(
          (each) =>
            each.scope.isShared ||
            (speaker !== null && each.isStartedBy(speaker)),
        ),
      );

      if (chat) {
        return this.continued(
          chat,
          there,
          speaker,
          said,
          happened,
          attachments,
        );
      }
    }

    const agent =
      addressed(tagged, to) ??
      (teamId && (await this.threads.oldestOf(teamId)));

    if (agent) {
      return this.asked(
        agent,
        tagged.named,
        { workspaceId, teamId, speaker, said, there, happened, attachments },
        { ...starts, tellsThread: starts.surroundings !== null },
      );
    }

    const chat = firstOf(there);

    if (chat) {
      return this.continued(chat, there, speaker, said, happened, attachments);
    }

    if (!teamId) {
      this.logger.info(
        {
          workspaceId: workspaceId.value,
          happening: happened.payload.happening.value,
        },
        'Did not start a chat for a word that no team reads',
      );

      return [];
    }

    const answer = await this.started(
      workspaceId,
      teamId,
      speaker,
      said,
      happened,
      attachments,
    );

    return answer ? [answer] : [];
  }

  // A comment on GitHub that mentions Spotlight. It says nothing to an account that is no member of the workspace.
  async commented(
    workspaceId: WorkspaceId,
    happened: Asks,
    attachments: readonly Attachment[],
    to: AgentId | null = null,
  ): Promise<ChannelReply> {
    const { asksAgent } = happened;
    const said = happened.anchor?.body.trim() ?? '';
    const tagged = await this.threads.taggedIn(workspaceId, said, null);
    const names = tagged.asked.length > 0;

    if (asksAgent.role === 'repeats') {
      return names ? NOTHING_TO_ANSWER : NOT_TAKEN;
    }

    if (!names && asksAgent.unnamed === 'nobody') {
      return NOTHING_TO_ANSWER;
    }

    const speaker = nonEmpty(asksAgent.gitHubAccount)
      ? await this.members.byGitHubAccount(workspaceId, asksAgent.gitHubAccount)
      : null;

    if (!speaker) {
      this.logger.info(
        {
          workspaceId: workspaceId.value,
          happening: happened.payload.happening.value,
        },
        'Did not answer a comment of an account that no member has',
      );

      return NOTHING_TO_ANSWER;
    }

    const there = await this.chats.allByCorrelation(
      workspaceId,
      happened.correlationKeys,
    );
    const chat = names ? null : lastToAnswer(there);

    if (chat) {
      return {
        taken: true,
        answers: await this.continued(
          chat,
          there,
          speaker,
          said,
          happened,
          attachments,
        ),
      };
    }

    const agent = names
      ? addressed(tagged, to)
      : await this.oldestIn(workspaceId, asksAgent.repository);

    return {
      taken: true,
      answers: agent
        ? await this.asked(
            agent,
            tagged.named,
            {
              workspaceId,
              teamId: null,
              speaker,
              said,
              there,
              happened,
              attachments,
            },
            { ...asksAgent, harness: null, tellsThread: false },
          )
        : [],
    };
  }

  // A reply that starts no chat. In the thread of an agent, anybody on its team continues it with the agent that answered
  // last. Any other chat hears only the person who started it. The rest is people's own conversation, so nobody is
  // answered. A chat that another team's connection reads hears the same reply from there.
  async replied(
    workspaceId: WorkspaceId,
    teamId: TeamId | null,
    happened: ReceivedHappening,
    attachments: readonly Attachment[],
    to: AgentId | null = null,
  ): Promise<ChannelReply> {
    const { there, speaker, chat, isForAnother } = await this.replyIn(
      workspaceId,
      teamId,
      happened,
    );

    if (there.length === 0) {
      return NOT_TAKEN;
    }

    if (isForAnother) {
      return NOTHING_TO_ANSWER;
    }

    const said = happened.anchor?.body.trim() ?? '';
    const tagged = await this.threads.taggedIn(workspaceId, said, null);
    const agent = addressed(tagged, to);

    if (speaker && agent) {
      return {
        taken: true,
        answers: await this.asked(
          agent,
          tagged.named,
          { workspaceId, teamId, speaker, said, there, happened, attachments },
          {
            marks: markedFor(there[0]?.marks ?? [], happened),
            harness: null,
            surroundings: null,
            tellsThread: false,
          },
        ),
      };
    }

    if (!speaker || !chat || (said === '' && attachments.length === 0)) {
      this.logger.info(
        {
          workspaceId: workspaceId.value,
          chatId: there[0]?.id.value,
          happening: happened.payload.happening.value,
        },
        'Left a reply in the thread of a chat to the people there',
      );

      return NOTHING_TO_ANSWER;
    }

    return {
      taken: true,
      answers: await this.continued(
        chat,
        there,
        speaker,
        said,
        happened,
        attachments,
      ),
    };
  }

  // Whether somebody here reads the reply, told before anything of it is kept.
  async takesReply(
    workspaceId: WorkspaceId,
    teamId: TeamId | null,
    happened: ReceivedHappening,
  ): Promise<boolean> {
    const { speaker, chat, isForAnother } = await this.replyIn(
      workspaceId,
      teamId,
      happened,
    );

    if (!speaker || isForAnother) {
      return false;
    }

    const { asked } = await this.threads.taggedIn(
      workspaceId,
      happened.anchor?.body.trim() ?? '',
      null,
    );

    return chat !== null || asked.length > 0;
  }

  async hasChatAt(workspaceId: WorkspaceId, mark: Mark): Promise<boolean> {
    const keys = CorrelationKeys.of({ marks: [mark] });

    return (
      keys !== null &&
      (await this.chats.allByCorrelation(workspaceId, keys)).length > 0
    );
  }

  // The chats of the thread that the reply is in, and the one that hears it. Each app in a channel hears the reply, and
  // only that of the agent that answered last takes it.
  private async replyIn(
    workspaceId: WorkspaceId,
    teamId: TeamId | null,
    happened: ReceivedHappening,
  ): Promise<{
    readonly there: readonly Chat[];
    readonly speaker: UserId | null;
    readonly chat: Chat | null;
    readonly isForAnother: boolean;
  }> {
    const there = (
      await this.chats.allByCorrelation(workspaceId, happened.correlationKeys)
    ).filter((each) => !teamId || each.channelTeam.equals(teamId));
    const speaker =
      there.length > 0 && nonEmpty(happened.authorEmail)
        ? await this.members.byEmail(workspaceId, happened.authorEmail)
        : null;
    const chat = speaker ? await this.hearing(there, speaker) : null;
    const answers = (chat ?? lastToAnswer(there))?.scope.agent;

    return {
      there,
      speaker,
      chat,
      isForAnother:
        happened.heardBy !== null && !answers?.equals(happened.heardBy.agent),
    };
  }

  async answer(answer: ChannelAnswer): Promise<void> {
    try {
      await this.notices.notify(
        {
          workspaceId: answer.workspaceId.value,
          teamId: answer.teamId.value,
          marks: answer.marks.map((each) => ({
            kind: each.mark.kind,
            value: each.mark.value,
          })),
          body: answer.body,
          proposals: [],
          chatId: null,
          taskId: null,
          agent: answer.agent && {
            id: answer.agent.id.value,
            name: answer.agent.name,
          },
        } satisfies ChannelNoticeDto,
        answer.event,
      );
    } catch (error) {
      this.logger.warn(
        {
          err: error,
          workspaceId: answer.workspaceId.value,
          happening: answer.happened.payload.happening.value,
          event: answer.event,
        },
        'Could not answer a word in its channel',
      );
    }
  }

  private async hearing(
    there: readonly Chat[],
    speaker: UserId,
  ): Promise<Chat | null> {
    const heard: Chat[] = [];

    for (const each of there) {
      if (await this.access.opensChat(each, speaker)) {
        heard.push(each);
      }
    }

    return lastToAnswer(heard);
  }

  // Null when no team, or more than one, works in the repository.
  private async oldestIn(
    workspaceId: WorkspaceId,
    repository: Repository | null,
  ): Promise<TeamAgent | null> {
    const teams = repository
      ? distinct(
          (await this.lines.ofWorkspace(workspaceId))
            .filter((line) => line.names(repository))
            .map((line) => line.teamId),
        )
      : [];
    const teamId = firstOf(teams);

    return teamId && teams.length === 1 ? this.threads.oldestOf(teamId) : null;
  }

  private async asked(
    agent: TeamAgent,
    named: readonly TeamAgent[],
    heard: {
      readonly workspaceId: WorkspaceId;
      readonly teamId: TeamId | null;
      readonly speaker: UserId | null;
      readonly said: string;
      readonly there: readonly Chat[];
      readonly happened: ReceivedHappening;
      readonly attachments: readonly Attachment[];
    },
    place: {
      readonly marks: readonly ChatMark[];
      readonly harness: string | null;
      readonly surroundings: string | null;
      readonly tellsThread: boolean;
    },
  ): Promise<readonly ChannelAnswer[]> {
    const { workspaceId, teamId, speaker, happened } = heard;
    const refused = (body: string): readonly ChannelAnswer[] => [
      {
        workspaceId,
        teamId: teamId ?? agent.teamId,
        happened,
        marks: place.marks,
        event: 'chat.refused',
        body,
        agent,
      },
    ];

    if (!speaker) {
      return refused(ChannelReplies.unknownPerson);
    }

    const harness = place.harness ?? this.defaultHarness.value;

    try {
      const body = await this.threads.ask(agent, named, {
        via: teamId,
        speaker,
        said: heard.said,
        surroundings: place.surroundings,
        tellsThread: place.tellsThread,
        marks: place.marks,
        attachments: heard.attachments,
        there: heard.there,
        harness: this.catalogue().chosen(harness),
      });

      return body === null ? [] : refused(body);
    } catch (error) {
      if (error instanceof EmptyChatMessageError) {
        return refused(ChannelReplies.nothingSaid);
      }

      if (error instanceof UnknownChatHarnessError) {
        return refused(ChannelReplies.unknownHarness(harness));
      }

      throw error;
    }
  }

  private async continued(
    chat: Chat,
    there: readonly Chat[],
    speaker: UserId | null,
    said: string,
    happened: ReceivedHappening,
    attachments: readonly Attachment[],
  ): Promise<readonly ChannelAnswer[]> {
    const refused = (
      body: string,
      agent: TeamAgent | null = null,
    ): readonly ChannelAnswer[] => [
      {
        workspaceId: chat.workspaceId,
        teamId: chat.channelTeam,
        happened,
        marks: markedFor(chat.marks, happened),
        event: 'chat.refused',
        body,
        agent,
      },
    ];

    if (!speaker) {
      return refused(ChannelReplies.unknownPerson);
    }

    try {
      if (chat.scope.isShared) {
        const refusal = await this.threads.continued(chat, {
          speaker,
          said,
          attachments,
          there,
        });

        return refusal ? refused(refusal.body, refusal.agent) : [];
      }

      const body = await this.continues.heard(
        chat,
        speaker,
        { said, body: said },
        attachments,
      );

      return body === null ? [] : refused(body);
    } catch (error) {
      if (error instanceof NotTheChatStarterError) {
        return refused(ChannelReplies.notTheStarter);
      }

      if (error instanceof EmptyChatMessageError) {
        return refused(ChannelReplies.nothingSaid);
      }

      throw error;
    }
  }

  private catalogue(): HarnessCatalogue {
    return HarnessCatalogue.of(
      this.launch.catalogue().map((each) => HarnessId.of(each.id)),
    );
  }

  private async started(
    workspaceId: WorkspaceId,
    teamId: TeamId,
    speaker: UserId | null,
    said: string,
    happened: Reached,
    attachments: readonly Attachment[],
  ): Promise<ChannelAnswer | null> {
    const refused = (body: string): ChannelAnswer => ({
      workspaceId,
      teamId,
      happened,
      marks: happened.chat.marks,
      event: 'chat.refused',
      body,
      agent: null,
    });

    if (!speaker) {
      return refused(ChannelReplies.unknownPerson);
    }

    if (!(await this.access.seesTeam(teamId, speaker))) {
      return refused(ChannelReplies.notInTeam);
    }

    try {
      const body = ChatMessageBody.fromInput(said, attachments);
      const harness = this.catalogue().chosen(
        happened.chat.harness ?? this.defaultHarness.value,
      );
      const lines = await this.lines.ofTeam(teamId);
      const chat = Chat.start({
        workspaceId,
        teamId,
        startedBy: speaker,
        harness,
        repositories: lines.flatMap((line) => line.repositories.all),
        lines,
        body,
        attachments,
        marks: happened.chat.marks,
        now: this.clock.now(),
        newId: () => this.ids.generate(),
      });

      await this.chats.add(await this.dispatch.takenUp(chat));

      return null;
    } catch (error) {
      if (error instanceof EmptyChatMessageError) {
        return refused(ChannelReplies.nothingSaid);
      }

      if (error instanceof MixedRunnerImagesError) {
        return refused(ChannelReplies.mixedImages);
      }

      if (error instanceof MixedWorkingCopyStoresError) {
        return refused(ChannelReplies.mixedWorkingCopyStores);
      }

      if (error instanceof UnknownChatHarnessError) {
        return refused(
          ChannelReplies.unknownHarness(
            happened.chat.harness ?? this.defaultHarness.value,
          ),
        );
      }

      throw error;
    }
  }
}
