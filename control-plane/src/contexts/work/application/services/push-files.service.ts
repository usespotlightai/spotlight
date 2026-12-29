import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type {
  PushedRefDto,
  PushFilesDto,
  WantedPushFilesDto,
} from '@work/application/dto/push-files.dto';
import type {
  LaterPushHook,
  RunPush,
} from '@work/application/services/later-push-hook';
import type { RunWorks } from '@work/application/services/run-works.service';
import { WorkNotLeasedError } from '@work/domain/exceptions/work-not-leased.error';
import { FilesOfPush } from '@work/domain/value-objects/files-of-push.vo';
import { RefUpdate } from '@work/domain/value-objects/ref-update.vo';

/** Tells a runner which files of a push the hooks of a team ask about, and takes the lists it sends. */
export class PushFiles {
  constructor(
    private readonly works: RunWorks,
    private readonly hook: LaterPushHook,
  ) {}

  async wanted(
    runId: string,
    runnerId: string,
    repo: string,
    updates: readonly PushedRefDto[],
  ): Promise<readonly WantedPushFilesDto[]> {
    const push = await this.pushOf(runId, runnerId, repo, updates);

    return push ? this.hook.wanted(push) : [];
  }

  async told(
    runId: string,
    runnerId: string,
    repo: string,
    pushes: readonly PushFilesDto[],
  ): Promise<void> {
    const push = await this.pushOf(runId, runnerId, repo, pushes);

    if (push) {
      await this.hook.told(
        push,
        new Map(pushes.map((each) => [each.ref, FilesOfPush.listed(each)])),
      );
    }
  }

  // Null for a push that Spotlight refuses anyway, so no hook is asked about it.
  private async pushOf(
    runId: string,
    runnerId: string,
    repo: string,
    pushed: readonly PushedRefDto[],
  ): Promise<RunPush | null> {
    const work = await this.works.workLeasedBy(runId, runnerId);

    if (!work) {
      throw new WorkNotLeasedError(runId);
    }

    if (!work.limitsPushes) {
      return null;
    }

    const repository = await work.repositoryNamed(repo, 'git-receive-pack');
    const updates = pushed.map(({ ref, from, to, keepsCommits }) =>
      RefUpdate.of({ ref, from, to, rewrites: !keepsCommits }),
    );

    return repository && (await work.pushRefusal(repository, updates)) === null
      ? {
          runId: RunId.of(runId),
          workspaceId: work.workspaceId,
          repository,
          updates,
        }
      : null;
  }
}
