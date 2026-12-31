import type {
  Happening,
  HappeningsPort,
} from '@agents/application/ports/happenings.port';
import type { DeliveryReactionsPort } from '@integrations/application/ports/delivery-reactions.port';
import { HappeningFacts } from '@integrations/domain/services/happening-facts';
import { DeliveryFailure } from '@integrations/domain/value-objects/delivery-failure.vo';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { sameJson } from '@shared-kernel/domain/json-value';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import {
  type Happened,
  PULL_REQUEST_MARK,
} from '@work/application/contracts/happenings.contract';
import type { HappeningOriginsPort } from '@work/application/ports/happening-origins.port';

interface News {
  readonly happened: Happened;
  // All that it names, also where it tells the same to another task.
  readonly about: readonly Happened['correlationKeys'][];
  readonly facts: Readonly<Record<string, string>>;
}

// A request for a review names only the review: the task that made the pull request has its branch or its mark.
const keysIn = ({ correlationKeys, opens }: Happened): News['about'] => {
  const review = opens?.review;

  return review
    ? [
        correlationKeys,
        {
          branch: review.branch,
          marks: [{ kind: PULL_REQUEST_MARK, value: review.pullRequest }],
        },
      ]
    : [correlationKeys];
};

// One delivery can tell the same to a task and to a review: the agents hear it once. Whom a message asks by name is asked already.
const newsIn = (happenings: readonly Happened[]): readonly News[] => {
  const news = happenings
    .filter((each) => each.asksAgent?.role !== 'asks')
    .map((happened) => ({ happened, facts: HappeningFacts.of(happened) }));

  return news.flatMap((each) => {
    const same = news.filter(
      (other) =>
        other.happened.happening === each.happened.happening &&
        sameJson(other.facts, each.facts),
    );

    return firstOf(same) === each
      ? [
          {
            ...each,
            about: same.flatMap(({ happened }) => keysIn(happened)),
          },
        ]
      : [];
  });
};

/** Tells the agents what happened, after work reacted to it, so that a routine can wake one. */
export class WakingDeliveryReactions implements DeliveryReactionsPort {
  constructor(
    private readonly work: DeliveryReactionsPort,
    private readonly agents: HappeningsPort,
    private readonly origins: HappeningOriginsPort,
    private readonly log: LoggerPort,
  ) {}

  async react(
    workspaceId: WorkspaceId,
    teamId: TeamId | null,
    happenings: readonly Happened[],
    receivedAs: string | null,
  ): Promise<DeliveryFailure | null> {
    const failure = await this.work.react(
      workspaceId,
      teamId,
      happenings,
      receivedAs,
    );

    // Work tries again, and the agents hear it then.
    if (failure?.transient) {
      return failure;
    }

    return (
      (await this.told(workspaceId, teamId, happenings, receivedAs)) ?? failure
    );
  }

  private async told(
    workspaceId: WorkspaceId,
    teamId: TeamId | null,
    happenings: readonly Happened[],
    receivedAs: string | null,
  ): Promise<DeliveryFailure | null> {
    try {
      for (const each of newsIn(happenings)) {
        const news = await this.newsOf(workspaceId, teamId, each, receivedAs);

        if (news) {
          await this.agents.arrived(news);
        }
      }

      return null;
    } catch (error) {
      this.log.warn(
        { err: error, workspaceId: workspaceId.value, receivedAs },
        'Could not tell the agents what happened',
      );

      // Both sides count one occurrence once, so another try repeats nothing.
      return DeliveryFailure.transient(
        'Spotlight could not tell the agents what happened',
      );
    }
  }

  private async newsOf(
    workspaceId: WorkspaceId,
    teamId: TeamId | null,
    { happened, facts, about }: News,
    receivedAs: string | null,
  ): Promise<Happening | null> {
    const occurrence =
      happened.occurrence ??
      (nonEmpty(receivedAs) ? `${receivedAs}\n${JSON.stringify(facts)}` : null);
    const teamIds = teamId
      ? [teamId]
      : nonEmpty(facts.repository)
        ? await this.origins.teamsIn(
            workspaceId,
            Repository.of(facts.repository),
          )
        : [];

    if (!nonEmpty(occurrence) || teamIds.length === 0) {
      return null;
    }

    return {
      workspaceId,
      teamIds,
      event: happened.happening,
      facts,
      key: `${happened.happening}\n${occurrence}`,
      causedByTask: await this.origins.isFromAgent(
        workspaceId,
        happened.correlationKeys,
      ),
      openTasks: () => this.origins.openTasksOf(workspaceId, about),
    };
  }
}
