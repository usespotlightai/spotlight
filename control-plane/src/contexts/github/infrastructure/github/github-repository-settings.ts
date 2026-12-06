import {
  REPOSITORY_ACCESS,
  type RepositoryAccessPort,
} from '@github/application/ports/repository-access.port';
import type { RepositorySettingsPort } from '@github/application/ports/repository-settings.port';
import type { RepositoryVisibility } from '@github/domain/value-objects/repository-visibility.vo';
import { answered, call } from '@github/infrastructure/github/github.rest';
import { Inject, Injectable } from '@nestjs/common';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

interface RepositoryAnswer {
  readonly default_branch: string;
}

interface VisibilityAnswer {
  readonly private: boolean;
}

@Injectable()
export class GitHubRepositorySettings implements RepositorySettingsPort {
  constructor(
    @Inject(REPOSITORY_ACCESS)
    private readonly access: RepositoryAccessPort,
  ) {}

  async defaultBranchNameOf(
    workspaceId: WorkspaceId,
    repository: Repository,
  ): Promise<string> {
    return (
      await this.repositoryAnswer(repository, await this.tokenFor(workspaceId))
    ).default_branch;
  }

  private async repositoryAnswer(
    repository: Repository,
    token: string,
  ): Promise<RepositoryAnswer> {
    return answered<RepositoryAnswer>(
      await call(this.at(repository), token),
      `GitHub would not return the default branch of ${repository.value}`,
    );
  }

  async visibilityOf(
    workspaceId: WorkspaceId,
    repository: Repository,
  ): Promise<RepositoryVisibility> {
    const found = await answered<VisibilityAnswer>(
      await call(this.at(repository), await this.tokenFor(workspaceId)),
      `GitHub would not return the visibility of ${repository.value}`,
    );

    return typeof found.private === 'boolean' && !found.private
      ? 'public'
      : 'private';
  }

  private at(repository: Repository): string {
    return `/repos/${repository.owner}/${repository.name}`;
  }

  private async tokenFor(workspaceId: WorkspaceId): Promise<string> {
    const { password } = await this.access.credential(workspaceId);

    return password;
  }
}
