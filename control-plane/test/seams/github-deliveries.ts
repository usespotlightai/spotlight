// Spotlight as GitHub's webhook deliveries find it, from the log of the deliveries to the notes on two tasks: the task
// that opened a pull request, and the task that reviews it. The reading, the happenings and the reactions are the real
// ones; GitHub, the stored deliveries and the tasks are in memory. The GitHub delivery oracles drive it.
import type { SuiteFailedCheckDto } from '@github/application/ports/check-runs.port';
import { GitHubWebhooks } from '@github/application/services/github-webhooks.service';
import type { PullRequestSync } from '@github/application/services/pull-request-sync.service';
import { GitHubWebhookParser } from '@github/infrastructure/webhooks/github-webhook.parser';
import { AcceptDeliveryCommand } from '@integrations/application/commands/accept-delivery.command';
import { AcceptDeliveryHandler } from '@integrations/application/commands/handlers/accept-delivery.handler';
import { ReadDeliveryHandler } from '@integrations/application/commands/handlers/read-delivery.handler';
import { causationInMemory } from '@integrations/application/ports/causation.fake-spec';
import { unverified } from '@integrations/application/ports/webhook-provider.fake-spec';
import type { Delivered } from '@integrations/application/ports/webhook-provider.port';
import { ProcessDueDeliveries } from '@integrations/application/services/process-due-deliveries.service';
import { ProviderForDelivery } from '@integrations/application/services/provider-for-delivery.service';
import { ReconciledCloseReactions } from '@integrations/application/services/reconciled-close-reactions.service';
import { WebhookProviders } from '@integrations/application/services/webhook-providers.service';
import {
  type DeliveryKey,
  type DeliveryVersion,
  InboundDelivery,
} from '@integrations/domain/aggregates/inbound-delivery.aggregate';
import { InboundDeliveryVersionConflictError } from '@integrations/domain/exceptions/inbound-delivery-version-conflict.error';
import type { InboundDeliveryRepository } from '@integrations/domain/repositories/inbound-delivery.repository';
import { WorkDeliveryReactions } from '@integrations/infrastructure/acl/delivery-reactions.adapter';
import { GitHubWebhookProvider } from '@integrations/infrastructure/webhooks/github.webhook-provider';
import { ProviderDeliveryReader } from '@integrations/infrastructure/webhooks/provider-delivery-reader';
import { ThreadedGitHubMarkdown } from '@integrations/infrastructure/webhooks/threaded-github-markdown';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { telemetryInMemory } from '@shared-kernel/application/ports/telemetry.fake-spec';
import { entriesApart } from '@shared-kernel/application/services/entries-apart.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { processedEventsInMemory } from '@work/application/ports/processed-events.fake-spec';
import { LineAgents } from '@work/application/services/line-agents.service';
import { ReactToHappenings } from '@work/application/services/react-to-happenings.service';
import { Task } from '@work/domain/aggregates/task.aggregate';
import {
  deliveryLineOf,
  repositoryOf,
  reviewLineOf,
  reviewsOf,
} from '@work/domain/value-objects/line-map.fake-spec';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { Mark } from '@work/domain/value-objects/mark.vo';
import { OwnedPullRequest } from '@work/domain/value-objects/owned-pull-request.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { everybodyActs } from '@work/domain/value-objects/team-actors.fake-spec';
import { TeamMembers } from '@work/domain/value-objects/team-members.vo';
import { TeamStanding } from '@work/domain/value-objects/team-standing.vo';

import {
  type Constructed,
  connectedTo,
  QUIET,
  REPOSITORY,
  URL_7,
  WORKSPACE,
} from './pull-requests-in-memory';

const START = Date.parse('2026-12-01T08:00:00Z');

export const MINUTE_MS = 60_000;

const NO_OUTPUT = async (): Promise<readonly never[]> => [];

const QUIET_LOGGER = { ...QUIET, debug: () => undefined };

const keyOf = ({ integration, id }: DeliveryKey): string =>
  `${integration.value}/${id.value}`;

class InboundDeliveriesInMemory implements InboundDeliveryRepository {
  readonly #stored = new Map<string, InboundDelivery>();

