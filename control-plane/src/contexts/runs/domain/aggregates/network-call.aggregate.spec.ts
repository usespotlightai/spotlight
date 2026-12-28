import { NetworkCall } from '@runs/domain/aggregates/network-call.aggregate';
import { NetworkCallQueued } from '@runs/domain/events/network-call-queued.event';
import { CallSecretsExpiredError } from '@runs/domain/exceptions/call-secrets-expired.error';
import { CallSecretsRedeemedError } from '@runs/domain/exceptions/call-secrets-redeemed.error';
import { InvalidNetworkCallTransitionError } from '@runs/domain/exceptions/invalid-network-call-transition.error';
import { InvalidNetworkCallError } from '@runs/domain/exceptions/invalid-network-call.error';
import { NotThisHostsCallError } from '@runs/domain/exceptions/not-this-hosts-call.error';
import { WrongCallSecretsTokenError } from '@runs/domain/exceptions/wrong-call-secrets-token.error';
import { CallSecretsClaim } from '@runs/domain/value-objects/call-secrets-claim.vo';
import { CallingHost } from '@runs/domain/value-objects/calling-host.vo';
import { NetworkCallId } from '@runs/domain/value-objects/network-call-id.vo';
import { NetworkRequest } from '@runs/domain/value-objects/network-request.vo';
import { NetworkResponse } from '@runs/domain/value-objects/network-response.vo';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { RunnerImage } from '@shared-kernel/domain/value-objects/runner-image.vo';
import { RunnerOffer } from '@shared-kernel/domain/value-objects/runner-offer.vo';
import { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import { SecretName } from '@shared-kernel/domain/value-objects/secret-name.vo';
import { TokenHash } from '@shared-kernel/domain/value-objects/token-hash.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-09-26T09:00:00.000Z');
const later = (ms: number) => new Date(NOW.getTime() + ms);
const HOST = CallingHost.of('01J8ZQ4Y7N3K5V2W9X6RTBHCDE');

const REQUEST = NetworkRequest.of({
  method: 'POST',
  url: 'http://audit.internal:8080/hooks',
  headers: { 'content-type': 'application/json' },
  body: new TextEncoder().encode('{"hook":"core/audit"}'),
  timeoutMs: 10_000,
  confidentialHeaders: [],
});

const OK = NetworkResponse.of({
  status: 200,
  headers: { 'content-type': 'application/json' },
  body: new TextEncoder().encode('{"ok":true}'),
  ms: 84,
});

const OFFER = RunnerOffer.of(['vpc-internal']);

const queued = (placement = RunnerPlacement.anywhere()) =>
  NetworkCall.queue({
    placement,
    id: NetworkCallId.of('call_1'),
    workspaceId: WorkspaceId.of('ws_1'),
    request: REQUEST,
    expiresAt: later(15_000),
    now: NOW,
  });

