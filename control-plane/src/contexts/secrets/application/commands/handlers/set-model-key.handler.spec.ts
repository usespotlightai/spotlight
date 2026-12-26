import { SetModelKeyHandler } from '@secrets/application/commands/handlers/set-model-key.handler';
import { SetModelKeyCommand } from '@secrets/application/commands/set-model-key.command';
import type { ModelKeyVerdict } from '@secrets/application/ports/model-key-checks.port';
import type { ModelKey } from '@secrets/domain/value-objects/model-key.vo';
import {
  ADMIN,
  accessFor,
  clockAt,
  InMemorySecrets,
  InMemoryStore,
  saveSecret,
  SLUG,
  WORKSPACE,
} from '@secrets/testing/secrets.fakes.fake-spec';
import { forbiddenTo } from '@shared-kernel/application/dto/resource-outcomes.dto';
import { TranslatedDomainError } from '@shared-kernel/application/errors/translated-domain-error';
import { SecretName } from '@shared-kernel/domain/value-objects/secret-name.vo';
import { describe, expect, it, vi } from 'vitest';

const KEY = 'sk-ant-api03-not-a-real-key';

const setUp = ({
  managesSecrets = true,
  verdict = 'accepted',
}: { managesSecrets?: boolean; verdict?: ModelKeyVerdict } = {}) => {
  const store = new InMemoryStore();
  const secrets = new InMemorySecrets(store);
  let within = false;
  const check = vi.fn(async (_key: ModelKey) => {
    expect(within).toBe(false);

    return verdict;
  });
  const handler = new SetModelKeyHandler(
    accessFor(() => managesSecrets),
    secrets,
    { check },
    { generate: () => 'secret_1' },
    clockAt(),
    {
      inTransaction: async (work) => {
        within = true;

        try {
          return await work();
        } finally {
          within = false;
        }
      },
    },
  );

  return {
    secrets,
    check,
    set: (key = KEY, slug = SLUG) =>
      handler.execute(new SetModelKeyCommand(slug, ADMIN, key)),
    stored: async (name: string) => {
      const secret = await secrets.named(WORKSPACE, SecretName.of(name));

      return secret?.holdsValue ? (await store.read(secret)).revealed() : null;
    },
  };
};

describe('SetModelKeyHandler', () => {
  it('stores a key that its provider accepts, asked outside a transaction', async () => {
    const { set, stored, check } = setUp();

    await expect(set()).resolves.toEqual({ outcome: 'set' });
    await expect(stored('ANTHROPIC_API_KEY')).resolves.toBe(KEY);
    expect(check).toHaveBeenCalledOnce();
  });

  it('replaces the key that the workspace has', async () => {
    const { set, stored } = setUp();
    await set();

    await set('sk-ant-api03-another-unreal-key');

    await expect(stored('ANTHROPIC_API_KEY')).resolves.toBe(
      'sk-ant-api03-another-unreal-key',
    );
  });

  it.each([
    ['refused', 'invalid', 'Anthropic does not accept this key.'],
    [
      'no-models',
      'invalid',
      'Anthropic does not let this key read its models.',
    ],
    ['unanswered', 'upstream-error', 'Anthropic did not answer, so try again.'],
  ] as const)(
    'stores nothing when the check ends as %s, and says why',
    async (verdict, kind, message) => {
      const { set, stored, secrets } = setUp({ verdict });

      await expect(set()).rejects.toMatchObject({ kind, message });
      await expect(stored('ANTHROPIC_API_KEY')).resolves.toBeNull();
      expect(secrets.events).toEqual([]);
    },
  );

  it.each(['a first key', 'another key'])(
    'asks to try again when a colleague stores %s during the check',
    async (which) => {
      const { set, check, stored, secrets } = setUp();
      const theirs = 'sk-ant-api03-their-unreal-key';

      if (which === 'another key') {
        await set();
      }

      check.mockImplementationOnce(async () => {
        await set(theirs);

        return 'accepted';
      });

      await expect(set()).rejects.toMatchObject({
        kind: 'conflict',
        message: 'Someone else has just set this key, so try again.',
      });
      await expect(stored('ANTHROPIC_API_KEY')).resolves.toBe(theirs);
      expect(secrets.events.length).toBeGreaterThan(0);
    },
  );

  it('sends no key anywhere for a secret whose value Terraform sets', async () => {
    const { set, secrets, check } = setUp();
    await saveSecret(secrets, 'secret_0', {
      name: 'ANTHROPIC_API_KEY',
      bindings: [{ host: 'api.anthropic.com', name: 'x-api-key' }],
    });

    await expect(set()).rejects.toThrow(TranslatedDomainError);
    expect(check).not.toHaveBeenCalled();
  });

  it('refuses a person who does not manage secrets, before it reads the key', async () => {
    const { set, check } = setUp({ managesSecrets: false });

    await expect(set('hunter2')).resolves.toEqual(forbiddenTo('secrets'));
    expect(check).not.toHaveBeenCalled();
  });

  it('finds no workspace that the caller is not in', async () => {
    await expect(setUp().set(KEY, 'other')).resolves.toBeNull();
  });
});
