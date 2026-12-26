import { InvalidModelKeyError } from '@secrets/domain/exceptions/invalid-model-key.error';
import { ModelProvider } from '@secrets/domain/value-objects/model-provider.vo';
import { SecretValue } from '@secrets/domain/value-objects/secret-value.vo';

const ANTHROPIC = /^sk-ant-api[\w-]{8,500}$/;

// Many providers start their keys with sk-. Only a prefix of OpenAI, or the mark that it writes into each key without one, tells that a key is not of another provider, to which Spotlight would leak it.
const OPENAI =
  /^sk-(?:(?:proj|svcacct)-[\w-]{8,500}|(?!ant-|or-|admin-)[\w-]{0,250}T3BlbkFJ[\w-]{0,250})$/;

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
