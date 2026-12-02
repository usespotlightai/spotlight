import type {
  CheckRunsPort,
  FailedCheckDto,
  HeadChecksDto,
  HeadStateDto,
} from '@github/application/ports/check-runs.port';
import type { RepositoryAccessPort } from '@github/application/ports/repository-access.port';
import { HeadChecks } from '@github/domain/services/head-checks';
import { answered, call } from '@github/infrastructure/github/github.rest';
import { InvalidPullRequestError } from '@shared-kernel/domain/exceptions/invalid-pull-request.error';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { z } from 'zod';

const ACTIONS = 'github-actions';

const RUNS_PER_PAGE = 100;

const MAX_PAGES = 10;

const SUITE_TIMEOUT_MS = 5_000;

const SUITE_DETAILS_TIMEOUT_MS = 30_000;

const LOGS_READ = 5;

const LOG_LINES = 200;

const LOG_CHARACTERS = 16_000;

const LOG_KEPT_WHILE_READING = LOG_CHARACTERS * 4;

const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T[\d:.]+Z ?/;

// oxlint-disable-next-line no-control-regex -- matches terminal control codes
const TERMINAL_CODE = /\u001b\[[\d;?]*[A-Za-z]/g;

const ERROR_ANNOTATION = '##[error]';

interface CheckRun {
  readonly id: number;
  readonly name: string;
  readonly status?: string | null;
  readonly conclusion: string | null;
  readonly html_url?: string | null;
  readonly app?: { readonly slug?: string } | null;
  readonly output?: {
    readonly title?: string | null;
    readonly summary?: string | null;
  } | null;
}

interface CheckRuns {
  readonly total_count: number;
  readonly check_runs: readonly CheckRun[];
}

const JOB = z.object({
  steps: z
    .array(z.object({ name: z.string(), conclusion: z.string().nullish() }))
    .optional(),
});

const readingOf = (run: CheckRun) => ({
  status: run.status ?? null,
  conclusion: run.conclusion,
});

const failed = (runs: readonly CheckRun[]): readonly CheckRun[] =>
  runs.filter((run) => HeadChecks.failed(readingOf(run)));

const fromActions = (run: CheckRun): boolean => run.app?.slug === ACTIONS;

const stateOf = (commit: string, runs: readonly CheckRun[]): HeadStateDto => ({
  commit,
  state: HeadChecks.stateOf(runs.map(readingOf)),
  checks: runs.map((run) => ({
    name: run.name,
    state: HeadChecks.stateOfRun(readingOf(run)),
    status: run.status ?? 'completed',
    conclusion: run.conclusion,
    url: run.html_url ?? null,
  })),
});

const withLogs = (
  runs: readonly CheckRun[],
): readonly { run: CheckRun; withLog: boolean }[] => {
  const logged = runs.filter(fromActions).slice(0, LOGS_READ);

  return runs.map((run) => ({ run, withLog: logged.includes(run) }));
};

const summaryOf = (run: CheckRun): string | null =>
  [run.output?.title, run.output?.summary]
    .filter((each): each is string => Boolean(each?.trim()))
    .join('\n\n') || null;

const lastOf = async (
  body: ReadableStream<Uint8Array> | null,
): Promise<string> => {
  const decoder = new TextDecoder();
  let kept = '';

  for await (const chunk of body ?? []) {
    kept = (kept + decoder.decode(chunk, { stream: true })).slice(
      -LOG_KEPT_WHILE_READING,
    );
  }

  return kept + decoder.decode();
};

const throughLastError = (lines: readonly string[]): readonly string[] => {
  const fromEnd = [...lines]
    .reverse()
    .findIndex((line) => line.startsWith(ERROR_ANNOTATION));

  return fromEnd === -1 ? lines : lines.slice(0, lines.length - fromEnd);
};

const tailOf = (log: string): string =>
  throughLastError(
    log
      .split('\n')
      .map((line) => line.replace(TIMESTAMP, '').replace(TERMINAL_CODE, '')),
  )
    .slice(-LOG_LINES)
    .join('\n')
    .slice(-LOG_CHARACTERS);

export class GitHubCheckRuns implements CheckRunsPort {
  constructor(private readonly access: RepositoryAccessPort) {}

  async onHead(
    workspaceId: WorkspaceId,
    pullRequest: PullRequestUrl,
  ): Promise<HeadChecksDto> {
    const { repository, token, commit, runs } = await this.head(
      workspaceId,
      pullRequest,
    );

    return {
      ...stateOf(commit, runs),
      failed: await Promise.all(
        withLogs(failed(runs)).map(({ run, withLog }) =>
          this.detailed(repository, run, token, withLog),
        ),
      ),
    };
  }

  async headState(
    workspaceId: WorkspaceId,
    pullRequest: PullRequestUrl,
  ): Promise<HeadStateDto> {
    const { commit, runs } = await this.head(workspaceId, pullRequest);

    return stateOf(commit, runs);
  }

  private async head(workspaceId: WorkspaceId, pullRequest: PullRequestUrl) {
    const repository = pullRequest.repository;
    const number = pullRequest.number;

    if (!repository || number === null) {
      throw new InvalidPullRequestError(
        `at ${pullRequest.value} is not a GitHub pull request`,
      );
    }

    const token = await this.tokenFor(workspaceId);
    const { head } = await answered<{ head: { sha: string } }>(
      await call(`${this.at(repository)}/pulls/${number}`, token),
      `GitHub would not return ${repository.value}#${number}`,
    );
    const runs = await this.runs(
      `${this.at(repository)}/commits/${head.sha}/check-runs`,
      token,
      `GitHub would not list the checks of ${repository.value}#${number}`,
    );

    return { repository, token, commit: head.sha, runs };
  }

  async failedInSuite(
    workspaceId: WorkspaceId,
    repository: Repository,
    suite: number,
  ): Promise<readonly FailedCheckDto[]> {
    const token = await this.tokenFor(workspaceId);
    const runs = failed(
      await this.runs(
        `${this.at(repository)}/check-suites/${suite}/check-runs`,
        token,
        `GitHub would not list the checks of suite ${suite} in ${repository.value}`,
        { signal: AbortSignal.timeout(SUITE_TIMEOUT_MS) },
      ),
    );
    const details = { signal: AbortSignal.timeout(SUITE_DETAILS_TIMEOUT_MS) };

    return Promise.all(
      withLogs(runs).map(({ run, withLog }) =>
        this.detailed(repository, run, token, withLog, details),
      ),
    );
  }

  private async runs(
    path: string,
    token: string,
    operation: string,
    init: RequestInit = {},
  ): Promise<readonly CheckRun[]> {
    const runs: CheckRun[] = [];

    for (let page = 1; page <= MAX_PAGES; page++) {
      const answer = await answered<CheckRuns>(
        await call(
          `${path}?filter=latest&per_page=${RUNS_PER_PAGE}&page=${page}`,
          token,
          init,
        ),
        operation,
      );
      runs.push(...answer.check_runs);

      if (
        answer.check_runs.length < RUNS_PER_PAGE ||
        runs.length >= answer.total_count
      ) {
        break;
      }
    }

    return runs;
  }

  private async detailed(
    repository: Repository,
    run: CheckRun,
    token: string,
    withLog: boolean,
    init: RequestInit = {},
  ): Promise<FailedCheckDto> {
    const [step, log] = withLog
      ? await Promise.all([
          this.failedStep(repository, run.id, token, init).catch(() => null),
          this.log(repository, run.id, token, init).catch(() => null),
        ])
      : [null, null];

    return {
      name: run.name,
      conclusion: run.conclusion ?? 'failure',
      url: run.html_url ?? null,
      step,
      summary: summaryOf(run),
      log,
    };
  }

  private async failedStep(
    repository: Repository,
    job: number,
    token: string,
    init: RequestInit,
  ): Promise<string | null> {
    const response = await call(
      `${this.at(repository)}/actions/jobs/${job}`,
      token,
      init,
    );

    if (!response.ok) {
      return null;
    }

    const answer = JOB.safeParse(await response.json());

    if (!answer.success) {
      return null;
    }

    const { steps } = answer.data;

    return (
      steps?.find((each) =>
        HeadChecks.failed({
          status: null,
          conclusion: each.conclusion ?? null,
        }),
      )?.name ?? null
    );
  }

  private async log(
    repository: Repository,
    job: number,
    token: string,
    init: RequestInit,
  ): Promise<string | null> {
    const response = await call(
      `${this.at(repository)}/actions/jobs/${job}/logs`,
      token,
      init,
    );

    return response.ok ? tailOf(await lastOf(response.body)) : null;
  }

  private at(repository: Repository): string {
    return `/repos/${repository.owner}/${repository.name}`;
  }

  private async tokenFor(workspaceId: WorkspaceId): Promise<string> {
    const { password } = await this.access.credential(workspaceId);

    return password;
  }
}
