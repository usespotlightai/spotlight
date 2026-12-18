import type { RepositoryGitPort } from '@github/application/ports/repository-git.port';
import type { WorkspaceConnectionsPort } from '@github/application/ports/workspace-connections.port';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type {
  BaseGitAnswerDto,
  GitCallDto,
  GitService,
} from '@work/application/dto/git-call.dto';
import type {
  BaseBuildFetchesPort,
  HostCredential,
} from '@work/application/ports/base-build-fetches.port';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import { unansweredAnswerFor } from '@work/application/services/github-unanswered-answer';
import { BaseBuildGitAccess } from '@work/domain/services/base-build-git-access';

const UNKNOWN: BaseGitAnswerDto = { outcome: 'unknown' };

export class CarryBaseGitCall {
  constructor(
    private readonly builds: BaseBuildFetchesPort,
    private readonly lines: LineMapsPort,
    private readonly workspaces: WorkspaceConnectionsPort,
    private readonly git: RepositoryGitPort,
  ) {}

  async carry(
    credential: HostCredential,
    buildId: string,
    repo: string,
    service: GitService,
    call: GitCallDto,
  ): Promise<BaseGitAnswerDto> {
    try {
      const build = await this.builds.fetching(credential, buildId);

      if (build.kind !== 'fetching') {
        return build.kind === 'unauthorized'
          ? { outcome: 'unauthorized' }
          : UNKNOWN;
      }

      if (!BaseBuildGitAccess.mayCall(service)) {
        return UNKNOWN;
      }

      const line = await this.lines.find(build.lineId);
      const repository =
        line && line.workspaceId.equals(build.workspaceId)
          ? BaseBuildGitAccess.repositoryOf(line, repo, build.repositories)
          : null;

      if (
        !repository ||
        !(await this.workspaces.isConnected(build.workspaceId))
      ) {
        return UNKNOWN;
      }

      const answer = await this.git
        .call(build.workspaceId, repository, {
          method: call.method,
          path: call.path,
          search: call.search,
          headers: call.headers,
          body: call.body,
        })
        .catch(unansweredAnswerFor);

      return {
        outcome: 'answered',
        answer: {
          status: answer.status,
          headers: answer.headers,
          body: answer.body,
        },
      };
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
