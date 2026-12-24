// Spotlight as GitHub's pull request webhooks find it: the real parser, dispatch, sync and stored form of the
// checks, with the pull request and the task kept in memory. The pull request oracles drive it.
import { GitHubWebhooks } from '@github/application/services/github-webhooks.service';
import type { PullRequestSync } from '@github/application/services/pull-request-sync.service';
import type { PullRequest } from '@github/domain/aggregates/pull-request.aggregate';
import { PullRequestClosed } from '@github/domain/events/pull-request-closed.event';
import { PullRequestReopened } from '@github/domain/events/pull-request-reopened.event';
import { GitHubWebhookParser } from '@github/infrastructure/webhooks/github-webhook.parser';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { OwnedPullRequest } from '@work/domain/value-objects/owned-pull-request.vo';

import {
  type Constructed,
  connectedTo,
  FROM,
  NOW,
  PullRequestsInMemory,
  QUIET,
  syncOver,
  URL_7,
  WORKSPACE,
} from './pull-requests-in-memory';

export type Kind =
  | 'opened'
  | 'closed'
  | 'merged'
  | 'reopened'
  | 'push'
  | 'edit'
  | 'checks';

export type State = 'open' | 'closed' | 'merged';

export interface Suite {
  readonly id: number;
  readonly head: string;
  readonly conclusion: string;
  readonly at: number;
}

// One thing that happened on GitHub, and how the pull request stood right after it.
export interface Happened {
  readonly kind: Kind;
  readonly at: number;
  readonly state: State;
  readonly closedAt: number | null;
  readonly head: string;
  readonly suite: Suite | null;
}

// What makes a webhook unusable: an address that is not https, or no title, so it holds no full snapshot.
export type Defect = 'address' | 'title';

export const commit = (n: number): string => n.toString(16).padStart(40, '0');

const START = Date.parse('2026-12-01T08:00:00Z');
const timeOf = (at: number): string =>
  new Date(START + at * 1000).toISOString();
const secondOf = (at: Date | null): number | null =>
  at ? (at.getTime() - START) / 1000 : null;

const REPOSITORY = {
  id: 5,
  full_name: 'acme/api',
};

const ACTION_OF: Record<Exclude<Kind, 'checks'>, string> = {
  opened: 'opened',
  closed: 'closed',
  merged: 'closed',
  reopened: 'reopened',
  push: 'synchronize',
  edit: 'edited',
};

const payloadOf = (each: Happened, defect: Defect | null): object => {
  const home = `${defect === 'address' ? 'http' : 'https'}://github.com/acme/api`;
  const common = {
    installation: { id: 42 },
    repository: { ...REPOSITORY, html_url: home },
  };

  if (each.kind === 'checks') {
    return {
      ...common,
      action: 'completed',
      check_suite: {
        id: each.suite?.id,
        head_sha: each.suite?.head,
        conclusion: each.suite?.conclusion,
        updated_at: timeOf(each.at),
        app: { name: 'CI' },
        pull_requests: [
          { number: 7, base: { ref: 'main', repo: { id: REPOSITORY.id } } },
        ],
      },
    };
  }

  const closedAt = each.closedAt === null ? null : timeOf(each.closedAt);

  return {
    ...common,
    action: ACTION_OF[each.kind],
    sender: { login: 'ada', type: 'User' },
    pull_request: {
      id: 9,
      number: 7,
      html_url: `${home}/pull/7`,
      title: defect === 'title' ? null : `Edited at ${each.at}`,
      body: null,
      user: { login: 'ada', type: 'User' },
      head: { ref: 'fix', sha: each.head },
      base: { ref: 'main', sha: commit(999) },
      additions: 1,
      deletions: 1,
      changed_files: 1,
      draft: false,
      state: each.state === 'open' ? 'open' : 'closed',
      merged: each.state === 'merged',
      merged_at: each.state === 'merged' ? closedAt : null,
      closed_at: closedAt,
      created_at: timeOf(0),
      updated_at: timeOf(each.at),
      merge_commit_sha: commit(777),
    },
  };
};

export type Announcement = PullRequestClosed | PullRequestReopened;

// What a task makes of one of them.
const taking = (
  task: OwnedPullRequest,
  event: Announcement,
): OwnedPullRequest =>
  event instanceof PullRequestClosed
    ? task.closed(event.closedAt ?? NOW, event.merge !== null, event.stateAt)
    : task.reopened(event.stateAt);

const stateOf = (task: OwnedPullRequest): State =>
  task.open ? 'open' : task.merged ? 'merged' : 'closed';

// How a task that heard them in that order says its pull request stands.
export const heardAs = (announced: readonly Announcement[]): State =>
  stateOf(
    announced.reduce(
      taking,
      OwnedPullRequest.of(PullRequestUrl.of(URL_7), new Date(START)),
    ),
  );

