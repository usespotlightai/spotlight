import { InvalidRecipientError } from '@secrets/application/errors/invalid-recipient.error';
import type {
  SealedFor,
  SealingRecipient,
  SecretSealingPort,
} from '@secrets/application/ports/secret-sealing.port';
import { RunGrantEndings } from '@secrets/application/services/run-grant-endings.service';
import { RunGrantsChanges } from '@secrets/application/services/run-grants-changes';
import { RunSecretFetches } from '@secrets/application/services/run-secret-fetches.service';
import type { RunGrants } from '@secrets/domain/aggregates/run-grants.aggregate';
import { RecipientPinnedError } from '@secrets/domain/exceptions/recipient-pinned.error';
import { RunGrantsEndedError } from '@secrets/domain/exceptions/run-grants-ended.error';
import { RunGrantsVersionConflictError } from '@secrets/domain/exceptions/run-grants-version-conflict.error';
import { RunLeaseOverError } from '@secrets/domain/exceptions/run-lease-over.error';
import type { RunGrantsRepository } from '@secrets/domain/repositories/run-grants.repository';
import { SecretId } from '@secrets/domain/value-objects/secret-id.vo';
import { SecretUses } from '@secrets/domain/value-objects/secret-uses.vo';
import type { SecretValue } from '@secrets/domain/value-objects/secret-value.vo';
import {
  bindStored,
  BY,
  clockAt,
  definition,
  fetchedFor,
  InMemoryGrants,
  InMemorySecrets,
  InMemoryStore,
  NOW,
  saveSecret,
  WORKSPACE,
} from '@secrets/testing/secrets.fakes.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { describe, expect, it } from 'vitest';

class SealedInTheOpen implements SecretSealingPort {
  recipientOf(written: string): SealingRecipient {
    if (!['recipient-key', 'another-key'].includes(written)) {
      throw new InvalidRecipientError();
    }

    return { key: written };
  }

  seal(value: SecretValue, to: SealingRecipient, sealedFor: SealedFor): string {
    return `sealed(${value.revealed()}|${to.key}|${sealedFor.subject}|${sealedFor.secretName})`;
  }
}

const FETCHING = {
  workspaceId: WORKSPACE.value,
  runId: 'run_1',
  attempt: 1,
  recipient: 'recipient-key',
  sharedEgress: null,
};

// Runs `change` once, just before the grants of a run are saved.
class GrantsSavedAfter extends InMemoryGrants {
  change: (() => Promise<void>) | null = null;

  override async save(grants: RunGrants): Promise<void> {
    const { change } = this;
    this.change = null;
    await change?.();
    await super.save(grants);
  }
}

const setUp = async (grants = new InMemoryGrants()) => {
  const store = new InMemoryStore();
  const secrets = new InMemorySecrets(store);

  await saveSecret(secrets, 'secret_linear', {
    bindings: [{ host: 'mcp.linear.app', prefix: 'Bearer ' }],
  });
  await saveSecret(secrets, 'secret_sentry', {
    name: 'SENTRY_TOKEN',
    value: 'sntrys_1',
    bindings: [{ host: 'sentry.io', name: 'x-sentry-token' }],
  });
  await saveSecret(secrets, 'secret_loose', { name: 'LOOSE', bindings: [] });
  await saveSecret(secrets, 'secret_staging', {
    name: 'STAGING_LOGIN_PASSWORD',
    value: null,
    valueVersion: null,
    bindings: [{ host: 'staging.example.com' }],
  });
  await saveSecret(secrets, 'secret_linear_bot', {
    name: 'LINEAR_BOT_KEY',
    value: 'lin_bot_1',
    bindings: [{ host: 'mcp.linear.app' }],
  });
  await bindStored(secrets, 'secret_lines', {
    name: 'MULTI_LINE',
    value: 'one\ntwo',
    bindings: [{ host: 'pem.example.com' }],
  });

  return {
    fetches: new RunSecretFetches(
      new RunGrantsChanges(grants),
      secrets,
      new SealedInTheOpen(),
    ),
    grants,
    secrets,
  };
};