describe('NetworkCall', () => {
  it('waits for a host once queued', () => {
    const call = queued();

    expect(call.stateAt(NOW)).toBe('waiting');
    expect(call.queuedAt).toEqual(NOW);
    expect(call.response).toBeNull();
    expect(call.pullEvents()).toEqual([
      new NetworkCallQueued(NetworkCallId.of('call_1'), WorkspaceId.of('ws_1')),
    ]);
  });

  it('must leave a host time to send it', () => {
    expect(() =>
      NetworkCall.queue({
        placement: RunnerPlacement.anywhere(),
        id: NetworkCallId.of('call_1'),
        workspaceId: WorkspaceId.of('ws_1'),
        request: REQUEST,
        expiresAt: NOW,
        now: NOW,
      }),
    ).toThrow(InvalidNetworkCallError);
  });

  it('is queued with an address of at most 8,192 characters', () => {
    const queuedTo = (length: number) => () =>
      NetworkCall.queue({
        placement: RunnerPlacement.anywhere(),
        id: NetworkCallId.of('call_1'),
        workspaceId: WorkspaceId.of('ws_1'),
        request: NetworkRequest.of({
          method: 'GET',
          url: 'https://a.example.com/'.padEnd(length, 'x'),
          headers: {},
          body: new Uint8Array(),
          timeoutMs: 5_000,
          confidentialHeaders: [],
        }),
        expiresAt: later(15_000),
        now: NOW,
      });

    expect(queuedTo(8_192)).not.toThrow();
    expect(queuedTo(8_193)).toThrow(
      'address, once encoded, can have at most 8192 characters',
    );
  });

  it('names its hosts by labels only', () => {
    expect(() =>
      queued(RunnerPlacement.anywhere().in(RunnerImage.of('runner:1'))),
    ).toThrow('must name its hosts by labels only');
  });

  it('expires once its time is up unanswered', () => {
    expect(queued().stateAt(later(15_000))).toBe('expired');
    expect(
      queued().claimedBy(HOST, OFFER, later(1_000)).stateAt(later(15_000)),
    ).toBe('expired');
  });

  it('is claimed by one host', () => {
    const claimed = queued().claimedBy(HOST, OFFER, later(1_000));

    expect(claimed.progress).toEqual({
      kind: 'claimed',
      by: HOST,
      at: later(1_000),
    });
    expect(() => claimed.claimedBy(HOST, OFFER, later(2_000))).toThrow(
      InvalidNetworkCallTransitionError,
    );
  });

  it('is claimed only by a host with a label it names', () => {
    const placed = queued(RunnerPlacement.of(['eu', 'vpc-internal']));

    expect(placed.claimedBy(HOST, OFFER, NOW).progress.kind).toBe('claimed');
    expect(() => placed.claimedBy(HOST, RunnerOffer.none(), NOW)).toThrow(
      'Network call call_1 is for hosts with the label eu or vpc-internal.',
    );
  });

  it('is never claimed once expired', () => {
    expect(() => queued().claimedBy(HOST, OFFER, later(15_000))).toThrow(
      'Network call call_1 is expired. It cannot be claimed.',
    );
  });

  it('keeps the response the host sent', () => {
    const answered = queued()
      .claimedBy(HOST, OFFER, later(1_000))
      .recordResponse(HOST, OK, later(2_000));

    expect(answered.stateAt(later(60_000))).toBe('answered');
    expect(answered.response).toBe(OK);
    expect(answered.progress).toMatchObject({
      kind: 'answered',
      by: HOST,
      claimedAt: later(1_000),
      at: later(2_000),
    });
  });

  it('keeps none of what it was signed with, where the service sends it back', () => {
    const answered = NetworkCall.queue({
      placement: RunnerPlacement.anywhere(),
      id: NetworkCallId.of('call_1'),
      workspaceId: WorkspaceId.of('ws_1'),
      request: NetworkRequest.of({
        method: 'POST',
        url: 'http://audit.internal:8080/hooks',
        headers: { 'x-token': 'token_1234', 'x-other': 'other_1234' },
        body: new Uint8Array(),
        timeoutMs: 10_000,
        confidentialHeaders: ['x-token'],
      }),
      expiresAt: later(15_000),
      now: NOW,
    })
      .claimedBy(HOST, OFFER, later(1_000))
      .recordResponse(
        HOST,
        NetworkResponse.of({
          status: 200,
          body: new TextEncoder().encode(
            String.raw`{"got":"token_1234 \u0074oken_1234 \u0074\u006F\u006b\u0065\u006e_1234 other_1234"}`,
          ),
          ms: 5,
        }),
        later(2_000),
      );

    expect(new TextDecoder().decode(answered.response?.body)).toBe(
      '{"got":"[secret] [secret] [secret] other_1234"}',
    );
  });

  it('keeps no authorization that an action of an integration sent', () => {
    const { confidential } = NetworkRequest.of({
      method: 'GET',
      url: 'http://audit.internal/me',
      headers: { Authorization: 'Basic bWU6cGE1NXdvcmQ=' },
      body: new Uint8Array(),
      timeoutMs: 10_000,
      confidentialHeaders: ['authorization'],
    });
    const echoed = NetworkResponse.of({
      status: 200,
      body: Buffer.from('got Basic bWU6cGE1NXdvcmQ='),
      ms: 5,
    }).without(confidential);

    expect(Buffer.from(echoed.body).toString()).toBe('got [secret]');
  });

  it('keeps no password of its address, once answered, expired or cancelled', () => {
    const waiting = NetworkCall.queue({
      placement: RunnerPlacement.anywhere(),
      id: NetworkCallId.of('call_1'),
      workspaceId: WorkspaceId.of('ws_1'),
      request: NetworkRequest.of({
        method: 'POST',
        url: 'http://me:pä55word@audit.internal/hooks',
        headers: {},
        body: new Uint8Array(),
        timeoutMs: 10_000,
        confidentialHeaders: [],
      }),
      expiresAt: later(15_000),
      now: NOW,
    });
    const claimed = waiting.claimedBy(HOST, OFFER, later(1_000));
    const answered = claimed.recordResponse(
      HOST,
      NetworkResponse.of({
        status: 401,
        body: new TextEncoder().encode(
          'no pä55word, p%C3%A4%35%35word or Basic bWU6cMOkNTV3b3Jk',
        ),
        ms: 5,
      }),
      later(2_000),
    );

    expect(claimed.request.url).toContain('me:p');
    expect(new TextDecoder().decode(answered.response?.body)).toBe(
      'no [secret], [secret] or Basic [secret]',
    );
    for (const each of [
      answered,
      claimed.expire(later(15_000)),
      waiting.cancel(later(2_000)),
    ]) {
      expect(each.request.url).toBe('http://audit.internal/hooks');
    }
  });

  it('gets a response once', () => {
    const answered = queued()
      .claimedBy(HOST, OFFER, later(1_000))
      .recordResponse(HOST, OK, later(2_000));

    expect(() => answered.recordResponse(HOST, OK, later(3_000))).toThrow(
      'Network call call_1 was already answered.',
    );
  });

  it('takes no response once expired', () => {
    expect(() =>
      queued()
        .claimedBy(HOST, OFFER, later(1_000))
        .recordResponse(HOST, OK, later(15_000)),
    ).toThrow('Network call call_1 expired before it was answered.');
  });

  it('takes no response before a host claims it', () => {
    expect(() => queued().recordResponse(HOST, OK, later(1_000))).toThrow(
      'Network call call_1 is not claimed by a host yet.',
    );
  });

  it('takes a response only from the host that claimed it', () => {
    expect(() =>
      queued()
        .claimedBy(HOST, OFFER, later(1_000))
        .recordResponse(CallingHost.of('host_2'), OK, later(2_000)),
    ).toThrow(NotThisHostsCallError);
  });

  it('discards what it sent once answered, keeping where it went', () => {
    const answered = queued()
      .claimedBy(HOST, OFFER, later(1_000))
      .recordResponse(HOST, OK, later(2_000));

    expect(answered.request.headers).toEqual({});
    expect(answered.request.body.byteLength).toBe(0);
    expect(answered.request.method).toBe('POST');
    expect(answered.request.url).toBe('http://audit.internal:8080/hooks');
  });

  it('discards what it would have sent once it expires, and is never claimed again', () => {
    const expired = queued().expire(later(15_000));

    expect(expired.progress).toEqual({
      kind: 'expired',
      at: later(15_000),
      claimed: false,
    });
    expect(expired.request.headers).toEqual({});
    expect(expired.request.body.byteLength).toBe(0);
    expect(expired.stateAt(later(15_000))).toBe('expired');
    expect(() => expired.claimedBy(HOST, OFFER, later(15_000))).toThrow(
      InvalidNetworkCallTransitionError,
    );
  });

  it('is cancelled by whoever waited for it, discarding what it would have sent', () => {
    const cancelled = queued()
      .claimedBy(HOST, OFFER, later(1_000))
      .cancel(later(5_000));

    expect(cancelled.progress).toEqual({
      kind: 'cancelled',
      at: later(5_000),
      claimed: true,
    });
    expect(cancelled.stateAt(later(60_000))).toBe('cancelled');
    expect(cancelled.request.headers).toEqual({});
    expect(() => cancelled.recordResponse(HOST, OK, later(6_000))).toThrow(
      'Network call call_1 was cancelled. Its caller stopped waiting for it.',
    );
    expect(() =>
      queued().cancel(later(1)).claimedBy(HOST, OFFER, later(2)),
    ).toThrow(
      'Network call call_1 was cancelled. Its caller stopped waiting for it.',
    );
  });

  it('is stored a week after it completes, then purged', () => {
    const answered = queued()
      .claimedBy(HOST, OFFER, later(1_000))
      .recordResponse(HOST, OK, later(2_000));
    const week = 7 * 24 * 60 * 60_000;

    expect(answered.isPastRetention(later(2_000 + week - 1))).toBe(false);
    expect(() => answered.purge(later(2_000 + week - 1))).toThrow(
      InvalidNetworkCallTransitionError,
    );
    expect(answered.purge(later(2_000 + week)).isDiscarded).toBe(true);
    expect(NetworkCall.retentionCutoff(later(week))).toEqual(NOW);
  });

  it('is never purged while it waits', () => {
    expect(queued().isPastRetention(later(30 * 24 * 60 * 60_000))).toBe(false);
  });

  it('stays answered when cancelled after its response came', () => {
    const answered = queued()
      .claimedBy(HOST, OFFER, later(1_000))
      .recordResponse(HOST, OK, later(2_000));

    expect(answered.cancel(later(3_000))).toBe(answered);
  });

  it('cannot expire before its time is up', () => {
    expect(() => queued().expire(later(14_999))).toThrow(
      InvalidNetworkCallTransitionError,
    );
  });

  it('stays answered once it gets a response, however late the expiry comes', () => {
    const answered = queued()
      .claimedBy(HOST, OFFER, later(1_000))
      .recordResponse(HOST, OK, later(2_000));

    expect(answered.expire(later(60_000))).toBe(answered);
  });

  it('will not be read back completed while it still has what it sent', () => {
    expect(() =>
      NetworkCall.rehydrate({
        id: NetworkCallId.of('call_1'),
        workspaceId: WorkspaceId.of('ws_1'),
        request: REQUEST,
        secrets: [],
        placement: RunnerPlacement.anywhere(),
        secretsClaim: null,
        queuedAt: NOW,
        expiresAt: later(15_000),
        progress: { kind: 'expired', at: later(15_000), claimed: false },
        version: 1,
      }),
    ).toThrow(InconsistentStateError);
  });

  it('belongs to the workspace that queued it', () => {
    expect(queued().belongsTo(WorkspaceId.of('ws_1'))).toBe(true);
    expect(queued().belongsTo(WorkspaceId.of('ws_2'))).toBe(false);
  });

  it('will not be read back expiring before it was queued', () => {
    expect(() =>
      NetworkCall.rehydrate({
        id: NetworkCallId.of('call_1'),
        workspaceId: WorkspaceId.of('ws_1'),
        request: REQUEST,
        secrets: [],
        placement: RunnerPlacement.anywhere(),
        secretsClaim: null,
        queuedAt: NOW,
        expiresAt: later(-1),
        progress: { kind: 'waiting' },
        version: 0,
      }),
    ).toThrow(InconsistentStateError);
  });
});