interface AnnouncedClose {
  // The webhook being processed when it was announced.
  readonly during: Kind;
  readonly reconciled: boolean;
}

export class SpotlightInMemory {
  readonly errors: string[] = [];
  readonly closes: AnnouncedClose[] = [];
  // Each close, merge and reopening it told the other contexts of.
  readonly announced: Announcement[] = [];
  told: State;
  private readonly pullRequests = new PullRequestsInMemory((event) => {
    this.heard(event);
  });
  private task: OwnedPullRequest;
  private during: Kind = 'opened';
  private readonly sync: PullRequestSync;
  private readonly webhooks: GitHubWebhooks;

  constructor({
    closedBefore = false,
    now = NOW,
  }: {
    readonly closedBefore?: boolean;
    readonly now?: Date;
  } = {}) {
    type Webhooks = Constructed<typeof GitHubWebhooks>;

    this.told = closedBefore ? 'closed' : 'open';
    this.task = OwnedPullRequest.of(
      PullRequestUrl.of(URL_7),
      new Date(START),
      // Long before the reopen.
      closedBefore ? new Date(new Date(START).getTime() - 86_400_000) : null,
    );

    this.sync = syncOver(this.pullRequests, now);
    this.webhooks = new GitHubWebhooks(
      new GitHubWebhookParser(),
      partial<Webhooks[1]>({}),
      connectedTo(WORKSPACE),
      this.sync,
      QUIET,
      partial<Webhooks[5]>({}),
      partial<Webhooks[6]>({}),
      partial<Webhooks[7]>({}),
      partial<Webhooks[8]>({}),
    );
  }

  // GitHub sends a webhook that fails again, so a failure is recorded and the next webhook goes on.
  async receive(each: Happened, defect: Defect | null = null): Promise<void> {
    this.during = each.kind;

    try {
      await this.webhooks.receive({
        headers: {
          'x-github-event':
            each.kind === 'checks' ? 'check_suite' : 'pull_request',
          'x-github-delivery': 'delivery',
        },
        body: payloadOf(each, defect),
        raw: null,
      });
    } catch (error) {
      this.errors.push(`${each.kind} at ${each.at}: ${String(error)}`);
    }
  }

  // Spotlight runs the suite again a minute after it failed on GitHub's side.
  async rerunLater({ id, head, at }: Suite): Promise<void> {
    await this.sync.rerunAfterInfrastructureFailure(FROM, URL_7, head, {
      suite: id,
      runs: [id],
      checks: [],
      failedAt: new Date(timeOf(at)),
      dueAt: new Date(timeOf(at + 60)),
    });
  }

  private get row(): PullRequest | null {
    return this.pullRequests.at(URL_7);
  }

  get stored(): boolean {
    return this.row !== null;
  }

  get state(): { state: State | null; closedAt: number | null } {
    return {
      state: this.row?.state ?? null,
      closedAt: secondOf(this.row?.closedAt ?? null),
    };
  }

  get taskState(): State {
    return stateOf(this.task);
  }

  get head(): string | null {
    return this.row?.headChecks?.head ?? null;
  }

  get suites(): Omit<Suite, 'head'>[] {
    return [...(this.row?.headChecks?.suites ?? [])]
      .map(({ id, conclusion, completedAt }) => ({
        id,
        conclusion: conclusion ?? 'none',
        at: (completedAt.getTime() - START) / 1000,
      }))
      .sort((one, other) => one.id - other.id);
  }

  get reruns(): number[] {
    return (this.row?.headChecks?.reruns ?? [])
      .map(({ suite }) => suite)
      .sort((one, other) => one - other);
  }

  // How many commits wait for their push, and the times of what waits with them.
  get waiting(): { commits: number; suites: number[]; reruns: number[] } {
    const elsewhere = this.row?.headChecks?.elsewhere ?? [];

    return {
      commits: elsewhere.length,
      suites: elsewhere
        .flatMap(({ suites }) => suites.map(({ id }) => id))
        .sort((one, other) => one - other),
      reruns: elsewhere
        .flatMap(({ reruns }) => reruns.map(({ suite }) => suite))
        .sort((one, other) => one - other),
    };
  }

  // How many commits wait with nothing to wait with.
  get idle(): number {
    return (this.row?.headChecks?.elsewhere ?? []).filter(
      ({ suites, reruns }) => suites.length === 0 && reruns.length === 0,
    ).length;
  }

  private heard(event: DomainEvent): void {
    if (event instanceof PullRequestClosed) {
      this.told = event.merge ? 'merged' : 'closed';
      this.task = taking(this.task, event);
      this.announced.push(event);
      this.closes.push({ during: this.during, reconciled: event.reconciled });
    }

    if (event instanceof PullRequestReopened) {
      this.told = 'open';
      this.task = taking(this.task, event);
      this.announced.push(event);
    }
  }
}