  get ids(): readonly string[] {
    return [...this.#stored.values()].map((each) => each.id.value);
  }

  get unfinished(): number {
    return [...this.#stored.values()].filter(
      (each) => each.progress.kind !== 'done',
    ).length;
  }

  async add(delivery: InboundDelivery): Promise<boolean> {
    if (this.#stored.has(keyOf(delivery.key))) {
      return false;
    }
    this.store(delivery, 1);

    return true;
  }

  async receivedAmong(
    _integration: unknown,
    ids: readonly string[],
  ): Promise<ReadonlySet<string>> {
    return new Set(this.ids.filter((each) => ids.includes(each)));
  }

  async claimCandidates(
    now: Date,
    max: number,
    except: readonly DeliveryKey[],
  ): Promise<readonly DeliveryKey[]> {
    const left = new Set(except.map(keyOf));

    return [...this.#stored.values()]
      .filter((each) => each.isClaimableAt(now) && !left.has(keyOf(each.key)))
      .slice(0, max)
      .map((each) => each.key);
  }

  async current(delivery: DeliveryKey): Promise<InboundDelivery | null> {
    return this.#stored.get(keyOf(delivery)) ?? null;
  }

  async save(delivery: InboundDelivery): Promise<void> {
    if (this.#stored.get(keyOf(delivery.key))?.version !== delivery.version) {
      throw new InboundDeliveryVersionConflictError(delivery.id.value);
    }
    this.store(delivery, delivery.version + 1);
  }

  addressedTo = NO_OUTPUT;

  finishedBefore = NO_OUTPUT;

  failedSince = NO_OUTPUT;

  async remove(delivery: DeliveryVersion): Promise<void> {
    this.#stored.delete(keyOf(delivery.key));
  }

  private store(delivery: InboundDelivery, version: number): void {
    const { integration, to, id, headers, body, causeFiringId } = delivery;
    const { receivedAt, progress, attempts } = delivery;

    this.#stored.set(
      keyOf(delivery.key),
      InboundDelivery.rehydrate({
        integration,
        to,
        id,
        headers,
        body,
        causeFiringId,
        receivedAt,
        progress,
        attempts,
        version,
      }),
    );
  }
}

// ---- What GitHub delivers ----

// As the GitHub adapters say it: a failure that may pass.
const unanswered = (): UpstreamError =>
  new UpstreamError('Asking GitHub', 'it did not answer');

const PULL = {
  id: 9,
  number: 7,
  html_url: URL_7,
  title: 'Retry uploads',
  body: null,
  user: { login: 'octocat', type: 'User' },
  // GitHub does not see a private membership, so Spotlight asks for the role of the author.
  author_association: 'NONE',
  state: 'open',
  created_at: '2026-12-01T07:00:00Z',
  updated_at: '2026-12-01T07:00:10Z',
  head: { ref: 'retry-uploads', repo: { id: 5 } },
  base: { ref: 'main', repo: { id: 5, full_name: 'acme/api' } },
};

const COMMON = {
  installation: { id: 42 },
  repository: {
    id: 5,
    full_name: 'acme/api',
    html_url: 'https://github.com/acme/api',
  },
  sender: { login: 'ada', type: 'User' },
};

// The same activity, by a bot: Spotlight itself, or another one.
export const byABot = ({ event, payload }: Webhook): Webhook => ({
  event,
  payload: { ...payload, sender: { login: 'spotlight[bot]', type: 'Bot' } },
});

export const pullRequestEvent = (
  action: string,
  over: object = {},
  more: object = {},
): Webhook => ({
  event: 'pull_request',
  payload: {
    ...COMMON,
    action,
    pull_request: { ...PULL, ...over },
    ...more,
  },
});

const CLOSED_AT = '2026-12-01T07:30:00Z';

export const closedEvent = (merged: boolean): Webhook =>
  pullRequestEvent('closed', {
    state: 'closed',
    merged,
    merged_at: merged ? CLOSED_AT : null,
    closed_at: CLOSED_AT,
    merge_commit_sha: 'a'.repeat(40),
  });

export const reviewEvent = (
  action: string,
  state: string,
  body: string,
): Webhook => ({
  event: 'pull_request_review',
  payload: {
    ...COMMON,
    action,
    pull_request: PULL,
    review: {
      id: 11,
      node_id: 'PRR_11',
      state,
      body,
      user: { login: 'ada', type: 'User' },
      submitted_at: '2026-12-01T07:20:00Z',
    },
  },
});

export const commentEvent = (action: string, body: string): Webhook => ({
  event: 'issue_comment',
  payload: {
    ...COMMON,
    action,
    issue: {
      title: PULL.title,
      user: PULL.user,
      author_association: 'NONE',
      pull_request: { html_url: URL_7 },
    },
    comment: {
      id: 21,
      node_id: 'IC_21',
      body,
      user: { login: 'ada', type: 'User' },
    },
  },
});

// The commit that the check suites ran on, and one that a push put in its place.
const SUITE_HEAD = 'b'.repeat(40);

const NEWER_HEAD = 'c'.repeat(40);

export const suiteEvent = (
  id: number,
  completedAt: string,
  conclusion = 'failure',
): Webhook => ({
  event: 'check_suite',
  payload: {
    ...COMMON,
    action: 'completed',
    check_suite: {
      id,
      conclusion,
      head_branch: PULL.head.ref,
      head_sha: SUITE_HEAD,
      updated_at: completedAt,
      app: { name: 'CI' },
      pull_requests: [
        {
          number: 7,
          head: { repo: { id: 5 } },
          base: { ref: 'main', repo: { id: 5 } },
        },
      ],
    },
  },
});

// GitHub lists no check of this suite, whose workflow it could not start.
export const NEVER_STARTED = 4;

export interface Webhook {
  readonly event: string;
  readonly payload: object;
}

export const deliveredAs = (
  id: string,
  { event, payload }: Webhook,
): Delivered => ({
  headers: {
    'x-github-delivery': id,
    'x-github-event': event,
    'x-hub-signature-256': 'sha256=signed',
  },
  body: payload,
  raw: Buffer.from(JSON.stringify(payload)),
});

// ---- What GitHub answers when Spotlight asks ----

// The base branch and the logs go on changing on GitHub while a delivery waits to be tried again.
export type GitHubSays = 'base runs' | 'base passes' | 'nothing';

const LOG: Record<Exclude<GitHubSays, 'nothing'>, string> = {
  'base runs': '1 test failed',
  'base passes': '1 test failed\nCleaned up',
};

export type BranchHead = 'the commit' | 'a newer commit' | 'gone' | 'unread';

const failedCheck = (log: string): SuiteFailedCheckDto => ({
  name: 'api / test',
  conclusion: 'failure',
  url: null,
  step: 'Test',
  summary: null,
  log,
  tests: [],
  failures: [],
  tested: 'merge',
  start: { kind: 'ran', steps: 3 },
  workflowRun: { id: 1, attempt: 1 },
});

// ---- The two tasks ----

export type Listener = 'own' | 'review';

// What a note of each kind says. A note holds what a person wrote where there is any, and the happening's own sentence
// where there is none.
const SAYS = {
  'changes requested': /Changes were requested on the pull request\./,
  'checks failed':
    /Failed: api \/ test\.|The checks failed on the pull request\./,
  'workflow not started': /GitHub could not start the workflow\./,
  merged: /The pull request was merged\./,
  closed: /The pull request was closed without being merged\./,
  labelled: /Somebody labelled the pull request for Spotlight\./,
  mentioned: /@spotlight/,
  commented: /Reads/,
} as const;

// A note of no known kind counts too, so that nothing told goes unseen.
export type Told = keyof typeof SAYS | 'something else';

const KINDS_TOLD: readonly (keyof typeof SAYS)[] = [
  'changes requested',
  'workflow not started',
  'checks failed',
  'merged',
  'closed',
  'labelled',
  'mentioned',
  'commented',
];

let made = 0;

const lineInput = {
  workspaceId: WORKSPACE,
  teamId: TeamId.of('team_1'),
  newId: () => {
    made += 1;

    return `id_${made}`;
  },
  harness: HarnessId.of('dev'),
  repositories: [repositoryOf(REPOSITORY)],
};

const DELIVERY_LINE = deliveryLineOf(lineInput);
// It reviews the pull requests of Spotlight's own tasks too, so that one pull request has both tasks.
const REVIEW_LINE = reviewLineOf({
  ...lineInput,
  reviews: reviewsOf({ skip: { spotlight: false } }),
});
const LINES = [DELIVERY_LINE, REVIEW_LINE];

const taskOn = (line: LineMap, station: string, id: string): Task => {
  const at = line.stationKeyed(StationKey.of(station));

  if (!at) {
    throw new Error(`The line has no station ${station}.`);
  }

  return Task.add({
    line,
    at: at.id,
    title: TaskTitle.of('Retry uploads'),
    rank: TaskRank.of('i'),
    now: new Date(START),
    newId: () => id,
  });
};

const OWN_ID = 'task_own';
const REVIEW_ID = 'task_review';

const tasksAtStart = (): Map<string, Task> => {
  const url = PullRequestUrl.of(URL_7);
  const own = Task.rehydrate({
    ...taskOn(DELIVERY_LINE, 'implementation', OWN_ID),
    ownedPullRequests: [OwnedPullRequest.of(url, new Date(START))],
  })
    .markedBy(Mark.pullRequest(url), new Date(START))
    .assignRun(RunId.of('run_own'), DELIVERY_LINE);
  const review = taskOn(REVIEW_LINE, 'code-review', REVIEW_ID)
    .reviews(url, { outside: false }, REVIEW_LINE, new Date(START))
    .assignRun(RunId.of('run_review'), REVIEW_LINE);

  return new Map([
    [OWN_ID, own],
    [REVIEW_ID, review],
  ]);
};

type Work = Constructed<typeof ReactToHappenings>;
type GitHub = Constructed<typeof GitHubWebhooks>;

export class SpotlightHearing {
  // The tasks whose run hands over a turn that Spotlight has still to decide on.
  deciding: readonly Listener[] = [];

