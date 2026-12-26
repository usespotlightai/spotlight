import { SecretBinding } from '@secrets/domain/value-objects/secret-binding.vo';
import { SecretName } from '@shared-kernel/domain/value-objects/secret-name.vo';

// A company whose models a harness calls with an API key of the workspace. The harnesses read the key by the name of its secret, and egress injects it at the binding, as `spotlight host init` binds it (data-plane/protocol/harnesskeys.go).
export class ModelProvider {
  static readonly anthropic = new ModelProvider(
    'anthropic',
    'Anthropic',
    SecretName.of('ANTHROPIC_API_KEY'),
    [],
    SecretBinding.of({ host: 'api.anthropic.com', name: 'x-api-key' }),
  );

  static readonly openai = new ModelProvider(
    'openai',
    'OpenAI',
    SecretName.of('OPENAI_API_KEY'),
    [SecretName.of('CODEX_API_KEY')],
    SecretBinding.of({ host: 'api.openai.com', prefix: 'Bearer ' }),
  );

  static readonly all: readonly ModelProvider[] = [
    ModelProvider.anthropic,
    ModelProvider.openai,
  ];

  private constructor(
    readonly id: 'anthropic' | 'openai',
    readonly name: string,
    readonly secretName: SecretName,
    // Other secrets that a harness reads a key of this provider from.
    private readonly alsoNamed: readonly SecretName[],
    readonly binding: SecretBinding,
  ) {}

  get url(): string {
    return `https://${this.binding.host.value}`;
  }

  keyIsNamed(name: SecretName): boolean {
    return [this.secretName, ...this.alsoNamed].some((each) =>
      each.equals(name),
    );
  }
}
