import type { InjectedSecrets } from '@secrets/application/contracts/injected-secrets.contract';
import { RunGrantEndings } from '@secrets/application/services/run-grant-endings.service';
import { RunGrantsChanges } from '@secrets/application/services/run-grants-changes';
import { SecretInjection } from '@secrets/application/services/secret-injection.service';
import { Secret } from '@secrets/domain/aggregates/secret.aggregate';
import { NoSuchSecretError } from '@secrets/domain/exceptions/no-such-secret.error';
import { RunGrantsEndedError } from '@secrets/domain/exceptions/run-grants-ended.error';
import { RunLeaseOverError } from '@secrets/domain/exceptions/run-lease-over.error';
import { SecretNotBoundError } from '@secrets/domain/exceptions/secret-not-bound.error';
import { SecretNotGrantedError } from '@secrets/domain/exceptions/secret-not-granted.error';
import { SecretPortNotServedError } from '@secrets/domain/exceptions/secret-port-not-served.error';
import { SecretTargetConflictError } from '@secrets/domain/exceptions/secret-target-conflict.error';
import { SecretId } from '@secrets/domain/value-objects/secret-id.vo';
import { SecretUses } from '@secrets/domain/value-objects/secret-uses.vo';
import {
  BY,
  clockAt,
  definition,
  InMemoryGrants,
  InMemorySecrets,
  InMemoryStore,
  NOW,
  WORKSPACE,
} from '@secrets/testing/secrets.fakes.fake-spec';
import { describe, expect, it } from 'vitest';

const URL = 'https://api.linear.app/graphql';

const setUp = async () => {
  const store = new InMemoryStore();
  const secrets = new InMemorySecrets(store);
  const grants = new InMemoryGrants();

  await secrets.save(
    Secret.create(definition(), {
      id: SecretId.of('secret_linear'),
      workspaceId: WORKSPACE,
      by: BY,
      at: NOW,
    }),
  );
  await secrets.save(
    Secret.create(
      definition({
        name: 'SENTRY_TOKEN',
        value: 'sntrys_1',
        bindings: [{ host: 'sentry.io', name: 'x-sentry-token' }],
      }),
      {
        id: SecretId.of('secret_sentry'),
        workspaceId: WORKSPACE,
        by: BY,
        at: NOW,
      },
    ),
  );

  return {
    injection: new SecretInjection(
      grants,
      new RunGrantsChanges(grants),
      secrets,
    ),
    secrets,
    grants,
    store,
  };
};

const headersOf = async (injected: Promise<InjectedSecrets>) =>
  Object.fromEntries(
    (await injected).injected
      .filter((each) => each.location === 'header')
      .map((each) => [each.name, each.value.revealed()]),
  );

