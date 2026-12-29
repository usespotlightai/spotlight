import type {
  ChangeAgentCommand,
  WrittenAgentChanges,
} from '@agents/application/commands/change-agent.command';
import type { HarnessesPort } from '@agents/application/ports/harnesses.port';
import type { ChangeAgent } from '@agents/application/services/change-agent.service';
import type { AgentChanges } from '@agents/domain/aggregates/agent.aggregate';
import { InvalidAgentError } from '@agents/domain/exceptions/invalid-agent.error';
import type { AgentRepository } from '@agents/domain/repositories/agent.repository';
import { AgentLook } from '@agents/domain/value-objects/agent-look.vo';
import { AgentName } from '@agents/domain/value-objects/agent-name.vo';
import { AgentPrompt } from '@agents/domain/value-objects/agent-prompt.vo';
import { AgentRole } from '@agents/domain/value-objects/agent-role.vo';
import { MonthlyCeiling } from '@agents/domain/value-objects/monthly-ceiling.vo';
import { ToolGrant } from '@agents/domain/value-objects/tool-grant.vo';
import type { StationReferenceLocksPort } from '@lines/application/ports/station-reference-locks.port';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { Effort } from '@shared-kernel/domain/value-objects/effort.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { HarnessModel } from '@shared-kernel/domain/value-objects/harness-model.vo';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';

const changesOf = (written: WrittenAgentChanges): AgentChanges => ({
  ...(written.name !== undefined && { name: AgentName.of(written.name) }),
  ...(written.role !== undefined && { role: AgentRole.of(written.role) }),
  ...(written.avatar && { look: AgentLook.of(written.avatar) }),
  ...(written.prompt !== undefined && {
    prompt: AgentPrompt.of(written.prompt),
  }),
  ...(written.harness !== undefined && {
    harness: HarnessId.of(written.harness),
  }),
  ...(written.model !== undefined && {
    model: written.model === null ? null : HarnessModel.of(written.model),
  }),
  ...(written.effort !== undefined && {
    effort: written.effort === null ? null : Effort.of(written.effort),
  }),
  ...(written.tools && { tools: written.tools.map(ToolGrant.of) }),
  ...(written.lines && { lines: written.lines.map(LineKey.of) }),
  ...(written.monthlyCeiling !== undefined && {
    monthlyCeiling: MonthlyCeiling.of(written.monthlyCeiling),
  }),
});

export class ChangeAgentHandler implements CommandHandlerPort<
  ChangeAgentCommand,
  boolean
> {
  constructor(
    private readonly changing: ChangeAgent,
    private readonly harnesses: HarnessesPort,
    private readonly agents: AgentRepository,
    private readonly locks: StationReferenceLocksPort,
    private readonly transaction: TransactionPort,
  ) {}

  async execute(command: ChangeAgentCommand): Promise<boolean> {
    try {
      const id = AgentId.of(command.agentId);
      const changes = changesOf(command.changes);

      this.assertKnown(changes.harness);

      return await this.transaction.inTransaction(async () => {
        if (changes.tools) {
          await this.lockReferencesOf(id);
        }

        return this.changing.change(
          id,
          command.actor,
          (agent, standing, made) => agent.change(changes, standing, made),
        );
      });
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }

  // An integration that loses a tool waits until the agent is saved, and then sees what the agent uses.
  private async lockReferencesOf(id: AgentId): Promise<void> {
    const agent = await this.agents.withId(id);

    if (agent) {
      await this.locks.lock(agent.teamId);
    }
  }

  private assertKnown(harness: HarnessId | undefined): void {
    const known = this.harnesses.known();

    if (harness && !known.some((each) => each.equals(harness))) {
      throw new InvalidAgentError(
        ['harness'],
        `must be one of ${known.map((each) => each.value).join(', ')}`,
      );
    }
  }
}
