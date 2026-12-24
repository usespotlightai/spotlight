import type { RunnerAuthenticatorPort } from '@runners/application/ports/runner-authenticator.port';
import type { RunnersPort } from '@runners/application/ports/runners.port';
import type { ClaimHostCallCommand } from '@runs/application/commands/host-call.commands';
import type { HostCallClaimDto } from '@runs/application/dto/host-call.dto';
import type { LongPoll } from '@runs/application/services/long-poll';
import type { NetworkCallClaims } from '@runs/application/services/network-call-claims.service';
import { CallingHost } from '@runs/domain/value-objects/calling-host.vo';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import type { TokenIssuer } from '@shared-kernel/application/ports/token-issuer.port';
import { callsIn } from '@shared-kernel/application/ports/work-signals.port';
import { TokenHash } from '@shared-kernel/domain/value-objects/token-hash.vo';

export class ClaimHostCallHandler implements CommandHandlerPort<
  ClaimHostCallCommand,
  HostCallClaimDto
> {
  constructor(
    private readonly authenticator: RunnerAuthenticatorPort,
    private readonly runners: RunnersPort,
    private readonly calls: NetworkCallClaims,
    private readonly clock: ClockPort,
    private readonly polls: LongPoll,
    private readonly tokens: TokenIssuer,
  ) {}

  async execute(command: ClaimHostCallCommand): Promise<HostCallClaimDto> {
    try {
      const authenticated = await this.authenticator.authenticate(
        command.credential,
      );

      if (!authenticated) {
        return { outcome: 'unauthorized' };
      }

      const host = CallingHost.of(command.host);

      if (!(await this.runners.reports(authenticated.source, host.value))) {
        return { outcome: 'host-unreported' };
      }

      const secretsToken = this.tokens.issue();
      const claimed = await this.polls.polled(
        () =>
          this.calls.next(
            authenticated.workspaceId,
            host,
            authenticated.offer,
            this.clock.now(),
            TokenHash.of(secretsToken.hash),
          ),
        [callsIn(authenticated.workspaceId.value)],
      );

      if (!claimed) {
        return { outcome: 'nothing' };
      }

      const { request } = claimed;

      return {
        outcome: 'claimed',
        call: {
          id: claimed.id.value,
          method: request.method,
          url: request.url,
          headers: request.headers,
          body: Buffer.from(request.body).toString('base64'),
          timeoutMs: claimed.timeoutAt(this.clock.now()),
          secretsToken: claimed.secretsClaim ? secretsToken.token : null,
        },
      };
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
