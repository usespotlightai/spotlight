import type {
  CommentPlace,
  ConfigChangeOutcomeComment,
} from '@insights/domain/aggregates/config-change-outcome-comment.aggregate';
import type { ScopedRemoval } from '@insights/domain/repositories/scoped-removal';

export interface ConfigChangeOutcomeCommentRepository extends ScopedRemoval<ConfigChangeOutcomeComment> {
  find(place: CommentPlace): Promise<ConfigChangeOutcomeComment | null>;

  due(now: Date, max: number): Promise<readonly CommentPlace[]>;

  add(comment: ConfigChangeOutcomeComment): Promise<void>;

  save(comment: ConfigChangeOutcomeComment): Promise<void>;
}