describe('NetworkRequest', () => {
  const requesting = (over: Partial<Parameters<typeof NetworkRequest.of>[0]>) =>
    NetworkRequest.of({
      method: 'post',
      url: 'https://audit.acme.dev/hooks',
      headers: {},
      body: new Uint8Array(),
      timeoutMs: 1_000,
      ...over,
      confidentialHeaders: [],
    });

  it('sends with the method named, in capitals', () => {
    expect(requesting({}).method).toBe('POST');
  });

  it('is sent over http or https only', () => {
    expect(() => requesting({ url: 'file:///etc/passwd' })).toThrow(
      InvalidNetworkCallError,
    );
    expect(() => requesting({ url: 'not a url' })).toThrow(
      InvalidNetworkCallError,
    );
  });

  it('waits a sensible while for its response', () => {
    expect(() => requesting({ timeoutMs: 0 })).toThrow(InvalidNetworkCallError);
    expect(() => requesting({ timeoutMs: 60_001 })).toThrow(
      InvalidNetworkCallError,
    );
  });
});

const TOKEN = TokenHash.of('a'.repeat(64));
const OTHER_TOKEN = TokenHash.of('b'.repeat(64));
const OTHER_HOST = CallingHost.of('01J8ZQ4Y7N3K5V2W9X6RTBHXXX');