describe('SecretInjection', () => {
  describe('for Spotlight’s own requests', () => {
    it('injects a secret for a host it is bound to', async () => {
      const { injection } = await setUp();

      expect(
        await headersOf(
          injection.forSpotlight({
            workspaceId: WORKSPACE.value,
            secrets: ['LINEAR_API_KEY'],
            url: URL,
          }),
        ),
      ).toEqual({ authorization: 'Bearer lin_api_1' });
    });

    it('rejects two secrets injected in one header for one host', async () => {
      const { injection, secrets } = await setUp();
      await secrets.save(
        Secret.create(definition({ name: 'LINEAR_OTHER' }), {
          id: SecretId.of('secret_other'),
          workspaceId: WORKSPACE,
          by: BY,
          at: NOW,
        }),
      );

      await expect(
        injection.forSpotlight({
          workspaceId: WORKSPACE.value,
          secrets: ['LINEAR_API_KEY', 'LINEAR_OTHER'],
          url: URL,
        }),
      ).rejects.toThrow(SecretTargetConflictError);
    });

    it('injects nothing for a host the secret is not bound to', async () => {
      const { injection } = await setUp();

      await expect(
        injection.forSpotlight({
          workspaceId: WORKSPACE.value,
          secrets: ['LINEAR_API_KEY'],
          url: 'https://sentry.io/api/0/issues/',
        }),
      ).rejects.toThrow(SecretNotBoundError);
    });

    it('injects nothing of another workspace', async () => {
      const { injection } = await setUp();

      await expect(
        injection.forSpotlight({
          workspaceId: 'ws_2',
          secrets: ['LINEAR_API_KEY'],
          url: URL,
        }),
      ).rejects.toThrow(NoSuchSecretError);
    });

    it('injects the rotated value from the moment it is rotated', async () => {
      const { injection, secrets } = await setUp();
      const existing = await secrets.withId(SecretId.of('secret_linear'));

      if (existing === null) {
        throw new Error('expected the Linear secret');
      }
      const rotated = existing.update(
        definition({ value: 'lin_api_2', valueVersion: 2 }),
        BY,
        NOW,
        SecretUses.none(),
      );

      await secrets.save(rotated);

      expect(
        await headersOf(
          injection.forSpotlight({
            workspaceId: WORKSPACE.value,
            secrets: ['LINEAR_API_KEY'],
            url: URL,
          }),
        ),
      ).toEqual({ authorization: 'Bearer lin_api_2' });
    });
  });

  describe('for a request that a host of the workspace sends', () => {
    it('places a stand-in where the binding injects the secret, and opens no value', async () => {
      const { injection, secrets } = await setUp();

      expect(
        await headersOf(
          injection.standInsFor({
            workspaceId: WORKSPACE.value,
            secrets: ['LINEAR_API_KEY'],
            url: URL,
          }),
        ),
      ).toEqual({ authorization: 'Bearer spotlight-egress:LINEAR_API_KEY' });
      expect(
        await headersOf(
          injection.standInsFor({
            workspaceId: WORKSPACE.value,
            secrets: ['SENTRY_TOKEN'],
            url: 'https://sentry.io/api/0/issues/',
          }),
        ),
      ).toEqual({ 'x-sentry-token': 'spotlight-egress:SENTRY_TOKEN' });
      expect(secrets.opened).toEqual([]);
    });

    it('places a stand-in in the query where the binding says', async () => {
      const { injection, secrets } = await setUp();
      await secrets.save(
        Secret.create(
          definition({
            name: 'MAPS_KEY',
            bindings: [
              { host: 'maps.example.com', location: 'query', name: 'key' },
            ],
          }),
          {
            id: SecretId.of('secret_maps'),
            workspaceId: WORKSPACE,
            by: BY,
            at: NOW,
          },
        ),
      );
      const injected = await injection.standInsFor({
        workspaceId: WORKSPACE.value,
        secrets: ['MAPS_KEY'],
        url: 'https://maps.example.com/geo?q=x',
      });

      expect(
        injected.injected.map((each) => [
          each.location,
          each.name,
          each.value.revealed(),
        ]),
      ).toEqual([['query', 'key', 'spotlight-egress:MAPS_KEY']]);
    });

    it('refuses as injection does: a missing secret, a host it is not bound to, two secrets in one header', async () => {
      const { injection, secrets } = await setUp();
      await secrets.save(
        Secret.create(definition({ name: 'LINEAR_OTHER' }), {
          id: SecretId.of('secret_other'),
          workspaceId: WORKSPACE,
          by: BY,
          at: NOW,
        }),
      );

      await expect(
        injection.standInsFor({
          workspaceId: WORKSPACE.value,
          secrets: ['NOWHERE'],
          url: URL,
        }),
      ).rejects.toThrow(NoSuchSecretError);
      await expect(
        injection.standInsFor({
          workspaceId: WORKSPACE.value,
          secrets: ['LINEAR_API_KEY'],
          url: 'https://sentry.io/api/0/issues/',
        }),
      ).rejects.toThrow(SecretNotBoundError);
      await expect(
        injection.standInsFor({
          workspaceId: WORKSPACE.value,
          secrets: ['LINEAR_API_KEY'],
          url: 'http://api.linear.app/graphql',
        }),
      ).rejects.toThrow(SecretNotBoundError);
      await expect(
        injection.standInsFor({
          workspaceId: WORKSPACE.value,
          secrets: ['LINEAR_API_KEY', 'LINEAR_OTHER'],
          url: URL,
        }),
      ).rejects.toThrow(SecretTargetConflictError);
    });

    it('places stand-ins for a run only for what the run was granted', async () => {
      const { injection } = await setUp();

      await injection.grant({
        workspaceId: WORKSPACE.value,
        runId: 'run_1',
        attempt: 1,
        secrets: ['LINEAR_API_KEY'],
      });

      expect(
        await headersOf(
          injection.standInsForRun({
            workspaceId: WORKSPACE.value,
            runId: 'run_1',
            attempt: 1,
            secrets: ['LINEAR_API_KEY'],
            url: URL,
          }),
        ),
      ).toEqual({ authorization: 'Bearer spotlight-egress:LINEAR_API_KEY' });
      await expect(
        injection.standInsForRun({
          workspaceId: WORKSPACE.value,
          runId: 'run_2',
          attempt: 1,
          secrets: ['LINEAR_API_KEY'],
          url: URL,
        }),
      ).rejects.toThrow(SecretNotGrantedError);
    });
  });

  describe('for verifying what a host signed', () => {
    it('reveals the secret without binding it to any host', async () => {
      const { injection } = await setUp();

      const secret = await injection.forVerifying({
        workspaceId: WORKSPACE.value,
        secret: 'SENTRY_TOKEN',
      });

      expect(secret.revealed()).toBe('sntrys_1');
      expect(String(secret)).toBe('[secret]');
      expect(JSON.stringify({ secret })).toBe('{"secret":"[secret]"}');
    });

    it('reveals nothing of another workspace', async () => {
      const { injection } = await setUp();

      await expect(
        injection.forVerifying({ workspaceId: 'ws_2', secret: 'SENTRY_TOKEN' }),
      ).rejects.toThrow(NoSuchSecretError);
    });
  });

  describe('for a run', () => {
    it('grants a run each secret for each host it is bound to', async () => {
      const { injection, grants } = await setUp();

      await injection.grant({
        workspaceId: WORKSPACE.value,
        runId: 'run_1',
        attempt: 1,
        secrets: ['LINEAR_API_KEY', 'LINEAR_API_KEY'],
      });

      expect(
        grants.all.map((each) => [
          each.runId.value,
          each.secretId.value,
          each.host.value,
        ]),
      ).toEqual([['run_1', 'secret_linear', 'api.linear.app']]);
    });

    it('grants nothing it does not have', async () => {
      const { injection, grants } = await setUp();

      await expect(
        injection.grant({
          workspaceId: WORKSPACE.value,
          runId: 'run_1',
          attempt: 1,
          secrets: ['LINEAR_API_KEY', 'GITHUB_TOKEN'],
        }),
      ).rejects.toThrow(NoSuchSecretError);
      expect(grants.all).toEqual([]);
    });

    it('injects a secret granted to the run for a host it is bound to', async () => {
      const { injection } = await setUp();

      await injection.grant({
        workspaceId: WORKSPACE.value,
        runId: 'run_1',
        attempt: 1,
        secrets: ['LINEAR_API_KEY'],
      });

      expect(
        await headersOf(
          injection.forRun({
            workspaceId: WORKSPACE.value,
            runId: 'run_1',
            attempt: 1,
            secrets: ['LINEAR_API_KEY'],
            url: URL,
          }),
        ),
      ).toEqual({ authorization: 'Bearer lin_api_1' });
    });

    it('injects nothing for a run it was not granted to', async () => {
      const { injection } = await setUp();

      await injection.grant({
        workspaceId: WORKSPACE.value,
        runId: 'run_1',
        attempt: 1,
        secrets: ['LINEAR_API_KEY'],
      });

      await expect(
        injection.forRun({
          workspaceId: WORKSPACE.value,
          runId: 'run_2',
          attempt: 1,
          secrets: ['LINEAR_API_KEY'],
          url: URL,
        }),
      ).rejects.toThrow(SecretNotGrantedError);
    });

    it('injects nothing once the run has ended', async () => {
      const { injection, grants } = await setUp();

      for (const runId of ['run_1', 'run_2']) {
        await injection.grant({
          workspaceId: WORKSPACE.value,
          runId,
          attempt: 1,
          secrets: ['LINEAR_API_KEY'],
        });
      }
      await new RunGrantEndings(
        new RunGrantsChanges(grants),
        clockAt(),
      ).endedFor({
        workspaceId: WORKSPACE.value,
        runId: 'run_1',
        attempt: 1,
      });

      expect(grants.all.map((each) => each.runId.value)).toEqual(['run_2']);

      await expect(
        injection.forRun({
          workspaceId: WORKSPACE.value,
          runId: 'run_1',
          attempt: 1,
          secrets: ['LINEAR_API_KEY'],
          url: URL,
        }),
      ).rejects.toThrow(SecretNotGrantedError);
    });

    it('grants nothing to a run whose end was received before anything was granted to it', async () => {
      const { injection, grants } = await setUp();

      await new RunGrantEndings(
        new RunGrantsChanges(grants),
        clockAt(),
      ).endedFor({
        workspaceId: WORKSPACE.value,
        runId: 'run_1',
        attempt: 1,
      });

      await expect(
        injection.grant({
          workspaceId: WORKSPACE.value,
          runId: 'run_1',
          attempt: 1,
          secrets: ['LINEAR_API_KEY'],
        }),
      ).rejects.toThrow(RunGrantsEndedError);
      expect(grants.of('run_1')?.isEnded).toBe(true);
      expect(grants.all).toEqual([]);
    });

    it('grants nothing to an attempt whose lost lease was received before anything was granted to it, and grants the next attempt', async () => {
      const { injection, grants } = await setUp();
      const granting = (attempt: number) =>
        injection.grant({
          workspaceId: WORKSPACE.value,
          runId: 'run_1',
          attempt,
          secrets: ['LINEAR_API_KEY'],
        });

      await new RunGrantEndings(
        new RunGrantsChanges(grants),
        clockAt(),
      ).leaseLost({
        workspaceId: WORKSPACE.value,
        runId: 'run_1',
        attempt: 1,
      });

      await expect(granting(1)).rejects.toThrow(RunLeaseOverError);
      await granting(2);

      expect(grants.all.map((each) => each.host.value)).toEqual([
        'api.linear.app',
      ]);
    });

    it('injects only what the current attempt of the run was granted', async () => {
      const { injection } = await setUp();
      const injecting = (attempt: number) =>
        injection.forRun({
          workspaceId: WORKSPACE.value,
          runId: 'run_1',
          attempt,
          secrets: ['LINEAR_API_KEY'],
          url: URL,
        });

      await injection.grant({
        workspaceId: WORKSPACE.value,
        runId: 'run_1',
        attempt: 1,
        secrets: ['LINEAR_API_KEY'],
      });

      await expect(injecting(2)).rejects.toThrow(SecretNotGrantedError);

      await injection.grant({
        workspaceId: WORKSPACE.value,
        runId: 'run_1',
        attempt: 2,
        secrets: ['LINEAR_API_KEY'],
      });

      expect(await headersOf(injecting(2))).toEqual({
        authorization: 'Bearer lin_api_1',
      });
      await expect(injecting(1)).rejects.toThrow(SecretNotGrantedError);
    });

    it('injects nothing for a host it was rebound away from since the grant', async () => {
      const { injection, secrets } = await setUp();

      await injection.grant({
        workspaceId: WORKSPACE.value,
        runId: 'run_1',
        attempt: 1,
        secrets: ['LINEAR_API_KEY'],
      });

      const existing = await secrets.withId(SecretId.of('secret_linear'));

      if (existing === null) {
        throw new Error('expected the Linear secret');
      }
      await secrets.save(
        existing.update(
          definition({ bindings: [{ host: 'uploads.linear.app' }] }),
          BY,
          NOW,
          SecretUses.none(),
        ),
      );

      await expect(
        injection.forRun({
          workspaceId: WORKSPACE.value,
          runId: 'run_1',
          attempt: 1,
          secrets: ['LINEAR_API_KEY'],
          url: URL,
        }),
      ).rejects.toThrow(SecretNotBoundError);
    });
  });

  describe('on a port of the host', () => {
    const asked = (url: string) => ({
      workspaceId: WORKSPACE.value,
      runId: 'run_1',
      attempt: 1,
      secrets: ['LINEAR_API_KEY'],
      url,
    });

    const ways = [
      'forSpotlight',
      'standInsFor',
      'forRun',
      'standInsForRun',
    ] as const;

    const granted = async () => {
      const { injection, secrets } = await setUp();
      await injection.grant({
        workspaceId: WORKSPACE.value,
        runId: 'run_1',
        attempt: 1,
        secrets: ['LINEAR_API_KEY'],
      });

      return { injection, secrets };
    };

    it.each(ways)('%s injects on port 443, also written out', async (way) => {
      const { injection } = await granted();

      expect(
        await headersOf(
          injection[way](asked('https://api.linear.app:443/graphql')),
        ),
      ).toEqual(await headersOf(injection[way](asked(URL))));
    });

    it.each(ways)(
      '%s refuses any other port, and opens no value',
      async (way) => {
        const { injection, secrets } = await granted();

        await expect(
          injection[way](asked('https://api.linear.app:8443/graphql')),
        ).rejects.toThrow(SecretPortNotServedError);
        expect(secrets.opened).toEqual([]);
      },
    );
  });
});
