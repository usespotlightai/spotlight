import { ModelKeys } from '@secrets/application/services/model-keys.service';
import { Secret } from '@secrets/domain/aggregates/secret.aggregate';
import type { SecretRepository } from '@secrets/domain/repositories/secret.repository';
import { SecretId } from '@secrets/domain/value-objects/secret-id.vo';
import {
  BY,
  definition,
  NOW,
  WORKSPACE,
} from '@secrets/testing/secrets.fakes.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { SecretName } from '@shared-kernel/domain/value-objects/secret-name.vo';
import { describe, expect, it, vi } from 'vitest';

const fitOf = (name: string, harnessKey: string) => {
  const secret = Secret.create(definition({ name }), {
    id: SecretId.of('secret_1'),
    workspaceId: WORKSPACE,
    by: BY,
    at: NOW,
  });
  const secrets = partial<SecretRepository>({
    inWorkspace: vi.fn(async () => [secret]),
  });

  return new ModelKeys(secrets).fitOf(WORKSPACE, [SecretName.of(harnessKey)]);
};

describe('ModelKeys', () => {
  it('names the provider of a key that fits', async () => {
    await expect(
      fitOf('ANTHROPIC_API_KEY', 'ANTHROPIC_API_KEY'),
    ).resolves.toEqual({
      fits: true,
      providers: ['Anthropic'],
      otherProvider: null,
    });
  });

  it('names the provider that the harness needs a key of, and the other one that there is a key of', async () => {
    await expect(fitOf('OPENAI_API_KEY', 'ANTHROPIC_API_KEY')).resolves.toEqual(
      { fits: false, providers: ['Anthropic'], otherProvider: 'OpenAI' },
    );
  });
});