describe('RunSecretFetches', () => {
  it('denies, and grants nothing of, a secret injected in the same header for the same host as one before it', async () => {
    const { fetches, grants } = await setUp();

    const fetched = await fetchedFor(fetches, {
      ...FETCHING,
      injectedSecrets: ['LINEAR_API_KEY', 'LINEAR_BOT_KEY'],
    });

    expect(fetched.secrets.map((each) => each.secret)).toEqual([
      'LINEAR_API_KEY',
    ]);
    expect(fetched.denied.map((each) => each.secret)).toEqual([
      'LINEAR_BOT_KEY',
    ]);
    expect(grants.all.map((each) => each.secretId.value)).toEqual([
      'secret_linear',
    ]);
  });

  it('seals for a host only a value that the secret had while it was bound to that host', async () => {
    const saving = new GrantsSavedAfter();
    const { fetches, secrets } = await setUp(saving);
    saving.change = async () => {
      const read = present(await secrets.withId(SecretId.of('secret_linear')));

      await secrets.save(
        read.update(
          definition({
            value: 'lin_api_2',
            valueVersion: 2,
            bindings: [{ host: 'mcp.example.com', prefix: 'Bearer ' }],
          }),
          BY,
          NOW,
          SecretUses.none(),
        ),
      );
    };

    const fetched = await fetchedFor(fetches, {
      ...FETCHING,
      injectedSecrets: ['LINEAR_API_KEY'],
    });

    expect(fetched.secrets.map((each) => [each.host, each.sealed])).toEqual([
      [
        'mcp.linear.app',
        'sealed(lin_api_1|recipient-key|run_1|LINEAR_API_KEY)',
      ],
    ]);
  });

  it('seals the value to the run’s recipient, with where egress injects it', async () => {
    const { fetches } = await setUp();

    await expect(
      fetchedFor(fetches, {
        ...FETCHING,
        injectedSecrets: ['LINEAR_API_KEY'],
      }),
    ).resolves.toEqual({
      secrets: [
        {
          secret: 'LINEAR_API_KEY',
          host: 'mcp.linear.app',
          location: 'header',
          name: 'authorization',
          prefix: 'Bearer ',
          sealed: 'sealed(lin_api_1|recipient-key|run_1|LINEAR_API_KEY)',
        },
      ],
      denied: [],
    });
  });

  it('grants the run each secret it injects, for every host the secret is bound to', async () => {
    const { fetches, grants } = await setUp();

    await fetchedFor(fetches, {
      ...FETCHING,
      injectedSecrets: ['LINEAR_API_KEY', 'SENTRY_TOKEN', 'LINEAR_API_KEY'],
    });

    expect(
      grants.all
        .map((each) => [each.runId.value, each.host.value])
        .sort(([runA, hostA], [runB, hostB]) =>
          runA === runB ? hostA.localeCompare(hostB) : runA.localeCompare(runB),
        ),
    ).toEqual([
      ['run_1', 'mcp.linear.app'],
      ['run_1', 'sentry.io'],
    ]);
  });

  it('denies what it cannot grant, a secret that awaits a value too, says why, and grants the rest', async () => {
    const { fetches } = await setUp();

    const fetched = await fetchedFor(fetches, {
      ...FETCHING,
      injectedSecrets: [
        'NOWHERE',
        'LOOSE',
        'MULTI_LINE',
        'STAGING_LOGIN_PASSWORD',
        'LINEAR_API_KEY',
      ],
    });

    expect(fetched.secrets.map((each) => each.secret)).toEqual([
      'LINEAR_API_KEY',
    ]);
    expect(fetched.denied).toEqual([
      {
        secret: 'NOWHERE',
        reason: 'Secret NOWHERE not found. Please create it first.',
      },
      {
        secret: 'LOOSE',
        reason: 'Secret LOOSE is not bound to any host.',
      },
      {
        secret: 'MULTI_LINE',
        reason:
          'Secret MULTI_LINE contains more than one line. It cannot be sent in a request.',
      },
      {
        secret: 'STAGING_LOGIN_PASSWORD',
        reason:
          'Secret STAGING_LOGIN_PASSWORD has no value. Set it on the Secrets settings page, with spotlight secret set STAGING_LOGIN_PASSWORD, or with value_wo and value_wo_version in Terraform.',
      },
    ]);
  });

  it('rejects a recipient it cannot seal to before granting anything, whatever secrets the run injects', async () => {
    const { fetches, grants } = await setUp();

    await expect(
      fetchedFor(fetches, {
        ...FETCHING,
        recipient: 'not-a-key',
        injectedSecrets: ['SENTRY_TOKEN'],
      }),
    ).rejects.toThrow(InvalidRecipientError);
    expect(grants.all).toEqual([]);
  });

  it('pins the recipient it first sealed to, answering the same recipient again and rejecting any other', async () => {
    const { fetches, grants } = await setUp();
    const fetching = { ...FETCHING, injectedSecrets: ['LINEAR_API_KEY'] };

    const first = await fetchedFor(fetches, fetching);

    await expect(fetchedFor(fetches, fetching)).resolves.toEqual(first);
    await expect(
      fetchedFor(fetches, { ...fetching, recipient: 'another-key' }),
    ).rejects.toThrow(RecipientPinnedError);
    expect(grants.of('run_1')?.recipient?.key).toBe('recipient-key');
  });

  it('fetches again for a later attempt of the run, sealed to that attempt’s own recipient', async () => {
    const { fetches, grants } = await setUp();
    const fetching = { ...FETCHING, injectedSecrets: ['LINEAR_API_KEY'] };

    await fetchedFor(fetches, fetching);

    const again = await fetchedFor(fetches, {
      ...fetching,
      attempt: 2,
      recipient: 'another-key',
    });

    expect(again.secrets.map((each) => each.sealed)).toEqual([
      'sealed(lin_api_1|another-key|run_1|LINEAR_API_KEY)',
    ]);
    expect(grants.of('run_1')?.lease.attempt).toBe(2);
    await expect(fetchedFor(fetches, fetching)).rejects.toThrow(
      RunLeaseOverError,
    );
  });

  it('lets the grants of a lost lease go, rejecting that attempt but fetching the next', async () => {
    const { fetches, grants } = await setUp();
    const fetching = { ...FETCHING, injectedSecrets: ['LINEAR_API_KEY'] };
    const endings = new RunGrantEndings(
      new RunGrantsChanges(grants),
      clockAt(),
    );

    await fetchedFor(fetches, fetching);
    await endings.leaseLost({
      workspaceId: WORKSPACE.value,
      runId: 'run_1',
      attempt: 1,
    });

    expect(grants.all).toEqual([]);
    await expect(fetchedFor(fetches, fetching)).rejects.toThrow(
      RunLeaseOverError,
    );
    await expect(
      fetchedFor(fetches, {
        ...fetching,
        attempt: 2,
        recipient: 'another-key',
      }),
    ).resolves.toMatchObject({ denied: [] });
    expect(grants.all.map((each) => each.host.value)).toEqual([
      'mcp.linear.app',
    ]);
  });

  it('fetches nothing once the run’s grants have ended', async () => {
    const { fetches, grants } = await setUp();
    const fetching = { ...FETCHING, injectedSecrets: ['LINEAR_API_KEY'] };

    await fetchedFor(fetches, fetching);
    await new RunGrantEndings(new RunGrantsChanges(grants), clockAt()).endedFor(
      {
        workspaceId: WORKSPACE.value,
        runId: 'run_1',
        attempt: 1,
      },
    );

    await expect(
      fetchedFor(fetches, { ...fetching, attempt: 2 }),
    ).rejects.toThrow(RunGrantsEndedError);
    expect(grants.all).toEqual([]);
  });

  it('records nothing and opens no value where the runner does not hold the run any more', async () => {
    const { fetches, grants, secrets } = await setUp();

    await expect(
      fetches.fetchSecrets(
        { ...FETCHING, injectedSecrets: ['LINEAR_API_KEY'] },
        async () => false,
      ),
    ).resolves.toBeNull();
    expect(grants.of('run_1')).toBeUndefined();
    expect(secrets.opened).toEqual([]);
  });

  it('says that egress can ask again where the grants keep changing under it', async () => {
    const { secrets } = await setUp();
    const fetches = new RunSecretFetches(
      new RunGrantsChanges(
        partial<RunGrantsRepository>({
          find: async () => null,
          save: async () => {
            throw new RunGrantsVersionConflictError('run_1');
          },
        }),
      ),
      secrets,
      new SealedInTheOpen(),
    );

    await expect(
      fetchedFor(fetches, { ...FETCHING, injectedSecrets: ['LINEAR_API_KEY'] }),
    ).rejects.toMatchObject({
      kind: 'unavailable',
      message:
        'Too many requests change the secret grants of run run_1 at the same time. Please try again.',
    });
  });
});
