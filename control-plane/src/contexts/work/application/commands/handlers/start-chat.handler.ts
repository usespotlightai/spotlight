import type {
  AgentsPort,
  TeamAgent,
} from '@agents/application/ports/agents.port';
import type { HarnessLaunchPort } from '@runs/application/ports/harness-launch.port';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { Effort } from '@shared-kernel/domain/value-objects/effort.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { HarnessModel } from '@shared-kernel/domain/value-objects/harness-model.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { StartChatCommand } from '@work/application/commands/chat.commands';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type { ChatDispatching } from '@work/application/services/dispatch-chat.service';
import type { FilesLoader } from '@work/application/services/files-loader.service';
import type { TracesLoader } from '@work/application/services/traces-loader.service';
import type { WorkAccess } from '@work/application/services/work-access.service';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import { UnknownChatAgentError } from '@work/domain/exceptions/unknown-chat-agent.error';
import { UnknownStationError } from '@work/domain/exceptions/unknown-station.error';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { HarnessCatalogue } from '@work/domain/value-objects/harness-catalogue.vo';
import { TargetStation } from '@work/domain/value-objects/target-station.vo';

const modelOf = (model: string | null): HarnessModel | null =>
  model === null ? null : HarnessModel.of(model);

const effortOf = (effort: string | null): Effort | null =>
  effort === null ? null : Effort.of(effort);

export class StartChatHandler implements CommandHandlerPort<
  StartChatCommand,
  string | null
> {
  constructor(
    private readonly access: WorkAccess,
    private readonly chats: ChatRepository,
    private readonly files: FilesLoader,
    private readonly traces: TracesLoader,
    private readonly lines: LineMapsPort,
    private readonly dispatch: ChatDispatching,
    private readonly launch: HarnessLaunchPort,
    private readonly agents: AgentsPort,
    private readonly ids: IdGeneratorPort,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
  ) {}

  async execute(command: StartChatCommand): Promise<string | null> {
    try {
      const startedBy = UserId.of(command.startedBy);
      const member = await this.access.seenTeam(
        TeamId.of(command.teamId),
        startedBy,
      );

      if (!member) {
        return null;
      }

      const { workspaceId, teamId } = member;
      const agent = nonEmpty(command.agentId)
        ? await this.agentOf(teamId, command.agentId)
        : null;
      const harness =
        agent?.harness ??
        HarnessCatalogue.of(
          this.launch.catalogue().map((each) => HarnessId.of(each.id)),
        ).chosen(command.harness);

      const attachments = await this.files.handedOver(
        workspaceId,
        command.attachments,
      );
      const traces = await this.traces.shared(command.traces);
      const targetStation = nonEmpty(command.targetStation)
        ? await this.targetStationOf(command.targetStation)
        : null;
      const chat = Chat.start({
        workspaceId,
        teamId,
        lines: await this.lines.ofTeam(teamId),
        startedBy,
        agent: agent?.id ?? null,
        harness,
        model: agent?.harness ? agent.model : modelOf(command.model),
        effort: agent?.harness ? agent.effort : effortOf(command.effort),
        repositories: command.repositories.map((each) => Repository.of(each)),
        body: ChatMessageBody.fromInput(
          command.body,
          attachments,
          traces,
          targetStation,
        ),
        attachments,
        traces,
        targetStation,
        timeZone: command.timeZone,
        now: this.clock.now(),
        newId: () => this.ids.generate(),
      });

      const started = await this.transaction.inTransaction(async () => {
        const taken = await this.dispatch.takenUp(chat);
        await this.chats.add(taken);
        await this.files.takenIn(workspaceId, attachments);

        return taken;
      });

      return started.id.value;
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }

  private async agentOf(teamId: TeamId, agentId: string): Promise<TeamAgent> {
    const agent = await this.agents.find(AgentId.of(agentId));

    if (!agent?.teamId.equals(teamId)) {
      throw new UnknownChatAgentError(agentId);
    }

    return agent;
  }

  private async targetStationOf(stationId: string): Promise<TargetStation> {
    const id = StationId.of(stationId);
    const line = await this.lines.findByStation(id);
    const station = line?.stationAt(id);

    if (!line || !station) {
      throw new UnknownStationError(stationId);
    }

    return TargetStation.at(line, station);
  }
}
