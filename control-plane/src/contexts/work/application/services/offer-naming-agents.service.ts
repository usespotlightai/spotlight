import type { TeamDirectoryPort } from '@identity/application/ports/team-directory.port';
import type { WorkspaceDirectoryPort } from '@identity/application/ports/workspace-directory.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { AgentInbox } from '@work/application/services/agent-inbox.service';

const WORKSPACES_AT_ONCE = 100;

/** Tells the teams from before named agents that they can have one. Each team hears it once. */
export class OfferNamingAgents {
  constructor(
    private readonly workspaces: WorkspaceDirectoryPort,
    private readonly teams: TeamDirectoryPort,
    private readonly inbox: AgentInbox,
    private readonly transaction: TransactionPort,
  ) {}

  async everywhere(): Promise<void> {
    let after: string | null = null;

    do {
      const page = await this.workspaces.list({
        after,
        limit: WORKSPACES_AT_ONCE,
        since: null,
      });

      for (const workspace of page.items) {
        for (const team of await this.teams.inWorkspace(workspace.id)) {
          await this.transaction.inTransaction(() =>
            this.inbox.offerNaming(workspace.id, team.id),
          );
        }
      }

      after = page.next;
    } while (nonEmpty(after));
  }
}
