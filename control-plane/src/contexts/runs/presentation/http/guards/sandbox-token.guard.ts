import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { bearerIn } from '@platform/http/bearer';
import { SandboxArchives } from '@runs/application/services/sandbox-archives.service';

interface FromSandbox {
  readonly headers: { readonly authorization?: string };
  readonly params: { readonly sandboxId: string };
}

/** Lets in only the sandbox that the address names, before the body of the request is read. */
@Injectable()
export class SandboxTokenGuard implements CanActivate {
  constructor(private readonly sandboxes: SandboxArchives) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const { headers, params } = context
      .switchToHttp()
      .getRequest<FromSandbox>();

    if (
      !(await this.sandboxes.authenticated(
        params.sandboxId,
        bearerIn(headers.authorization),
      ))
    ) {
      throw new NotFoundException(
        'Missing, wrong or no longer valid sandbox token, or not this sandbox',
      );
    }

    return true;
  }
}
