import type {
  AgentsPort,
  TeamAgent,
} from '@agents/application/ports/agents.port';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import { ChannelReplies } from '@work/application/rendering/channel-replies';
import { TaggedWords } from '@work/application/rendering/tagged-words';
import type { ContinueChat } from '@work/application/services/continue-chat.service';
import type { ChatDispatching } from '@work/application/services/dispatch-chat.service';
import type { NamedAgents } from '@work/application/services/named-agents.service';
import type { ThreadWords } from '@work/application/services/thread-words.service';
import type { WorkAccess } from '@work/application/services/work-access.service';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import { AgentTags } from '@work/domain/services/agent-tags';
import { threadOfAgent } from '@work/domain/services/chat-threads';
import type { Attachment } from '@work/domain/value-objects/attachment.vo';
import type { ChatMark } from '@work/domain/value-objects/chat-mark.vo';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';

const NAMES_READ = 20;

export interface TaggedAgents {
  // The agents that this message wakes.
  readonly asked: readonly TeamAgent[];
  // Every agent that it names, in the order of their tags.
  readonly named: readonly TeamAgent[];
}

export interface AskedAgent {
  // The team whose connection read it.
  readonly via: TeamId | null;
  readonly speaker: UserId;
  readonly said: string;
  readonly surroundings: string | null;
  // Whether its surroundings hold the whole thread.
  readonly tellsThread: boolean;
  readonly marks: readonly ChatMark[];
  readonly attachments: readonly Attachment[];
  // The chats that the place has.
  readonly there: readonly Chat[];
  // For an agent that has no harness yet.
  readonly harness: HarnessId;
}

export interface AgentRefusal {
  readonly agent: TeamAgent;
  readonly body: string;
}

/** The threads that agents have with their team where people tag them. */
export class AgentThreads {
  constructor(
    private readonly agents: AgentsPort,
    private readonly named: NamedAgents,
    private readonly chats: ChatRepository,
    private readonly lines: LineMapsPort,
    private readonly access: Pick<WorkAccess, 'standingOn'>,
    private readonly continues: ContinueChat,
    private readonly dispatch: ChatDispatching,
    private readonly clock: ClockPort,
    private readonly ids: IdGeneratorPort,
    private readonly words: ThreadWords,
  ) {}

  // An agent with an app of its own is asked by what its app hears. The other agents of the message hear it from theirs.
  async taggedIn(
    workspaceId: WorkspaceId,
    said: string,
    own: AgentId | null,
  ): Promise<TaggedAgents> {
    const named: TeamAgent[] = [];

    for (const name of AgentTags.namesIn(said).slice(0, NAMES_READ)) {
      const agent = await this.agents.byName(workspaceId, name);

      if (agent) {
        named.push(agent);
      }
    }

    if (!own) {
      return { asked: named, named };
    }

    const itself =
      named.find((each) => each.id.equals(own)) ??
      (await this.agents.find(own));

    if (!itself?.workspaceId.equals(workspaceId)) {
      return { asked: named, named };
    }

    return {
      asked: [itself],
      named: named.includes(itself) ? named : [itself, ...named],
    };
  }

  oldestOf(teamId: TeamId): Promise<TeamAgent | null> {
    return this.agents.oldestOfTeam(teamId);
  }

  // A reply that names nobody, in the thread of an agent.
  async continued(
    chat: Chat,
    question: Pick<AskedAgent, 'speaker' | 'said' | 'attachments' | 'there'>,
  ): Promise<AgentRefusal | null> {
    const agent = chat.scope.agent
      ? await this.agents.find(chat.scope.agent)
      : null;

    if (!agent) {
      return null;
    }

    const body = (await this.isOnTeamOf(agent, question.speaker))
      ? await this.continues.heard(
          chat,
          question.speaker,
          {
            said: question.said,
            body: TaggedWords.read({
              said: ChatMessageBody.fromInput(
                question.said,
                question.attachments,
              ).value,
              agent: agent.name,
              tagged: [],
              surroundings: null,
              earlier: await this.words.missedBy(
                agent,
                question.there,
                question.said,
              ),
            }),
          },
          question.attachments,
        )
      : ChannelReplies.notOnTeamOf(agent.name);

    return body === null ? null : { agent, body };
  }

  // What to answer when it cannot take the question. Null when it did.
  async ask(
    agent: TeamAgent,
    named: readonly TeamAgent[],
    question: AskedAgent,
  ): Promise<string | null> {
    const { speaker, said, attachments, there } = question;
    const tagged = named.map((each) => each.name);

    if (!(await this.isOnTeamOf(agent, speaker))) {
      return ChannelReplies.notOnTeamOf(agent.name);
    }

    const thread = threadOfAgent(agent, there);

    if (thread) {
      return this.continues.heard(
        thread,
        speaker,
        {
          said: AgentTags.withoutLeading(said, tagged),
          body: TaggedWords.read({
            said,
            agent: agent.name,
            tagged,
            surroundings: null,
            earlier: await this.words.missedBy(agent, there, said),
          }),
        },
        attachments,
      );
    }

    await this.started(agent, tagged, question);

    return null;
  }

  private async started(
    agent: TeamAgent,
    tagged: readonly string[],
    question: AskedAgent,
  ): Promise<void> {
    const { via } = question;
    const lines = await this.lines.ofTeam(agent.teamId);
    const chat = Chat.startThread({
      workspaceId: agent.workspaceId,
      teamId: agent.teamId,
      agent: agent.id,
      startedBy: question.speaker,
      harness: agent.harness ?? question.harness,
      model: agent.harness ? agent.model : null,
      effort: agent.harness ? agent.effort : null,
      repositories: await this.named.repositoriesOf(agent),
      lines,
      body: ChatMessageBody.fromInput(
        TaggedWords.read({
          said: question.said,
          agent: agent.name,
          tagged,
          surroundings: question.surroundings,
          earlier: question.tellsThread
            ? null
            : await this.words.missedBy(agent, question.there, question.said),
        }),
        question.attachments,
      ),
      attachments: question.attachments,
      marks:
        via && !via.equals(agent.teamId)
          ? question.marks.map((each) => each.readBy(via))
          : question.marks,
      now: this.clock.now(),
      newId: () => this.ids.generate(),
    });

    await this.chats.add(await this.dispatch.takenUp(chat));
  }

  private async isOnTeamOf(agent: TeamAgent, person: UserId): Promise<boolean> {
    return (await this.access.standingOn(agent.teamId, person)).readsTeamChats;
  }
}