const naming = (...secrets: string[]) =>
  NetworkCall.queue({
    placement: RunnerPlacement.anywhere(),
    id: NetworkCallId.of('call_1'),
    workspaceId: WorkspaceId.of('ws_1'),
    request: REQUEST,
    secrets: secrets.map((each) => SecretName.of(each)),
    expiresAt: later(15_000),
    now: NOW,
  });

describe('NetworkCall secrets', () => {
  it('names each secret it injects once', () => {
    expect(
      naming(
        'SLACK_BOT_TOKEN',
        'SLACK_BOT_TOKEN',
        'LINEAR_API_KEY',
      ).secrets.map((each) => each.value),
    ).toEqual(['SLACK_BOT_TOKEN', 'LINEAR_API_KEY']);
  });

  it('keeps the hash of a token to redeem its secrets only when it names secrets', () => {
    const named = naming('SLACK_BOT_TOKEN').claimedBy(HOST, OFFER, NOW, TOKEN);
    const unnamed = queued().claimedBy(HOST, OFFER, NOW, TOKEN);

    expect(named.secretsClaim?.tokenHash).toEqual(TOKEN);
    expect(named.secretsClaim?.redeemedAt).toBeNull();
    expect(unnamed.secretsClaim).toBeNull();
  });

  it('is never claimed without a token when it names secrets', () => {
    expect(() => naming('SLACK_BOT_TOKEN').claimedBy(HOST, OFFER, NOW)).toThrow(
      InvalidNetworkCallError,
    );
  });

  it('redeems its secrets once, for the host that claimed it, with its token', () => {
    const claimed = naming('SLACK_BOT_TOKEN').claimedBy(
      HOST,
      OFFER,
      NOW,
      TOKEN,
    );

    const redeemed = claimed.redeemSecrets(HOST, TOKEN, later(1_000));

    expect(redeemed.secretsClaim?.redeemedAt).toEqual(later(1_000));
    expect(() => redeemed.redeemSecrets(HOST, TOKEN, later(2_000))).toThrow(
      CallSecretsRedeemedError,
    );
  });

  it('redeems nothing with another token, or with no token issued', () => {
    const claimed = naming('SLACK_BOT_TOKEN').claimedBy(
      HOST,
      OFFER,
      NOW,
      TOKEN,
    );

    expect(() => claimed.redeemSecrets(HOST, OTHER_TOKEN, NOW)).toThrow(
      WrongCallSecretsTokenError,
    );
    expect(() =>
      queued()
        .claimedBy(HOST, OFFER, NOW, TOKEN)
        .redeemSecrets(HOST, TOKEN, NOW),
    ).toThrow(WrongCallSecretsTokenError);
    expect(() =>
      naming('SLACK_BOT_TOKEN').redeemSecrets(HOST, TOKEN, NOW),
    ).toThrow(WrongCallSecretsTokenError);
  });

  it('redeems nothing for a host that did not claim it', () => {
    const claimed = naming('SLACK_BOT_TOKEN').claimedBy(
      HOST,
      OFFER,
      NOW,
      TOKEN,
    );

    expect(() => claimed.redeemSecrets(OTHER_HOST, TOKEN, NOW)).toThrow(
      NotThisHostsCallError,
    );
  });

  it('redeems nothing once it expired, was cancelled, or was answered', () => {
    const claimed = naming('SLACK_BOT_TOKEN').claimedBy(
      HOST,
      OFFER,
      NOW,
      TOKEN,
    );

    expect(() => claimed.redeemSecrets(HOST, TOKEN, later(15_000))).toThrow(
      CallSecretsExpiredError,
    );
    expect(() =>
      claimed.cancel(later(1_000)).redeemSecrets(HOST, TOKEN, later(2_000)),
    ).toThrow(CallSecretsExpiredError);
    expect(() =>
      claimed
        .recordResponse(HOST, OK, later(1_000))
        .redeemSecrets(HOST, TOKEN, later(2_000)),
    ).toThrow(InvalidNetworkCallTransitionError);
  });

  it('will not be read back with a token that no host claimed', () => {
    expect(() =>
      NetworkCall.rehydrate({
        id: NetworkCallId.of('call_1'),
        workspaceId: WorkspaceId.of('ws_1'),
        request: REQUEST,
        secrets: [SecretName.of('SLACK_BOT_TOKEN')],
        placement: RunnerPlacement.anywhere(),
        secretsClaim: CallSecretsClaim.issued(TOKEN),
        queuedAt: NOW,
        expiresAt: later(15_000),
        progress: { kind: 'waiting' },
        version: 0,
      }),
    ).toThrow(InconsistentStateError);
  });
});

