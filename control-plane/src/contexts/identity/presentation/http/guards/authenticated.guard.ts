import {
  SESSION_READER,
  type SessionReaderPort,
} from '@identity/application/ports/session-reader.port';
import {
  WORKSPACE_TOKEN_IDENTITY,
  type WorkspaceTokenIdentityPort,
} from '@identity/application/ports/workspace-token-identity.port';
import {
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { basicPasswordIn, bearerIn } from '@platform/http/bearer';
import { ADMIN_ONLY } from '@platform/http/decorators/admin-only.decorator';
import {
  ALLOW_ANONYMOUS,
  READS_SESSION_IF_ANY,
} from '@platform/http/decorators/allow-anonymous.decorator';
import { ALLOW_BASIC_CREDENTIALS } from '@platform/http/decorators/allow-basic-credentials.decorator';
import { ALLOW_WORKSPACE_TOKENS } from '@platform/http/decorators/allow-workspace-tokens.decorator';
import {
  REQUEST_PRINCIPAL,
  type RequestWithPrincipal,
} from '@platform/http/decorators/current-principal.decorator';
import {
  REQUEST_USER,
  type RequestWithUser,
} from '@platform/http/decorators/current-user.decorator';
import { MACHINE_ONLY } from '@platform/http/decorators/machine-only.decorator';
import type { RequestHeaders } from '@platform/http/request-headers';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { PersonPrincipal } from '@shared-kernel/domain/value-objects/principal.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

// A saved request names the person who made it, because another person can be signed in when it is sent.
const MEANT_FOR = 'spotlight-user';

type AuthenticatedRequest = { headers: RequestHeaders } & RequestWithUser &
  RequestWithPrincipal;

@Injectable()
export class AuthenticatedGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(SESSION_READER) private readonly sessions: SessionReaderPort,
    @Inject(WORKSPACE_TOKEN_IDENTITY)
    private readonly tokens: WorkspaceTokenIdentityPort,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const marked = (marker: symbol) =>
      this.reflector.getAllAndOverride<boolean | undefined>(marker, [
        context.getHandler(),
        context.getClass(),
      ]) === true;

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();

    if (marked(ALLOW_ANONYMOUS) && marked(READS_SESSION_IF_ANY)) {
      const user = await this.sessions.read(request.headers);

      if (user) {
        request[REQUEST_USER] = user;
        request[REQUEST_PRINCIPAL] = PersonPrincipal.of(UserId.of(user.id));
      }

      return true;
    }

    if (marked(ALLOW_ANONYMOUS) || marked(MACHINE_ONLY) || marked(ADMIN_ONLY)) {
      return true;
    }

    const { authorization } = request.headers;
    const presented = typeof authorization === 'string' ? authorization : '';
    const bearer =
      bearerIn(presented) ??
      (marked(ALLOW_BASIC_CREDENTIALS)
        ? basicPasswordIn(presented)
        : undefined);

    if (presented !== '' && !nonEmpty(bearer)) {
      throw new UnauthorizedException(
        marked(ALLOW_BASIC_CREDENTIALS)
          ? 'The Authorization header must use the Bearer scheme, or the Basic scheme with the token as the password.'
          : 'The Authorization header must use the Bearer scheme.',
      );
    }

    if (nonEmpty(bearer) && marked(ALLOW_WORKSPACE_TOKENS)) {
      const principal = await this.tokens.authenticate(bearer);

      if (principal) {
        request[REQUEST_PRINCIPAL] = principal;

        return true;
      }
    }

    const user = nonEmpty(bearer)
      ? await this.sessions.readBearer(bearer)
      : await this.sessions.read(request.headers);

    if (!user && nonEmpty(bearer) && marked(ALLOW_WORKSPACE_TOKENS)) {
      throw new UnauthorizedException(
        'The token is unknown, expired or revoked.',
      );
    }

    if (!user && nonEmpty(bearer)) {
      throw new UnauthorizedException(
        'The token is not a current login. Workspace tokens cannot call this route.',
      );
    }

    if (!user) {
      throw new UnauthorizedException(
        'Sign in to continue. Your session is missing or has expired.',
      );
    }

    const meant = request.headers[MEANT_FOR];

    if (typeof meant === 'string' && meant !== user.id) {
      throw new UnauthorizedException(
        'Another person is signed in now. Sign in again to send this request.',
      );
    }

    request[REQUEST_USER] = user;
    request[REQUEST_PRINCIPAL] = PersonPrincipal.of(UserId.of(user.id));

    return true;
  }
}
