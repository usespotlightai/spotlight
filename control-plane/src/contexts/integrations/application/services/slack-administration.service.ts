import type {
  WorkspaceAccessPort,
  WorkspaceMembership,
} from '@identity/application/ports/workspace-access.port';
import { SlackAdminOnlyError } from '@integrations/domain/exceptions/slack-admin-only.error';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

/** Who may change how a workspace is connected to Slack. */
export class SlackAdministration {
  constructor(private readonly access: WorkspaceAccessPort) {}

  // Null for one who does not see the workspace.
  async of(
    slug: string,
    viewerId: string,
  ): Promise<WorkspaceMembership | null> {
    const membership = await this.access.inWorkspace(slug, UserId.of(viewerId));

    if (membership && !membership.isAdmin) {
      throw new SlackAdminOnlyError();
    }

    return membership;
  }
}
