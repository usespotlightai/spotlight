import type { ModelKey } from '@secrets/domain/value-objects/model-key.vo';

export const MODEL_KEY_CHECKS = Symbol('MODEL_KEY_CHECKS');

// refused: the provider does not know the key. no-models: it knows the key, but does not let it read the models. unanswered: it did not say.
export type ModelKeyVerdict =
  | 'accepted'
  | 'refused'
  | 'no-models'
  | 'unanswered';

export interface ModelKeyChecksPort {
  check(key: ModelKey): Promise<ModelKeyVerdict>;
}
