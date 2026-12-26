import { InvalidModelKeyError } from '@secrets/domain/exceptions/invalid-model-key.error';
import { ModelProvider } from '@secrets/domain/value-objects/model-provider.vo';
import { SecretValue } from '@secrets/domain/value-objects/secret-value.vo';

const ANTHROPIC = /^sk-ant-api[\w-]{8,500}$/;

// Not a key of another provider that also starts with sk-, so that Spotlight never sends such a key to OpenAI.
const OPENAI = /^sk-(?!ant-|or-)[\w-]{8,500}$/;

// An API key for the models of one provider. The key itself says which one.
export class ModelKey {
  private constructor(
    readonly provider: ModelProvider,
    readonly value: SecretValue,
  ) {}

  static of(raw: string): ModelKey {
    const key = raw.trim();

    if (ANTHROPIC.test(key)) {
      return new ModelKey(ModelProvider.anthropic, SecretValue.of(key));
    }

    if (OPENAI.test(key)) {
      return new ModelKey(ModelProvider.openai, SecretValue.of(key));
    }

    throw new InvalidModelKeyError();
  }
}
