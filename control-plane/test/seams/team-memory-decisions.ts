// A person of a workspace with two teams, and every way of deciding on a memory that a run proposed for one of them, over the real access rules of
// identity. The person is always a member of the other team while they are in the workspace.
import type { WorkspaceRolesPort } from '@identity/application/ports/workspace-roles.port';
import { WorkspaceAccess } from '@identity/application/services/workspace-access.service';
import { Team } from '@identity/domain/aggregates/team.aggregate';
import { Workspace } from '@identity/domain/aggregates/workspace.aggregate';
import type { TeamRepository } from '@identity/domain/repositories/team.repository';
import type { WorkspaceRepository } from '@identity/domain/repositories/workspace.repository';
import { TeamKey } from '@identity/domain/value-objects/team-key.vo';
import { TeamName } from '@identity/domain/value-objects/team-name.vo';
import { WorkspaceName } from '@identity/domain/value-objects/workspace-name.vo';
import { WorkspaceRole } from '@identity/domain/value-objects/workspace-role.vo';
import { WorkspaceSlug } from '@identity/domain/value-objects/workspace-slug.vo';
import { AcceptMemoryCommand } from '@memory/application/commands/accept-memory.command';
import { AcceptMemoryHandler } from '@memory/application/commands/handlers/accept-memory.handler';
import { RejectMemoryHandler } from '@memory/application/commands/handlers/reject-memory.handler';
import { RejectMemoryCommand } from '@memory/application/commands/reject-memory.command';
import { MemoryReactions } from '@memory/application/events/handlers/memory-reactions.handler';
import type { MemoryPullRequestsPort } from '@memory/application/ports/memory-pull-requests.port';
import type { ReviewsPort } from '@memory/application/ports/reviews.port';
import type {
  RememberedTask,
  WorkPort,
} from '@memory/application/ports/work.port';
import { ReadMemoryReviewHandler } from '@memory/application/queries/handlers/read-memory-review.handler';
import { ReadMemoryReviewQuery } from '@memory/application/queries/read-memory-review.query';
import { MemoryAccess } from '@memory/application/services/memory-access.service';
import type { MemoryReviews } from '@memory/application/services/memory-reviews.service';
import type { MemoryProposalSet } from '@memory/domain/aggregates/memory-proposal-set.aggregate';
import type { MemoryRetirementRepository } from '@memory/domain/repositories/memory-retirement.repository';
import type { MemorySetRepository } from '@memory/domain/repositories/memory-set.repository';
import { MemoryName } from '@memory/domain/value-objects/memory-name.vo';
import { MemorySetId } from '@memory/domain/value-objects/memory-set-id.vo';
import { People } from '@memory/infrastructure/acl/people.adapter';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

import { HANDBOOK, HOST_WORKSPACE } from './memory-host';
import {
  BEGUN,
  decisionOn,
  idOf,
  RUNS,
  type StoredProposals,
  storedProposals,
  TASK,
  TEAM,
} from './memory-proposals-in-memory';
import type { Place } from './team-money-ways-in';

// ---- The ways ----

export const DECISIONS = [
  'accepts a memory',
  'dismisses a memory that waits',
  'dismisses a memory in a pull request',
  // Spotlight has not heard of the merge, and asks GitHub.
  'dismisses a memory that was just merged',
] as const;

export const WAYS = [
  ...DECISIONS,
  'reads whether they may decide',
  'merges its pull request on GitHub',
] as const;

export type Way = (typeof WAYS)[number];

// The team in the address of the request: the one the memory was proposed for, or the other one.
export type Through = 'its team' | 'the other team';

export interface Outcome {
  // A read tells whether they may; a decision goes, says who can, or comes too late.
  readonly answer: 'goes' | 'told who can' | 'not found' | 'too late';
  readonly askedGitHub: boolean;
  // What is different afterwards, and in whose name.
  readonly changed: readonly string[];
}

export const PAT = 'user_pat';

const ANN = UserId.of('user_ann');
const OTHER_TEAM = TeamId.of('team_other');
const PULL_REQUEST = PullRequestUrl.of(`https://github.com/${HANDBOOK}/pull/4`);

const CLOCK = { now: () => BEGUN, sleep: async () => undefined };
const TRANSACTION = { inTransaction: <T>(work: () => Promise<T>) => work() };

const IN_A_PULL_REQUEST: readonly Way[] = [
  'dismisses a memory in a pull request',
  'dismisses a memory that was just merged',
  'merges its pull request on GitHub',
];

const opened = (set: MemoryProposalSet): MemoryProposalSet =>
  set.accept({ ...decisionOn('one'), by: ANN }).drafted({
    opened: [
      {
        pullRequest: {
          repository: Repository.of(HANDBOOK),
          branch: 'spotlight/memory-task_1',
          number: 4,
          url: PULL_REQUEST,
        },
        written: [
          {
            proposal: idOf('one'),
            setId: MemorySetId.of('set_1'),
            name: MemoryName.of('one'),
            folder: 'memory',
          },
        ],
      },
    ],
    found: [],
    held: [],
    emptied: [],
    unwritable: [],
    failed: [],
    at: BEGUN,
  });

const workspaceWith = (place: Place): Workspace =>
  Workspace.rehydrate({
    id: HOST_WORKSPACE,
    name: WorkspaceName.of('Acme'),
    slug: WorkspaceSlug.of('acme'),
    members: [
      { userId: ANN, role: WorkspaceRole.owner, suspendedAt: null },
      ...(place
        ? [
            {
              userId: UserId.of(PAT),
              role: WorkspaceRole.of(place.role),
              suspendedAt: place.suspended ? BEGUN : null,
            },
          ]
        : []),
    ],
    version: 0,
  });

