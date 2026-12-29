import type { RepositoryGitPort } from '@github/application/ports/repository-git.port';
import type { WorkspaceConnectionsPort } from '@github/application/ports/workspace-connections.port';
import type { RunnerLeasesPort } from '@runners/application/ports/runner-leases.port';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import type {
  GitAnswerDto,
  GitCallDto,
  GitService,
} from '@work/application/dto/git-call.dto';
import type {
  Push,
  ReceivePackPort,
} from '@work/application/ports/receive-pack.port';
import type {
  ReviewWorkAccessPort,
  LeasedReviewWork,
} from '@work/application/ports/review-work-access.port';
import { unansweredAnswerFor } from '@work/application/services/github-unanswered-answer';
import type { LaterPushHook } from '@work/application/services/later-push-hook';
import type { RunWork } from '@work/application/services/run-work';
import type {
  CheckedRepository,
  RunWorks,
} from '@work/application/services/run-works.service';
import { WorkNotLeasedError } from '@work/domain/exceptions/work-not-leased.error';
import { ReviewGitAccess } from '@work/domain/services/review-git-access';
import type { CommitSha } from '@work/domain/value-objects/commit-sha.vo';
import type { RefUpdate } from '@work/domain/value-objects/ref-update.vo';

const PUSH = 'git-receive-pack';
// A runner from before hooks heard of later pushes does not set it, and its pushes go on as they did.
const LISTS_FILES_HEADER = 'spotlight-lists-push-files';
const OK = 200;
const HEADS_ATTEMPTS = 3;
const HEADS_PAUSE_MS = 2_000;

interface AllowedRepository extends CheckedRepository {
  readonly work: RunWork | null;
}

export class CarryGitCall {
  readonly #settling = new Set<Promise<void>>();
  readonly #stopping = new AbortController();

  constructor(
    private readonly works: RunWorks,
    private readonly workspaces: WorkspaceConnectionsPort,
    private readonly git: RepositoryGitPort,
    private readonly reviewing: ReviewWorkAccessPort,
    private readonly leases: RunnerLeasesPort,
    private readonly receivePack: ReceivePackPort,
    private readonly laterPushes: LaterPushHook,
    private readonly clock: ClockPort,
    private readonly logger: LoggerPort,
  ) {}

  async carry(
    workId: string,
    runnerId: string,
    repo: string,
    service: GitService,
    call: GitCallDto,
  ): Promise<GitAnswerDto | null> {
    const allowed = await this.allowedRepository(
      workId,
      runnerId,
      repo,
      service,
    ).catch(rethrowAsApplicationError);

    if (!allowed) {
      return null;
    }

    if (!(await this.workspaces.isConnected(allowed.workspaceId))) {
      return null;
    }

    const checked =
      service === PUSH && call.method === 'POST' && allowed.work?.limitsPushes
        ? await this.checkedPush(workId, allowed.work, allowed.repository, call)
        : { kind: 'carry' as const, call, push: null };

    if (checked.kind === 'answer') {
      return checked.answer;
    }

    const { push } = checked;
    const work = allowed.work;
    const pushing = push !== null && work !== null ? { push, work } : null;

    if (pushing && pushing.push.updates.length > 0) {
      await pushing.work.pushing();
    }

    // Read beside the push, not before it, so a push GitHub reports waits on no extra read.
    const before =
      pushing && push?.updates.some((each) => !each.deletes)
        ? this.headsOf(allowed, pushing.push)
        : null;
    const unknown = (): void => {
      if (pushing && before) {
        this.settling(this.landed(allowed, pushing.work, pushing.push, before));
      }
    };
    const answered = await this.git
      .call(allowed.workspaceId, allowed.repository, {
        method: checked.call.method,
        path: checked.call.path,
        search: checked.call.search,
        headers: checked.call.headers,
        body: checked.call.body,
      })
      .catch((error: unknown) => {
        unknown();
        return unansweredAnswerFor(error);
      });

    const answer =
      pushing !== null && answered.status === OK
        ? pushing.push.reported(answered, {
            accepted: (updates) => this.kept(allowed, pushing.work, updates),
            unknown: async () => {
              unknown();
            },
          })
        : answered;

    return {
      status: answer.status,
      headers: answer.headers,
      body: answer.body,
    };
  }

  private async kept(
    allowed: AllowedRepository,
    work: RunWork,
    updates: readonly RefUpdate[],
  ): Promise<void> {
    await work.pushed(allowed.repository, updates).catch((error: unknown) => {
      this.logger.error(
        {
          err: error,
          workspaceId: allowed.workspaceId.value,
          repository: allowed.repository.value,
        },
        'Could not keep the commit a task run pushed',
      );
    });
  }

