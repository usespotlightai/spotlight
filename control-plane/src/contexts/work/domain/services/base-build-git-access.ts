import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { RepositoryName } from '@work/domain/value-objects/repository-name.vo';

const FETCH = 'git-upload-pack';

export const BaseBuildGitAccess = {
  mayCall(service: string): boolean {
    return service === FETCH;
  },

  repositoryOf(
    line: LineMap,
    name: string,
    ordered: readonly Repository[],
  ): Repository | null {
    const named = RepositoryName.parsed(name);
    const repository = named
      ? (ordered.find((each) => named.names(each)) ?? null)
      : null;

    return repository && line.names(repository) ? repository : null;
  },
};
