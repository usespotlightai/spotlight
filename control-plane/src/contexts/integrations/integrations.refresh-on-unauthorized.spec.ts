import type { OAuth2LinkingPort } from '@integrations/application/ports/oauth2-linking.port';
import { PersonToolPolicy } from '@integrations/domain/aggregates/person-tool-policy.aggregate';
import { ConnectionOwner } from '@integrations/domain/value-objects/connection-owner.vo';
import { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';
import { PersonToolRule } from '@integrations/domain/value-objects/person-tool-rule.vo';
import { TokenDestinations } from '@integrations/domain/value-objects/token-destinations.vo';
import { ToolName } from '@integrations/domain/value-objects/tool-name.vo';
import {
  ALICE,
  CALLBACK,
  LINEAR,
  NOW,
  settingUp,
  TASK,
  TEAM,
} from '@integrations/integrations.linear.fake-spec';
import { InMemoryPersonToolPolicies } from '@integrations/integrations.policies.fake-spec';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { describe, expect, it } from 'vitest';

const shownBy = async (linking: Pick<OAuth2LinkingPort, 'offerOf'>) => {
  const offer = await linking.offerOf(
    TeamId.of('team_1'),
    IntegrationKey.of('linear'),
  );

  return offer?.goesTo ?? TokenDestinations.nowhere();
};

describe('OAuth that recovers from a token the service does not accept', () => {
  it('refreshes a token the service did not accept, then sends the call once more, and stores the rotated tokens', async () => {
    const { linear, connectedAs, storedConnection, comment } = settingUp();
    connectedAs('at-1');
    linear.revoke();

    await expect(comment()).resolves.toBe(
      'https://linear.app/acme/issue/ENG-12#at-2',
    );

    const stored = await storedConnection();
    expect(linear.tokenCalls).toBe(1);
    expect(linear.apiCalls).toBe(2);
    expect(stored?.accessToken.value).toBe('at-2');
    expect(stored?.refreshToken?.value).toBe('rt-2');
    expect(stored?.refreshClaim).toBeNull();
  });

  it('refreshes and sends once more for a tool generated from the API spec too', async () => {
    const { linear, connectedAs, storedConnection, issue } = settingUp({
      generated: true,
    });
    connectedAs('at-1');
    linear.revoke();

    await expect(issue()).resolves.toBeNull();

    expect(linear.tokenCalls).toBe(1);
    expect(linear.apiCalls).toBe(2);
    expect((await storedConnection())?.accessToken.value).toBe('at-2');
  });

  it('does not send a third time a call that fails with 401 again after a refresh', async () => {
    const { linear, connectedAs, comment } = settingUp();
    connectedAs('at-1');
    linear.answersUnauthorized = true;

    await expect(comment()).rejects.toThrow(/answered 401/);

    expect(linear.apiCalls).toBe(2);
    expect(linear.tokenCalls).toBe(1);
  });

  it('refreshes once for two calls that fail with 401 at the same time, and both go through', async () => {
    const { linear, connectedAs, comment } = settingUp();
    connectedAs('at-1');
    linear.revoke();
    let release: () => void = () => {};
    linear.answersAfter = new Promise((resolve) => {
      release = resolve;
    });

    const both = Promise.all([comment('One.'), comment('Two.')]);
    setTimeout(() => release(), 20);

    await expect(both).resolves.toEqual([
      'https://linear.app/acme/issue/ENG-12#at-2',
      'https://linear.app/acme/issue/ENG-12#at-2',
    ]);
    expect(linear.tokenCalls).toBe(1);
    expect(linear.apiCalls).toBe(4);
  });

  it('stores the rotated refresh token even when the connection changed during the refresh', async () => {
    const { linear, connections, connectedAs, storedConnection, comment } =
      settingUp();
    connectedAs('at-1');
    linear.revoke();
    linear.whileRefreshing = () =>
      connections.bump(TEAM, LINEAR, ConnectionOwner.person(ALICE));

    await expect(comment()).resolves.toBe(
      'https://linear.app/acme/issue/ENG-12#at-2',
    );

    expect((await storedConnection())?.refreshToken?.value).toBe('rt-2');

    linear.whileRefreshing = () => {};
    linear.revoke();

    await expect(comment()).resolves.toBe(
      'https://linear.app/acme/issue/ENG-12#at-3',
    );
    expect(linear.tokenCalls).toBe(2);
  });

  it('marks the refresh failed when the service does not refresh the connection, and asks the person to connect again', async () => {
    const { linear, connectedAs, storedConnection, comment, tools } =
      settingUp();
    connectedAs('at-1', 'rt-stale');
    linear.revoke();

    await expect(comment()).rejects.toThrow(/answered 401/);

    expect((await storedConnection())?.refreshFailedAt).toEqual(NOW);
    expect(
      (
        await tools.resolve(
          'linear.comment',
          TASK,
          { runId: 'run_1', attempt: 1 },
          ALICE.value,
        )
      )?.missing,
    ).toEqual({
      integration: 'linear',
      integrationName: 'Linear',
      personId: ALICE.value,
      because: 'refresh-failed',
      host: null,
    });
  });

  it('keeps the connection while the service is down, and refreshes it once the service is back', async () => {
    const { linear, connectedAs, storedConnection, comment, tools } =
      settingUp();
    connectedAs('at-1');
    linear.revoke();
    linear.outages.push(503, 429);

    await expect(comment()).rejects.toThrow(/answered 503/);
    await expect(comment()).rejects.toThrow(/answered 429/);

    expect(await storedConnection()).toMatchObject({
      refreshFailedAt: null,
      refreshClaim: null,
    });
    expect(
      (
        await tools.resolve(
          'linear.comment',
          TASK,
          { runId: 'run_1', attempt: 1 },
          ALICE.value,
        )
      )?.missing,
    ).toBeNull();
    await expect(comment()).resolves.toBe(
      'https://linear.app/acme/issue/ENG-12#at-2',
    );
  });

  it('asks to connect again once the service refuses the token, also after it was down', async () => {
    const { linear, connectedAs, storedConnection, comment } = settingUp();
    connectedAs('at-1', 'rt-stale');
    linear.revoke();
    linear.outages.push(503);

    await expect(comment()).rejects.toThrow(/answered 503/);
    expect((await storedConnection())?.refreshFailedAt).toBeNull();

    await expect(comment()).rejects.toThrow(/answered 401/);
    expect((await storedConnection())?.refreshFailedAt).toEqual(NOW);
  });

  it('keeps the connection when the deployment blocks its OAuth2 server, so it refreshes once the server is allowed', async () => {
    const { linear, connectedAs, storedConnection, comment } = settingUp({
      blocked: true,
    });
    connectedAs('at-1', 'rt-1');
    linear.revoke();

    await expect(comment()).rejects.toThrow(/answered 401/);

    expect((await storedConnection())?.refreshFailedAt).toBeNull();
  });

  it('acts as the person who started the task, never as the team', async () => {
    const { connectedAs, tools } = settingUp();
    connectedAs('at-1');

    const resolved = await tools.resolve(
      'linear.comment',
      TASK,
      { runId: 'run_1', attempt: 1 },
      ALICE.value,
    );
    const nobody = await tools.resolve(
      'linear.comment',
      TASK,
      { runId: 'run_1', attempt: 1 },
      null,
    );

    expect(resolved?.actingAs).toEqual({
      actsAs: 'requester',
      personId: ALICE.value,
      linkedAccount: '@alice',
    });
    expect(nobody?.missing?.because).toBe('no-requester');
  });

  it('carries the rule the person set for calls made with their own connection', async () => {
    const policies = new InMemoryPersonToolPolicies();
    await policies.save(
      PersonToolPolicy.none({
        teamId: TEAM,
        personId: ALICE,
        integration: LINEAR,
      }).set(
        ToolName.of('linear.comment'),
        PersonToolRule.of('needs-approval'),
      ),
    );
    const { connectedAs, tools } = settingUp({ policies });
    connectedAs('at-1');

    const resolved = await tools.resolve(
      'linear.comment',
      TASK,
      { runId: 'run_1', attempt: 1 },
      ALICE.value,
    );

    expect(resolved?.personRule).toEqual({
      rule: 'needs-approval',
      personId: ALICE.value,
      personName: 'Alice',
    });
  });

  it('registers a client with the service once when someone connects, and refreshes with it', async () => {
    const { linear, registrations, connectedAs, comment, linking } = settingUp({
      registered: false,
    });
    const linkInput = {
      teamId: TeamId.of('team_1'),
      integration: IntegrationKey.of('linear'),
      by: ALICE,
      owner: 'person' as const,
      returnTo: null,
      agreed: await shownBy(linking),
    };

    await linking.begin(linkInput);
    await linking.begin(linkInput);
    connectedAs('at-1');
    linear.revoke();
    await comment();

    expect(linear.registrations).toBe(1);
    expect(linear.redirectUris).toEqual([[CALLBACK]]);
    expect(linear.tokenCalls).toBe(1);
    expect(registrations.stored?.clientId.value).toBe('dcr-client');
  });

  it('never registers a client while it refreshes', async () => {
    const { linear, connectedAs, comment } = settingUp({ registered: false });
    connectedAs('at-1');
    linear.revoke();

    await expect(comment()).rejects.toThrow(/answered 401/);

    expect(linear.registrations).toBe(0);
    expect(linear.tokenCalls).toBe(0);
  });

  it('proves the code it exchanges with the PKCE verifier its challenge was made from', async () => {
    const { linear, linking } = settingUp();

    const started = await linking.begin({
      teamId: TeamId.of('team_1'),
      integration: IntegrationKey.of('linear'),
      by: ALICE,
      owner: 'person',
      returnTo: '/w/acme/inbox/task_1',
      agreed: await shownBy(linking),
    });

    if (started === null || started === 'offer-changed') {
      throw new Error('it did not begin');
    }

    const url = new URL(started.url);
    linear.challenges.set(
      'the-code',
      url.searchParams.get('code_challenge') ?? '',
    );

    const authorized = await linking.authorized({
      state: url.searchParams.get('state') ?? '',
      code: 'the-code',
      nonce: started.nonce,
      viewerId: ALICE,
    });

    if ('refused' in authorized) {
      throw new Error(authorized.refused);
    }

    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('client_id')).toBe('dcr-client');
    expect(authorized.tokens.accessToken.value).toBe('at-2');
    expect(authorized.tokens.linkedAccount).toBe('@alice');
    expect(authorized.owner).toBe('person');
    expect(linear.verifiers).toHaveLength(1);
  });
});