  // Waits for every push with no report to be settled, and stops waiting for GitHub to apply them.
  async onModuleDestroy(): Promise<void> {
    this.#stopping.abort();
    await Promise.allSettled(this.#settling);
  }

  private settling(work: Promise<void>): void {
    const settled = work.finally(() => this.#settling.delete(settled));
    this.#settling.add(settled);
  }

  // Read alongside the push, so a push whose report is lost can be proven to have moved its ref. Null when the heads could not be read.
  private headsOf(
    allowed: AllowedRepository,
    push: Push,
  ): Promise<ReadonlyMap<string, CommitSha> | null> {
    const read = this.git
      .call(allowed.workspaceId, allowed.repository, push.headsCall)
      .then((heads) => (heads.status === OK ? push.heads(heads) : null))
      .catch(() => null);
    this.settling(read.then(() => undefined));

    return read;
  }

  // GitHub may have applied a push whose report was lost, perhaps only after a while. Keep each update whose ref moved from its `from` to its `to`.
  // It never throws, and runs apart from the git call it settles.
  private async landed(
    allowed: AllowedRepository,
    work: RunWork,
    push: Push,
    reading: Promise<ReadonlyMap<string, CommitSha> | null>,
  ): Promise<void> {
    const before = await reading;
    let read = false;

    for (let attempt = 1; before && attempt <= HEADS_ATTEMPTS; attempt++) {
      if (attempt > 1) {
        await this.clock.sleep(HEADS_PAUSE_MS, this.#stopping.signal);
      }

      if (this.#stopping.signal.aborted) {
        break;
      }

      const after = await this.headsOf(allowed, push);
      const landed = after
        ? push.updates.filter((each) =>
            each.landedBetween(
              before.get(each.ref) ?? null,
              after.get(each.ref) ?? null,
            ),
          )
        : [];

      if (landed.length > 0) {
        await this.kept(allowed, work, landed);
        return;
      }

      read ||= after !== null;
    }

    if (!before || !read) {
      this.logger.warn(
        {
          workspaceId: allowed.workspaceId.value,
          repository: allowed.repository.value,
        },
        'Could not read whether a push with no report landed',
      );
    }
  }

  private async checkedPush(
    runId: string,
    work: RunWork,
    repository: Repository,
    call: GitCallDto,
  ): Promise<
    | {
        readonly kind: 'carry';
        readonly call: GitCallDto;
        readonly push: Push;
      }
    | { readonly kind: 'answer'; readonly answer: GitAnswerDto }
  > {
    const read = await this.receivePack.read(call);

    if (read.kind === 'unreadable') {
      return { kind: 'answer', answer: read.answer };
    }

    const { updates } = read.push;
    const refusal =
      (await work.pushRefusal(repository, updates)) ??
      (call.headers[LISTS_FILES_HEADER] !== undefined
        ? await this.laterPushes.refusal({
            runId: RunId.of(runId),
            workspaceId: work.workspaceId,
            repository,
            updates,
          })
        : null);

    return nonEmpty(refusal)
      ? { kind: 'answer', answer: await read.push.refused(refusal) }
      : { kind: 'carry', call: read.push.call, push: read.push };
  }

  private async allowedRepository(
    workId: string,
    runnerId: string,
    repo: string,
    service: GitService,
  ): Promise<AllowedRepository | null> {
    const runner = RunnerId.of(runnerId);
    const held = await this.leases.leaseOf(runner);

    return held && held.kind !== 'run' && ReviewGitAccess.mayCall(service)
      ? this.reviewWorkRepository(
          { kind: held.kind, id: held.id },
          workId,
          runner,
          repo,
        )
      : this.runRepository(workId, runnerId, repo, service);
  }

  private async runRepository(
    workId: string,
    runnerId: string,
    repo: string,
    service: GitService,
  ): Promise<AllowedRepository | null> {
    const leased = await this.works.leasedRunWork(workId, runnerId);

    if (!leased) {
      await this.works.leasedBy(workId, runnerId);

      return null;
    }

    const { work } = leased;
    const repository = work ? await work.repositoryNamed(repo, service) : null;

    return work && repository
      ? { workspaceId: work.workspaceId, repository, work }
      : null;
  }

  private async reviewWorkRepository(
    held: { readonly kind: 'check' | 'diff'; readonly id: string },
    workId: string,
    runner: RunnerId,
    repo: string,
  ): Promise<AllowedRepository | null> {
    const leased =
      held.id === workId
        ? await this.reviewing.leasedWork(held, runner, this.clock.now())
        : null;

    if (!leased) {
      throw new WorkNotLeasedError(workId);
    }

    return this.reviewedRepository(leased, repo);
  }

  private async reviewedRepository(
    leased: LeasedReviewWork,
    repo: string,
  ): Promise<AllowedRepository | null> {
    const found = leased.runId
      ? await this.works.repositoryForCheck(leased.runId, repo)
      : leased.taskId
        ? await this.works.repositoryForTask(leased.taskId, repo)
        : null;

    if (!found) {
      return null;
    }

    return ReviewGitAccess.mayRead(leased.repository, found.repository)
      ? { ...found, work: null }
      : null;
  }
}
