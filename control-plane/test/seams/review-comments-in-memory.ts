// Review comments that the oracles of change review keep in memory, with the reaction that follows a comment known on GitHub.
import { ReviewReactions } from '@change-review/application/events/handlers/review-reactions.handler';
import type { ReviewDeliveriesPort } from '@change-review/application/ports/review-deliveries.port';
import type { ReviewComment } from '@change-review/domain/aggregates/review-comment.aggregate';
import { ReviewCommentKnownOnGitHub } from '@change-review/domain/events/review-comment-known-on-github.event';
import type { ReviewCommentRepository } from '@change-review/domain/repositories/review-comment.repository';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { partial } from '@shared-kernel/domain/partial.fake-spec';

type Rows = Map<string, ReviewComment>;

interface ReviewCommentsInMemory {
  readonly repository: ReviewCommentRepository;
  readonly ids: IdGeneratorPort;
  readonly reactions: ReviewReactions;
  // Handles each in a transaction that sees nothing the others write. They commit in the order given, and what one raised is handled before the next commits.
  overlapping(...handling: readonly (() => Promise<void>)[]): Promise<void>;
  all(): readonly ReviewComment[];
}

export const reviewCommentsInMemory = (
  clock: ClockPort,
  initial: readonly ReviewComment[] = [],
): ReviewCommentsInMemory => {
  const committed: Rows = new Map(initial.map((each) => [each.id.value, each]));
  let generated = 0;
  let sees: Rows = committed;
  let writes: Rows = new Map();
  let raised: DomainEvent[] = [];

  const keep = async (comment: ReviewComment) => {
    raised.push(...comment.pullEvents());
    sees.set(comment.id.value, comment);
    writes.set(comment.id.value, comment);
  };
  const repository = partial<ReviewCommentRepository>({
    add: keep,
    save: keep,
    find: async (id) => sees.get(id.value) ?? null,
    onGitHub: async (_workspaceId, id) =>
      [...sees.values()].find((each) => each.github?.id === id) ?? null,
    ofTask: async () => [...sees.values()],
  });
  const ids = {
    generate: () => {
      generated += 1;

      return `comment_${generated}`;
    },
  };
  const reactions = new ReviewReactions(
    repository,
    partial<ReviewDeliveriesPort>({}),
    ids,
    clock,
  );

  const overlapping = async (
    ...handling: readonly (() => Promise<void>)[]
  ): Promise<void> => {
    const transactions: { writes: Rows; raised: DomainEvent[] }[] = [];

    for (const handle of handling) {
      sees = new Map(committed);
      writes = new Map();
      raised = [];
      await handle();
      transactions.push({ writes, raised });
    }

    sees = committed;

    for (const each of transactions) {
      for (const [id, comment] of each.writes) {
        committed.set(id, comment);
      }
      for (const event of each.raised) {
        if (event instanceof ReviewCommentKnownOnGitHub) {
          await reactions.onKnownOnGitHub(event);
        }
      }
    }
  };

  return {
    repository,
    ids,
    reactions,
    overlapping,
    all: () => [...committed.values()],
  };
};