const teamOf = (id: TeamId, key: string, withPat: boolean): Team =>
  Team.rehydrate({
    id,
    workspaceId: HOST_WORKSPACE,
    key: TeamKey.of(key),
    name: TeamName.of(key),
    origin: 'configuration',
    members: [ANN, ...(withPat ? [UserId.of(PAT)] : [])],
    version: 0,
  });

const refusalOf = (error: unknown): Outcome['answer'] => {
  const kind =
    error instanceof Error && 'kind' in error ? error.kind : undefined;

  switch (kind) {
    case 'not-found':
      return 'not found';
    case 'not-allowed':
      return 'told who can';
    case 'conflict':
      return 'too late';
    default:
      throw error;
  }
};

const told = (set: MemoryProposalSet | null): readonly string[] =>
  (set?.proposals ?? []).map(({ id, state, acceptance, stage }) => {
    const accepted = acceptance ? `, accepted by ${acceptance.by.value}` : '';
    const closed =
      stage.kind === 'closed'
        ? `, closed by ${stage.by?.value ?? 'nobody'}`
        : '';

    return `${id.value} is ${state}${accepted}${closed}`;
  });

// ---- The team and its memories ----

// The access service is the same one for every request, so what it remembers of a person would show; the memories are put back before each.
export class TeamMemoryDecisions {
  private readonly access: MemoryAccess;

  constructor(private place: Place) {
    this.access = new MemoryAccess(
      new People(
        new WorkspaceAccess(
          partial<WorkspaceRolesPort>({}),
          partial<WorkspaceRepository>({
            find: async (id) =>
              id.equals(HOST_WORKSPACE) ? workspaceWith(this.place) : null,
          }),
          partial<TeamRepository>({
            find: async (id) => {
              if (id.equals(TEAM)) {
                return teamOf(TEAM, 'core', this.place?.onTeam === true);
              }

              return id.equals(OTHER_TEAM)
                ? teamOf(OTHER_TEAM, 'side', this.place !== null)
                : null;
            },
          }),
        ),
        { find: async () => null, findMany: async () => new Map() },
      ),
      partial<WorkPort>({
        task: async (id) =>
          id.equals(TASK)
            ? partial<RememberedTask>({
                id,
                workspaceId: HOST_WORKSPACE,
                teamId: TEAM,
              })
            : null,
      }),
    );
  }

  moved(place: Place): void {
    this.place = place;
  }

  async asked(way: Way, through: Through): Promise<Outcome> {
    const proposals = storedProposals();
    let askedGitHub = false;

    if (IN_A_PULL_REQUEST.includes(way)) {
      await proposals.changed(opened);
    }

    const before = told(proposals.now);
    let answer: Outcome['answer'];

    try {
      answer = await this.answered(
        way,
        (through === 'its team' ? TEAM : OTHER_TEAM).value,
        proposals,
        partial<MemoryPullRequestsPort>({
          stateOf: async () => {
            askedGitHub = true;

            return way === 'dismisses a memory that was just merged'
              ? 'merged'
              : 'open';
          },
          heldByAPerson: async () => false,
        }),
      );
    } catch (error) {
      answer = refusalOf(error);
    }

    return {
      answer,
      askedGitHub,
      changed: told(proposals.now).filter((each) => !before.includes(each)),
    };
  }

  private async answered(
    way: Way,
    team: string,
    { repository }: StoredProposals,
    gitHub: MemoryPullRequestsPort,
  ): Promise<Outcome['answer']> {
    const asked = [
      team,
      TASK.value,
      RUNS.one.value,
      idOf('one').value,
      PAT,
    ] as const;

    switch (way) {
      case 'accepts a memory':
        await new AcceptMemoryHandler(
          this.access,
          repository,
          TRANSACTION,
          CLOCK,
        ).execute(new AcceptMemoryCommand(...asked));
        break;
      case 'dismisses a memory that waits':
      case 'dismisses a memory in a pull request':
      case 'dismisses a memory that was just merged':
        await new RejectMemoryHandler(
          this.access,
          repository,
          gitHub,
          TRANSACTION,
          CLOCK,
        ).execute(new RejectMemoryCommand(...asked));
        break;
      case 'merges its pull request on GitHub':
        await new MemoryReactions(
          partial<ReviewsPort>({}),
          repository,
          partial<MemorySetRepository>({}),
          partial<MemoryRetirementRepository>({ openedIn: async () => [] }),
          TRANSACTION,
          CLOCK,
        ).onPullRequestClosed({
          pullRequest: PULL_REQUEST.value,
          merged: true,
          closedAt: null,
        });
        break;
      case 'reads whether they may decide': {
        const review = await new ReadMemoryReviewHandler(
          this.access,
          repository,
          partial<MemoryReviews>({
            of: async (set, runId) => ({
              taskId: set.taskId.value,
              runId: runId.value,
              memories: [],
              failures: [],
            }),
          }),
        ).execute(
          new ReadMemoryReviewQuery(team, TASK.value, RUNS.one.value, PAT),
        );

        if (!review) {
          return 'not found';
        }

        return review.mayDecide ? 'goes' : 'told who can';
      }
    }

    return 'goes';
  }
}
