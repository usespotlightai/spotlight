import { ExpectsDeliveryQuery } from '@integrations/application/queries/expects-delivery.query';
import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { QueryBus } from '@nestjs/cqrs';
import { needsPlace } from '@platform/http/interceptors/large-body.interceptor';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { Request } from 'express';

interface Addressed {
  readonly slug?: string;
  readonly teamKey?: string;
  readonly integration: string;
}

/** Keeps out a large delivery that nobody can have signed, so it takes no place from one that somebody did. */
@Injectable()
export class ExpectedDeliveryGuard implements CanActivate {
  constructor(private readonly queryBus: QueryBus) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request<Addressed>>();

    if (!needsPlace(request)) {
      return true;
    }

    const { slug, teamKey, integration } = request.params;
    const expected = await this.queryBus.execute<ExpectsDeliveryQuery, boolean>(
      new ExpectsDeliveryQuery(
        integration,
        nonEmpty(slug) && nonEmpty(teamKey) ? { slug, teamKey } : null,
        request.headers,
      ),
    );

    if (!expected) {
      throw new UnauthorizedException();
    }

    return true;
  }
}
