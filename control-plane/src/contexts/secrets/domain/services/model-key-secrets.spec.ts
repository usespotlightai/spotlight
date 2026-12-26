import { Secret } from '@secrets/domain/aggregates/secret.aggregate';
import { SecretNotBoundError } from '@secrets/domain/exceptions/secret-not-bound.error';
import { SecretValueFromTerraformError } from '@secrets/domain/exceptions/secret-value-from-terraform.error';
import { ModelKeySecrets } from '@secrets/domain/services/model-key-secrets';
import { ModelKey } from '@secrets/domain/value-objects/model-key.vo';
import { SecretId } from '@secrets/domain/value-objects/secret-id.vo';
import {
  BY,
  definition,
  NOW,
  WORKSPACE,
} from '@secrets/testing/secrets.fakes.fake-spec';
import { describe, expect, it } from 'vitest';

const KEY = ModelKey.of('sk-ant-api03-not-a-real-key');

const ANTHROPIC = [{ host: 'api.anthropic.com', name: 'x-api-key' }];

const secret = (over: Parameters<typeof definition>[0]) =>
  Secret.create(definition(over), {
    id: SecretId.of('secret_1'),
    workspaceId: WORKSPACE,
    by: BY,
    at: NOW,
  });

const holding = (existing: Secret | null, key = KEY) =>
  ModelKeySecrets.holding(existing, key, {
    newId: () => SecretId.of('secret_new'),
    workspaceId: WORKSPACE,
    by: BY,
    at: NOW,
  });

const awaiting = { value: null, valueVersion: null };

describe('the secret that holds a model key', () => {
  it.each([
    [
      'sk-ant-api03-not-a-real-key',
      { host: 'api.anthropic.com', name: 'x-api-key', prefix: '' },
    ],
    [
      'sk-proj-not-a-real-key',
      { host: 'api.openai.com', name: 'authorization', prefix: 'Bearer ' },
    ],
  ])('binds a new secret for %s as its provider reads it', (raw, bound) => {
    const made = holding(null, ModelKey.of(raw));

    expect(made.id.value).toBe('secret_new');
    expect(made.holdsValue).toBe(true);
    expect(made.valueOrigin.kind).toBe('spotlight');
    expect(
      made.bindings.all.map((each) => ({
        host: each.host.value,
        name: each.target.name,
        prefix: each.prefix,
      })),
    ).toEqual([bound]);
  });

  it('is the one that the workspace has already', () => {
    const existing = secret({
      name: 'ANTHROPIC_API_KEY',
      bindings: ANTHROPIC,
      ...awaiting,
    });

    expect(holding(existing).id.value).toBe('secret_1');
    expect(holding(existing).holdsValue).toBe(true);
  });

  it('cannot be one that is bound to another host, which would get the key', () => {
    expect(() =>
      holding(
        secret({
          name: 'ANTHROPIC_API_KEY',
          bindings: [{ host: 'gateway.example.com' }],
          ...awaiting,
        }),
      ),
    ).toThrow(SecretNotBoundError);
  });

  it('cannot be one whose value Terraform sets', () => {
    expect(() =>
      holding(secret({ name: 'ANTHROPIC_API_KEY', bindings: ANTHROPIC })),
    ).toThrow(SecretValueFromTerraformError);
  });
});

describe('whether a workspace has a usable model key', () => {
  it.each(['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'CODEX_API_KEY'])(
    'counts %s with a value and a host',
    (name) => {
      expect(ModelKeySecrets.anyUsable([secret({ name })])).toBe(true);
    },
  );

  it.each([
    ['no secret', []],
    ['another secret', [secret({ name: 'LINEAR_API_KEY' })]],
    [
      'a Claude subscription token',
      [secret({ name: 'CLAUDE_CODE_OAUTH_TOKEN' })],
    ],
    [
      'a key that awaits its value',
      [secret({ name: 'ANTHROPIC_API_KEY', ...awaiting })],
    ],
    [
      'a key that is bound to no host',
      [secret({ name: 'ANTHROPIC_API_KEY', bindings: [] })],
    ],
  ])('does not count %s', (_what, secrets) => {
    expect(ModelKeySecrets.anyUsable(secrets)).toBe(false);
  });
});
