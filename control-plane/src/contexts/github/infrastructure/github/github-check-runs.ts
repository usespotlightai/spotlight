import type {
  CheckRunsPort,
  FailedCheckDto,
  SuiteFailedCheckDto,
  WorkflowRunAttempt,
  HeadChecksDto,
  HeadStateDto,
  PublishedCheckRunDto,
  TestedCommit,
} from '@github/application/ports/check-runs.port';
import type { RepositoryAccessPort } from '@github/application/ports/repository-access.port';
import type { CheckRunStart } from '@github/domain/services/check-failure-cause';
import { HeadChecks } from '@github/domain/services/head-checks';
import {
  answered,
  call,
  sending,
} from '@github/infrastructure/github/github.rest';
import { startOf } from '@shared-kernel/domain/cut';
import { endOf } from '@shared-kernel/domain/end-of';
import { InvalidPullRequestError } from '@shared-kernel/domain/exceptions/invalid-pull-request.error';
import { checkFailureOf } from '@shared-kernel/domain/services/check-failure';
import { withoutEscapeCodes } from '@shared-kernel/domain/services/escape-codes';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { z } from 'zod';

const ACTIONS = 'github-actions';

const RUNS_PER_PAGE = 100;

// GitHub shows at most this many characters of a check's title and summary.
const MAX_TITLE = 1_000;

const MAX_SUMMARY = 65_535;

const MAX_PAGES = 10;

const SUITE_TIMEOUT_MS = 5_000;

const SUITE_DETAILS_TIMEOUT_MS = 30_000;

const LOGS_READ = 5;

const JOBS_READ = 20;

const STARTUP_FAILURE = 'startup_failure';

const SKIPPED = 'skipped';

const LOG_LINES = 200;

const LOG_CHARACTERS = 16_000;

const LOG_KEPT_WHILE_READING = LOG_CHARACTERS * 4;

const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T[\d:.]+Z ?/;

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
  run_id: z.number().optional(),
  run_attempt: z.number().optional(),
  steps: z
    .array(z.object({ name: z.string(), conclusion: z.string().nullish() }))
    .optional(),
});

const WORKFLOW_RUN = z.object({ event: z.string() });

const NOT_FOUND = 404;

const BRANCH = z.object({ commit: z.object({ sha: z.string() }) });

// A pull_request workflow checks out GitHub's merge of the branch into its base; a push one, the pushed commit.
const TESTED: Readonly<Record<string, TestedCommit>> = {
  pull_request: 'merge',
  push: 'head',
};

interface JobRead {
  readonly step: string | null;
  readonly run: number | null;
  readonly workflowRun: WorkflowRunAttempt | null;
  readonly stepsRun: number | null;
}

interface LogRead {
  readonly tail: string;
  readonly tests: readonly string[];
  readonly failures: readonly string[];
}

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

interface Reading {
  readonly run: CheckRun;
  readonly withJob: boolean;
  readonly withLog: boolean;
}

const readingsOf = (runs: readonly CheckRun[]): readonly Reading[] => {
  const actions = runs.filter(fromActions);
  const jobbed = actions.slice(0, JOBS_READ);
  const logged = actions.slice(0, LOGS_READ);

  return runs.map((run) => ({
    run,
    withJob: jobbed.includes(run),
    withLog: logged.includes(run),
  }));
};

const checkOf = ({
  start: _start,
  workflowRun: _workflowRun,
  ...check
}: SuiteFailedCheckDto): FailedCheckDto => check;

