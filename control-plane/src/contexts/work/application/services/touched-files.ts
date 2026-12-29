import type { PullRequestPort } from '@github/application/ports/pull-request.port';
import type { RunJournalReadingsPort } from '@runs/application/ports/run-journal-readings.port';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { RunJournalReaderPort } from '@work/application/ports/run-journal-reader.port';
import type { TouchedFile } from '@work/application/ports/team-memories.port';
import type { Task } from '@work/domain/aggregates/task.aggregate';
import { filesChangedIn } from '@work/domain/services/files-changed-in';
import { repositoriesForTask } from '@work/domain/services/task-checkouts';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';

const MAX_WAIT_MS = 5_000;

const distinctFiles = (files: readonly TouchedFile[]): TouchedFile[] => [
  ...new Map(
    files.map((each) => [`${each.repository.value}:${each.path}`, each]),
  ).values(),
];

export class TouchedFiles {
  constructor(
    private readonly journals: RunJournalReaderPort,
    private readonly pullRequests: PullRequestPort,
    private readonly logger: LoggerPort,
    private readonly clock: ClockPort,
    private readonly readings: RunJournalReadingsPort,
  ) {}

  async onTask(task: Task, line: LineMap): Promise<readonly TouchedFile[]> {
    const repositories = repositoriesForTask(task, line);
    const earlier = await this.earlierRuns(task, repositories);
    const pulled: TouchedFile[] = [];

    for (const each of task.pullRequests) {
      pulled.push(...(await this.pullRequestFiles(task, each)));
    }

    return distinctFiles([...earlier, ...pulled]);
  }

  private async earlierRuns(
    task: Task,
    repositories: readonly Repository[],
  ): Promise<TouchedFile[]> {
    return (await this.journals.changesOfTask(task.id)).flatMap((changes) =>
      filesChangedIn(this.readings.workingCopyPathsIn(changes), repositories),
    );
  }

  private async pullRequestFiles(
    task: Task,
    url: PullRequestUrl,
  ): Promise<TouchedFile[]> {
    const repository = url.repository;

    if (!repository) {
      return [];
    }

    const answered = new AbortController();

    try {
      const changed = await Promise.race([
        this.pullRequests.changedIn(task.workspaceId, repository, url),
        this.clock.sleep(MAX_WAIT_MS, answered.signal).then(() => null),
      ]);

      if (!changed) {
        throw new Error('GitHub took too long to answer');
      }

      return changed.paths.map((path) => ({ repository, path }));
    } catch (error) {
      this.logger.warn(
        { err: error, taskId: task.id.value, pullRequest: url.value },
        'Briefing without the pull request’s files, which GitHub did not send',
      );
      return [];
    } finally {
      answered.abort();
    }
  }
}
