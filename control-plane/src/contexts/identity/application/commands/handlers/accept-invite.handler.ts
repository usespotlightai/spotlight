import type { AcceptInviteCommand } from '@identity/application/commands/accept-invite.command';
import type { JoinedWorkspaceDto } from '@identity/application/dto/invite.dto';
import type { WorkspaceInviteRepository } from '@identity/domain/repositories/workspace-invite.repository';
import type { WorkspaceRepository } from '@identity/domain/repositories/workspace.repository';
import { EmailAddress } from '@identity/domain/value-objects/email-address.vo';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import type { TokenIssuer } from '@shared-kernel/application/ports/token-issuer.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { TokenHash } from '@shared-kernel/domain/value-objects/token-hash.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

export class AcceptInviteHandler implements CommandHandlerPort<
  AcceptInviteCommand,
  JoinedWorkspaceDto | null
> {
  constructor(
    private readonly invites: WorkspaceInviteRepository,
    private readonly workspaces: WorkspaceRepository,
    private readonly tokens: TokenIssuer,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
  ) {}

  async execute(
    command: AcceptInviteCommand,
  ): Promise<JoinedWorkspaceDto | null> {
    try {
      return await this.transaction.inTransaction(() => this.accepted(command));
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }

  private async accepted(
    command: AcceptInviteCommand,
  ): Promise<JoinedWorkspaceDto | null> {
    const invite = await this.invites.withToken(
      TokenHash.of(this.tokens.hash(command.token)),
    );

    if (!invite) {
      return null;
    }

    const workspace = await this.workspaces.findForTransaction(
      invite.workspaceId,
    );
    if (!workspace) {
      return null;
    }

    await this.invites.save(
      invite.acceptBySomeone({
        who: UserId.of(command.viewerId),
        signedInAs: EmailAddress.of(command.viewerEmail),
        workspace,
        now: this.clock.now(),
      }),
    );

    return { workspaceSlug: workspace.slug.value };
  }
}