const checkStartOf = (run: CheckRun, job: JobRead | null): CheckRunStart => {
  if (run.conclusion === STARTUP_FAILURE) {
    return { kind: 'not-started' };
  }

  return job !== null && job.stepsRun !== null
    ? { kind: 'ran', steps: job.stepsRun }
    : { kind: 'unread' };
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

const plainLinesOf = (log: string): string[] =>
  log
    .split('\n')
    .map((line) => withoutEscapeCodes(line.replace(TIMESTAMP, '')));

const tailOf = (lines: readonly string[]): string =>
  endOf(throughLastError(lines).slice(-LOG_LINES).join('\n'), LOG_CHARACTERS);

// The failed tests are read from the whole kept log, since the tail ends after the last workspace's run.
const readOf = (log: string): LogRead => {
  const lines = plainLinesOf(log);
  const failure = checkFailureOf(lines.join('\n'));

  return failure.kind === 'shown'
    ? { tail: tailOf(lines), tests: failure.tests, failures: failure.lines }
    : { tail: tailOf(lines), tests: [], failures: [] };
};

const branchPath = (branch: string): string =>
  branch.split('/').map(encodeURIComponent).join('/');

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
        readingsOf(failed(runs)).map(async (reading) =>
          checkOf(await this.detailed(repository, reading, token)),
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

  async branchHead(
    workspaceId: WorkspaceId,
    repository: Repository,
    branch: string,
  ): Promise<string | null> {
    const response = await this.branchAnswer(
      repository,
      branch,
      await this.tokenFor(workspaceId),
      { signal: AbortSignal.timeout(SUITE_TIMEOUT_MS) },
    );

    return response.status === NOT_FOUND
      ? null
      : this.tipIn(response, repository, branch);
  }

  private branchAnswer(
    repository: Repository,
    branch: string,
    token: string,
    init: RequestInit,
  ): Promise<Response> {
    return call(
      `${this.at(repository)}/branches/${branchPath(branch)}`,
      token,
      init,
    );
  }

  private async tipIn(
    response: Response,
    repository: Repository,
    branch: string,
  ): Promise<string> {
    return BRANCH.parse(
      await answered<unknown>(
        response,
        `GitHub would not return the branch ${branch} of ${repository.value}`,
      ),
    ).commit.sha;
  }

  async branchState(
    workspaceId: WorkspaceId,
    repository: Repository,
    branch: string,
  ): Promise<HeadStateDto> {
    const token = await this.tokenFor(workspaceId);
    const init = { signal: AbortSignal.timeout(SUITE_TIMEOUT_MS) };
    const tip = await this.tipIn(
      await this.branchAnswer(repository, branch, token, init),
      repository,
      branch,
    );
    const runs = await this.runs(
      `${this.at(repository)}/commits/${tip}/check-runs`,
      token,
      `GitHub would not list the checks of ${branch} in ${repository.value}`,
      init,
    );

    return stateOf(tip, runs);
  }

  async failedInSuite(
    workspaceId: WorkspaceId,
    repository: Repository,
    suite: number,
  ): Promise<readonly SuiteFailedCheckDto[]> {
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
      readingsOf(runs).map((reading) =>
        this.detailed(repository, reading, token, details),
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
    { run, withJob, withLog }: Reading,
    token: string,
    init: RequestInit = {},
  ): Promise<SuiteFailedCheckDto> {
    const [job, log] = await Promise.all([
      withJob
        ? this.job(repository, run.id, token, init).catch(() => null)
        : null,
      withLog
        ? this.log(repository, run.id, token, init).catch(() => null)
        : null,
    ]);
    const tested =
      withLog && job !== null && job.run !== null
        ? await this.tested(repository, job.run, token, init).catch(() => null)
        : null;

    return {
      name: run.name,
      conclusion: run.conclusion ?? 'failure',
      url: run.html_url ?? null,
      step: job?.step ?? null,
      summary: summaryOf(run),
      log: log?.tail ?? null,
      tests: log?.tests ?? [],
      failures: log?.failures ?? [],
      tested,
      start: checkStartOf(run, job),
      workflowRun: job?.workflowRun ?? null,
    };
  }

  private async job(
    repository: Repository,
    job: number,
    token: string,
    init: RequestInit,
  ): Promise<JobRead | null> {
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

    const { steps, run_id, run_attempt } = answer.data;
    const step =
      steps?.find((each) =>
        HeadChecks.failed({
          status: null,
          conclusion: each.conclusion ?? null,
        }),
      )?.name ?? null;

    return {
      step,
      run: run_id ?? null,
      workflowRun:
        run_id === undefined ? null : { id: run_id, attempt: run_attempt ?? 1 },
      stepsRun:
        steps === undefined
          ? null
          : steps.filter(
              (each) =>
                each.conclusion !== null &&
                each.conclusion !== undefined &&
                each.conclusion !== SKIPPED,
            ).length,
    };
  }

  private async tested(
    repository: Repository,
    run: number,
    token: string,
    init: RequestInit,
  ): Promise<TestedCommit | null> {
    const response = await call(
      `${this.at(repository)}/actions/runs/${run}`,
      token,
      init,
    );

    if (!response.ok) {
      return null;
    }

    const answer = WORKFLOW_RUN.safeParse(await response.json());

    return answer.success ? (TESTED[answer.data.event] ?? null) : null;
  }

  private async log(
    repository: Repository,
    job: number,
    token: string,
    init: RequestInit,
  ): Promise<LogRead | null> {
    const response = await call(
      `${this.at(repository)}/actions/jobs/${job}/logs`,
      token,
      init,
    );

    return response.ok ? readOf(await lastOf(response.body)) : null;
  }

  async rerunFailedJobs(
    workspaceId: WorkspaceId,
    repository: Repository,
    run: number,
  ): Promise<void> {
    await answered(
      await call(
        `${this.at(repository)}/actions/runs/${run}/rerun-failed-jobs`,
        await this.tokenFor(workspaceId),
        sending({}),
      ),
      `GitHub would not run again the failed jobs of run ${run} in ${repository.value}`,
    );
  }

  async publish(
    workspaceId: WorkspaceId,
    pullRequest: PullRequestUrl,
    check: PublishedCheckRunDto,
  ): Promise<void> {
    const repository = pullRequest.repository;

    if (!repository) {
      throw new InvalidPullRequestError(
        `at ${pullRequest.value} is not a GitHub pull request`,
      );
    }

    // GitHub stamps the completion time of a run posted as completed.
    await answered(
      await call(
        `${this.at(repository)}/check-runs`,
        await this.tokenFor(workspaceId),
        sending({
          name: check.name,
          head_sha: check.head,
          status: 'completed',
          conclusion: check.conclusion,
          output: {
            title: startOf(check.title, MAX_TITLE),
            summary: startOf(check.summary, MAX_SUMMARY),
          },
        }),
      ),
      `GitHub would not take the check ${check.name} on ${repository.value}@${check.head}`,
    );
  }

  private at(repository: Repository): string {
    return `/repos/${repository.owner}/${repository.name}`;
  }

  private async tokenFor(workspaceId: WorkspaceId): Promise<string> {
    const { password } = await this.access.credential(workspaceId);

    return password;
  }
}