describe('NetworkAnswer', () => {
  it('keeps at most 256 KiB of what came back', () => {
    const response = NetworkResponse.of({
      status: 200,
      body: new Uint8Array(300_000),
      ms: 5,
    });

    expect(response.body.byteLength).toBe(256 * 1024);
  });

  it('may be cut where it is as long as a host sends at most', () => {
    const cutAt = (bytes: number): boolean =>
      NetworkResponse.of({ status: 200, body: new Uint8Array(bytes), ms: 5 })
        .mayBeCut;

    expect(cutAt(256 * 1024 - 1)).toBe(false);
    expect(cutAt(256 * 1024)).toBe(true);
    expect(cutAt(300_000)).toBe(true);
  });

  it('leaves out what the request was signed with', () => {
    const response = NetworkResponse.of({
      status: 200,
      headers: { 'x-echo': 'token_1234' },
      body: Uint8Array.of(0xff, ...Buffer.from('<token_1234>')),
      ms: 5,
      error: 'no token_1234',
    }).without(['token_1234']);

    expect(response.headers).toEqual({ 'x-echo': '[secret]' });
    expect(response.body).toEqual(
      Uint8Array.of(0xff, ...Buffer.from('<[secret]>')),
    );
    expect(response.error).toBe('no [secret]');
  });

  it('ends in no part of a secret where it was cut', () => {
    const response = NetworkResponse.of({
      status: 200,
      body: Buffer.from(`${'x'.repeat(256 * 1024 - 6)}token_1234`),
      ms: 5,
      error: `${'x'.repeat(994)}token_1234`,
    }).without(['token_1234']);

    expect(Buffer.from(response.body).toString().trimEnd()).toBe(
      'x'.repeat(256 * 1024 - 6),
    );
    expect(response.mayBeCut).toBe(true);
    expect(response.error).toBe('x'.repeat(994));
  });

  it('ends an error in no part of a secret, also where a letter does not fit', () => {
    const { error } = NetworkResponse.of({
      status: 0,
      ms: 5,
      error: `${'x'.repeat(989)}token_1234👩‍👩‍👧‍👦`,
    }).without(['token_1234👩‍👩‍👧‍👦']);

    expect(error).toBe('x'.repeat(989));
  });

  it('may still be cut once less is left of it', () => {
    const response = NetworkResponse.of({
      status: 200,
      body: Buffer.from(`token_1234${'x'.repeat(300_000)}`),
      ms: 5,
    }).without(['token_1234']);

    expect(response.mayBeCut).toBe(true);
    expect(response.body.byteLength).toBe(256 * 1024);
  });

  it('says why nothing answered', () => {
    expect(() => NetworkResponse.of({ status: 0, ms: 5 })).toThrow(
      InvalidNetworkCallError,
    );
    expect(
      NetworkResponse.of({ status: 0, ms: 5, error: 'connection refused' })
        .error,
    ).toBe('connection refused');
  });

  it('is answered with an HTTP status in whole milliseconds', () => {
    expect(() => NetworkResponse.of({ status: 700, ms: 5 })).toThrow(
      InvalidNetworkCallError,
    );
    expect(() => NetworkResponse.of({ status: 200, ms: -1 })).toThrow(
      InvalidNetworkCallError,
    );
  });
});
