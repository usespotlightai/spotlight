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
import { SecretName } from '@shared-kernel/domain/value-objects/secret-name.vo';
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

const names = (...all: string[]) => all.map((each) => SecretName.of(each));

const CLAUDE_CODE = names('ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN');
const CODEX = names('CODEX_API_KEY', 'OPENAI_API_KEY');
const OPENCODE = names(
  'ANTHROPIC_API_KEY',
  'OPENAI_API_KEY',
  'OPENROUTER_API_KEY',
);

const fitOf = (
  secrets: readonly Secret[],
  harnessKeys: readonly SecretName[],
) => {
  const fit = ModelKeySecrets.fitOf(secrets, harnessKeys);

  return {
    fits: fit.fits,
    providers: fit.providers.map((each) => each.name),
    otherProvider: fit.otherProvider?.name ?? null,
  };
};

describe('how the model keys of a workspace fit a harness', () => {
  it.each([
    ['ANTHROPIC_API_KEY', CLAUDE_CODE, ['Anthropic']],
    ['OPENAI_API_KEY', CODEX, ['OpenAI']],
    ['CODEX_API_KEY', CODEX, ['OpenAI']],
    ['OPENAI_API_KEY', OPENCODE, ['Anthropic', 'OpenAI']],
  ])('fits %s to a harness that reads it', (name, harnessKeys, providers) => {
    expect(fitOf([secret({ name })], harnessKeys)).toEqual({
      fits: true,
      providers,
      otherProvider: null,
    });
  });

  it.each([
    ['OPENAI_API_KEY', CLAUDE_CODE, ['Anthropic'], 'OpenAI'],
    ['CODEX_API_KEY', CLAUDE_CODE, ['Anthropic'], 'OpenAI'],
    ['ANTHROPIC_API_KEY', CODEX, ['OpenAI'], 'Anthropic'],
    // OpenCode reads a key of OpenAI, but not from this secret.
    ['CODEX_API_KEY', OPENCODE, ['Anthropic', 'OpenAI'], null],
  ])(
    'does not fit %s to a harness that does not read it',
    (name, harnessKeys, providers, otherProvider) => {
      expect(fitOf([secret({ name })], harnessKeys)).toEqual({
        fits: false,
        providers,
        otherProvider,
      });
    },
  );

  it('fits one key of several', () => {
    expect(
      fitOf(
        [
          secret({ name: 'OPENAI_API_KEY' }),
          secret({ name: 'ANTHROPIC_API_KEY' }),
        ],
        CLAUDE_CODE,
      ),
    ).toEqual({
      fits: true,
      providers: ['Anthropic'],
      otherProvider: 'OpenAI',
    });
  });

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
    expect(fitOf(secrets, CLAUDE_CODE)).toEqual({
      fits: false,
      providers: ['Anthropic'],
      otherProvider: null,
    });
  });

  it('counts no OpenRouter or Cursor key', () => {
    expect(fitOf([secret({ name: 'OPENROUTER_API_KEY' })], OPENCODE).fits).toBe(
      false,
    );
    expect(
      fitOf([secret({ name: 'CURSOR_API_KEY' })], names('CURSOR_API_KEY')),
    ).toEqual({ fits: false, providers: [], otherProvider: null });
  });
});
