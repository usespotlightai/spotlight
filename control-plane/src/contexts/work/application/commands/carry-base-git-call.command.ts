import type {
  GitCallDto,
  GitService,
} from '@work/application/dto/git-call.dto';
import type { HostCredential } from '@work/application/ports/base-build-fetches.port';

export class CarryBaseGitCallCommand {
  constructor(
    readonly credential: HostCredential,
    readonly buildId: string,
    readonly repo: string,
    readonly service: GitService,
    readonly call: GitCallDto,
  ) {}
}