  says: GitHubSays = 'base runs';

  // The latest commit of the branch that the check suites ran on, as GitHub says.
  head: BranchHead = 'the commit';

  readonly deliveries = new InboundDeliveriesInMemory();

  readonly #tasks = tasksAtStart();

  readonly #accepting: AcceptDeliveryHandler;

  readonly #processing: ProcessDueDeliveries;

  readonly #reconciled: ReconciledCloseReactions;

  #now = START;

  constructor() {
    const clock = {
      now: () => new Date(this.#now),
      sleep: () => Promise.resolve(),
    };
    const provider = new GitHubWebhookProvider(
      this.github(),
      new ThreadedGitHubMarkdown(
        partial<LoggerPort>({ warn: () => undefined }),
      ),
      { mentionIn: () => Promise.resolve(null) },
    );
    const providers = new ProviderForDelivery(WebhookProviders.of([provider]), {
      find: () => Promise.resolve(null),
      all: () => Promise.resolve([]),
    });
    const reactions = new WorkDeliveryReactions(this.work(clock));

    this.#accepting = new AcceptDeliveryHandler(
      providers,
      partial<Constructed<typeof AcceptDeliveryHandler>[1]>({}),
      this.deliveries,
      clock,
      QUIET_LOGGER,
    );
    this.#processing = new ProcessDueDeliveries(
      this.deliveries,
      new ReadDeliveryHandler(
        providers,
        new ProviderDeliveryReader(),
        reactions,
        partial<Constructed<typeof ReadDeliveryHandler>[3]>({}),
        causationInMemory(),
        QUIET_LOGGER,
      ),
      clock,
      QUIET_LOGGER,
      telemetryInMemory(),
      entriesApart(clock.now).apart,
    );
    this.#reconciled = new ReconciledCloseReactions(
      provider,
      reactions,
      QUIET_LOGGER,
    );
  }

  get now(): Date {
    return new Date(this.#now);
  }

  get accepting(): AcceptDeliveryHandler {
    return this.#accepting;
  }

  pass(ms: number): void {
    this.#now += ms;
  }

  async arrive(id: string, webhook: Webhook): Promise<void> {
    await this.#accepting.execute(
      new AcceptDeliveryCommand(
        'github',
        null,
        unverified(deliveredAs(id, webhook)),
        null,
      ),
    );
  }

  // Tries what is due once.
  async tryDue(): Promise<void> {
    await this.#processing.processDue();
  }

  // Asking GitHub found the close whose webhook had not come.
  async findClosed(): Promise<void> {
    await this.#reconciled.closed(
      WORKSPACE,
      { pullRequest: URL_7, merged: false, closedAt: new Date(CLOSED_AT) },
      'github-reconciled-close:record_1',
    );
  }

  // How often each task was told each thing, as its notes say.
  get told(): Record<Listener, Partial<Record<Told, number>>> {
    return { own: this.toldTo(OWN_ID), review: this.toldTo(REVIEW_ID) };
  }

  get reviewCompleted(): boolean {
    return (
      this.#tasks.get(REVIEW_ID)?.stationId.equals(REVIEW_LINE.completed.id) ??
      false
    );
  }

  get tasks(): number {
    return this.#tasks.size;
  }

  private toldTo(id: string): Partial<Record<Told, number>> {
    const told: Partial<Record<Told, number>> = {};

    for (const { body } of this.#tasks.get(id)?.notes ?? []) {
      const kind =
        KINDS_TOLD.find((each) => SAYS[each].test(body.value)) ??
        'something else';

      told[kind] = (told[kind] ?? 0) + 1;
    }

    return told;
  }

  private github(): GitHubWebhooks {
    const answering = <T>(answer: T): Promise<T> =>
      this.says === 'nothing'
        ? Promise.reject(unanswered())
        : Promise.resolve(answer);

    return new GitHubWebhooks(
      new GitHubWebhookParser(),
      { signs: () => true },
      connectedTo(WORKSPACE),
      partial<PullRequestSync>({
        updateDetails: () => Promise.resolve(),
        reviewed: () => Promise.resolve(),
        reviewDismissed: () => Promise.resolve(),
        commented: () => Promise.resolve(),
        closed: () => Promise.resolve(),
        checkSuiteCompleted: () => Promise.resolve(),
      }),
      QUIET,
      partial<GitHub[5]>({
        branchHead: () => this.branchHead(),
        failedInSuite: (_at, _repository, suite) =>
          this.says === 'nothing'
            ? Promise.reject(unanswered())
            : Promise.resolve(
                suite === NEVER_STARTED ? [] : [failedCheck(LOG[this.says])],
              ),
        branchState: () =>
          answering({
            commit: 'def4567',
            state:
              this.says === 'base runs'
                ? ('pending' as const)
                : ('passing' as const),
            checks: [],
          }),
      }),
      partial<GitHub[6]>({}),
      partial<GitHub[7]>({}),
      partial<GitHub[8]>({ roleOf: () => answering('write' as const) }),
    );
  }

  private branchHead(): Promise<string | null> {
    switch (this.head) {
      case 'the commit':
        return Promise.resolve(SUITE_HEAD);
      case 'a newer commit':
        return Promise.resolve(NEWER_HEAD);
      case 'gone':
        return Promise.resolve(null);
      case 'unread':
        return Promise.reject(unanswered());
    }
  }

  private work(clock: Work[5]): ReactToHappenings {
    const all = () => [...this.#tasks.values()];
    const store = (task: Task): Promise<void> => {
      this.#tasks.set(task.id.value, task);

      return Promise.resolve();
    };
    const tasks = partial<Work[0]>({
      add: store,
      save: store,
      findByCorrelation: (_at, keys) =>
        Promise.resolve(
          all().filter(
            (each) =>
              (keys.branch?.equals(each.branch) ?? false) ||
              keys.marks.some((mark) => each.holdsMark(mark)),
          ),
        ),
      owningPullRequest: () => Promise.resolve(this.#tasks.get(OWN_ID) ?? null),
      reviewsOf: (_at, pullRequest) =>
        Promise.resolve(
          all().filter(
            (each) =>
              each.reviewedPullRequest?.url.equals(pullRequest) ?? false,
          ),
        ),
    });

    return new ReactToHappenings(
      tasks,
      { placementsAt: () => Promise.resolve([]) },
      partial<Work[2]>({
        findByStation: (station) =>
          Promise.resolve(
            LINES.find((line) => line.stationAt(station)) ?? null,
          ),
        ofWorkspace: () => Promise.resolve(LINES),
        ofTeam: () => Promise.resolve(LINES),
      }),
      { runIdFor: () => Promise.resolve(RunId.of('run_next')) },
      partial<Work[4]>({ inTransaction: (work) => work() }),
      clock,
      { generate: () => 'task_new' },
      partial<Work[7]>({ byEmail: () => Promise.resolve(null) }),
      partial<Work[8]>({}),
      processedEventsInMemory(),
      QUIET_LOGGER,
      partial<Work[11]>({ addresseesOf: () => Promise.resolve([null]) }),
      partial<Work[12]>({
        of: (runs) =>
          Promise.resolve(
            this.deciding.some((each) =>
              runs.some((run) => run.value === `run_${each}`),
            )
              ? [
                  partial<Awaited<ReturnType<Work[12]['of']>>[number]>({
                    turn: 'pending',
                    suspendedAt: this.now,
                  }),
                ]
              : [],
          ),
      }),
      {
        membersOf: () => Promise.resolve(TeamMembers.of([])),
        viewerOn: (_teamId, person) =>
          Promise.resolve({
            person,
            team: TeamStanding.outside(),
            actors: everybodyActs,
          }),
      },
      { lock: () => Promise.resolve() },
      { comment: () => Promise.resolve() },
      { tagged: () => Promise.resolve(null) },
      new LineAgents({ ofTeam: async () => [] }),
    );
  }
}
