import type { AgentsPort } from '@agents/application/ports/agents.port';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkAccess } from '@work/application/services/work-access.service';
import type { NewNote, Task } from '@work/domain/aggregates/task.aggregate';
import type { ConversationViewer } from '@work/domain/services/conversation-audience';
import { mentioned } from '@work/domain/services/mentioned-people';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';
import { TeamMembers } from '@work/domain/value-objects/team-members.vo';

// Recognizes what a person says to a named agent of the team instead of to the line.
export class AgentTags {
  constructor(
    private readonly agents: Pick<AgentsPort, 'ofTeam'>,
    private readonly access: Pick<WorkAccess, 'membersOf'>,
  ) {}

  // Null when the words tag no agent.
  async tagged(
    task: Task,
    line: LineMap,
    newNote: NewNote,
    sender: { readonly person: UserId } & ConversationViewer,
  ): Promise<Task | null> {
    if (!newNote.body.value.includes('@')) {
      return null;
    }

    const agents = mentioned(
      task.withoutWordsOfAgents(newNote.body.value),
      await this.agents.ofTeam(line.teamId),
    );

    return agents.length === 0
      ? null
      : task.tagAgents(
          agents.map(({ id, name }) =>
            SpeakingAgent.of({ id: id.value, name }),
          ),
          newNote,
          sender,
          (await this.access.membersOf(line.teamId)) ?? TeamMembers.of([]),
        );
  }
}
