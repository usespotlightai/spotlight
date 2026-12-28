import { isUtf8 } from 'node:buffer';
import {
  createHash,
  createHmac,
  createPublicKey,
  timingSafeEqual,
  verify as verifySignature,
} from 'node:crypto';

import type { WorkspaceOutboundScopePort } from '@identity/application/ports/workspace-outbound-scope.port';
import { DeliveryTokenOutOfTimeError } from '@integrations/application/errors/delivery-token-out-of-time.error';
import { DeliveryTooLargeError } from '@integrations/application/errors/delivery-too-large.error';
import { DeliveryUnreadableError } from '@integrations/application/errors/delivery-unreadable.error';
import { OutboundLimitReachedError } from '@integrations/application/errors/outbound-limit-reached.error';
import { TeamConnectionMissingError } from '@integrations/application/errors/team-connection-missing.error';
import type {
  ActiveConnection,
  Credentials,
  SigningSecrets,
} from '@integrations/application/ports/integration-runtime.port';
import type { LookupCalling } from '@integrations/application/ports/lookup-calls.port';
import type { OutboundLimitsPort } from '@integrations/application/ports/outbound-limits.port';
import type {
  Delivered,
  HappeningDeclaration,
  UnverifiedDelivery,
  WebhookHeaders,
  WebhookProviderPort,
  WebhookReading,
} from '@integrations/application/ports/webhook-provider.port';
import type { ConnectionToken } from '@integrations/domain/value-objects/connection-token.vo';
import type { DeclaredHappening } from '@integrations/domain/value-objects/declared-happening.vo';
import {
  calledFor,
  requestedFor,
  type Enriched,
  readEvents,
} from '@integrations/infrastructure/integrations/happenings';
import type {
  AuthIR,
  EventIR,
  ReadableIntegration,
  RequestIR,
} from '@integrations/infrastructure/integrations/integration.compile';
import type { JwksResolver } from '@integrations/infrastructure/integrations/jwks';
import { textOf } from '@integrations/infrastructure/integrations/templating';
import type { HttpOutbound } from '@integrations/infrastructure/outbound/http-outbound';
import {
  type CelVariables,
  MOST_VALUES,
  sanitizedForCel,
  tooManyValues,
} from '@platform/expressions/cel-variables';
import { EvaluationBudget } from '@platform/expressions/evaluation-budget';
import type { Expression } from '@platform/expressions/expression-engine.port';
import { TooLargeToReadError } from '@platform/expressions/expression.errors';
import {
  evaluateText,
  isTrue,
  textUnlessStopped,
} from '@platform/expressions/readings';
import { fieldOf } from '@platform/json/field-of';
import { CLOCK_TOLERANCE_S } from '@platform/time/clock-tolerance';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { SecretName } from '@shared-kernel/domain/value-objects/secret-name.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const ED25519_SPKI = Buffer.from('302a300506032b6570032100', 'hex');

const headed = (headers: WebhookHeaders, name: string): string | undefined => {
  const value = headers[name.toLowerCase()];

  return Array.isArray(value) ? value[0] : value;
};

const receivedIn = (
  delivered: UnverifiedDelivery,
  header: string | null,
): string | undefined =>
  !nonEmpty(header) ? undefined : headed(delivered.headers, header);

const rawOf = (delivered: UnverifiedDelivery): Buffer => {
  if (delivered.raw === null) {
    throw new InconsistentStateError(
      'webhook delivery',
      'came without the bytes it was signed over',
    );
  }

  return Buffer.from(delivered.raw);
};

// Without an answer nothing was signed: a signature of an empty text says nothing about what came.
const signedOver = (
  signed: Expression | null,
  delivered: UnverifiedDelivery,
  against: () => CelVariables,
): Buffer | null => {
  if (!signed) {
    return rawOf(delivered);
  }

  // An expression reads the body as text. Other bytes would read as the same text.
  if (/\braw\b/.test(signed.source) && !isUtf8(rawOf(delivered))) {
    return null;
  }

  const text = evaluateText(signed, against());

  return text === null ? null : Buffer.from(text);
};

// A body that cannot be read has no fields. Its sender is told so, once the signature of the bytes is right.
const bodyOf = (delivery: UnverifiedDelivery): unknown => {
  try {
    return delivery.read();
  } catch (error) {
    if (error instanceof DeliveryUnreadableError) {
      return {};
    }

    throw error;
  }
};

// For a signature that an expression in the body says something about. No expression reads more values than that, so a
// body that has more is refused before it is read.
const readToVerify = (delivery: UnverifiedDelivery): Delivered => {
  if (delivery.hasMoreValuesThan(MOST_VALUES)) {
    throw tooManyValues('body');
  }

  return {
    headers: delivery.headers,
    raw: delivery.raw,
    body: bodyOf(delivery),
  };
};

const DIGEST = { sha256: 'sha256', sha1: 'sha1', sha512: 'sha512' } as const;

const UNAUTHORIZED = 401;

// Anyone can send what is read before the signature is checked.
const BEFORE_SIGNATURE_MS = 50;

// Longer than any service keeps a key, so an end beyond it is none. Milliseconds taken for seconds are far beyond it.
const LONGEST_TOKEN_S = 10 * 366 * 24 * 60 * 60;

const outOfTimeAs = (
  claims: unknown,
  now: Date,
): DeliveryTokenOutOfTimeError['reason'] | null => {
  const at = now.getTime() / 1000;
  const from = fieldOf(claims, 'nbf');
  const until = fieldOf(claims, 'exp');

  if (
    from !== undefined &&
    (typeof from !== 'number' || at < from - CLOCK_TOLERANCE_S)
  ) {
    return 'token-not-begun';
  }

  if (typeof until !== 'number' || until > at + LONGEST_TOKEN_S) {
    return 'token-without-end';
  }

  return at < until + CLOCK_TOLERANCE_S ? null : 'token-over';
};

export class WebhookRuntime implements WebhookProviderPort {
  #connection: Promise<ActiveConnection | null> | null = null;

  #refreshed: ConnectionToken | null = null;

  // A runtime is made for each delivery.
  readonly #budget = new EvaluationBudget();

  constructor(
    private readonly readable: ReadableIntegration,
    private readonly workspaceId: WorkspaceId,
    private readonly signing: SigningSecrets,
    private readonly clock: ClockPort,
    private readonly jwks: JwksResolver,
    private readonly outbound: HttpOutbound,
    private readonly credentials: Credentials,
    private readonly limits: OutboundLimitsPort,
    private readonly scope: WorkspaceOutboundScopePort,
    private readonly connectionOf: () => Promise<ActiveConnection | null>,
    private readonly lookupCalling: () => LookupCalling,
  ) {}

  get key(): string {
    return this.readable.integration.key.value;
  }

  get happenings(): readonly HappeningDeclaration[] {
    return this.readable.integration.declares.map((each) => ({
      happening: each.happening,
      label: each.label,
      summary: each.summary,
      answers: each.answers,
    }));
  }

  async verifies(delivery: UnverifiedDelivery): Promise<boolean> {
    const webhook = this.readable.webhook;

    if (!webhook || delivery.raw === null) {
      return false;
    }

    const budget = new EvaluationBudget(BEFORE_SIGNATURE_MS);

    try {
      const verified =
        (await this.trusts(webhook.verify, delivery, budget)) &&
        this.fresh(webhook.verify, delivery, budget);

      if (!verified && budget.wasTooLarge) {
        throw new DeliveryTooLargeError(
          budget.unanswered
            .map((each) => `${each.location} ${each.reason}`)
            .join(', '),
        );
      }

      return verified;
    } catch (error) {
      throw error instanceof TooLargeToReadError
        ? new DeliveryTooLargeError(error.message)
        : error;
    }
  }

  private async trusts(
    auth: AuthIR,
    delivery: UnverifiedDelivery,
    budget: EvaluationBudget,
  ): Promise<boolean> {
    switch (auth.kind) {
      case 'hmac':
        return this.hmac(auth, delivery, budget);
      case 'token':
        return this.token(auth, delivery);
      case 'asymmetric':
        return this.asymmetric(auth, delivery, budget);
      case 'jwt':
        return this.jwt(auth, delivery);
      case 'oauth2':
      case 'secrets':
        return false;
    }
  }

  private async token(
    auth: Extract<AuthIR, { kind: 'token' }>,
    delivery: UnverifiedDelivery,
  ): Promise<boolean> {
    const received = receivedIn(delivery, auth.header);

    if (!nonEmpty(received)) {
      return false;
    }

    const secret = await this.signing.named(SecretName.of(auth.secret));

    return equal(secret.revealed(), received);
  }

  private async hmac(
    auth: Extract<AuthIR, { kind: 'hmac' }>,
    delivery: UnverifiedDelivery,
    budget: EvaluationBudget,
  ): Promise<boolean> {
    const received = receivedIn(delivery, auth.header);

    if (!nonEmpty(received)) {
      return false;
    }

    const secret = (
      await this.signing.named(SecretName.of(auth.secret))
    ).revealed();

    const material = signedOver(auth.signed, delivery, () =>
      this.bindings(readToVerify(delivery), budget),
    );

    if (material === null) {
      return false;
    }

    const expected =
      auth.prefix +
      createHmac(DIGEST[auth.algorithm], secret)
        .update(material)
        .digest(auth.encoding);

    return equal(expected, received);
  }

  private asymmetric(
    auth: Extract<AuthIR, { kind: 'asymmetric' }>,
    delivery: UnverifiedDelivery,
    budget: EvaluationBudget,
  ): boolean {
    const received = receivedIn(delivery, auth.header);

    if (!nonEmpty(received)) {
      return false;
    }

    const against = this.bindings(readToVerify(delivery), budget);
    const raw = textOf(auth.key, against);
    const message = signedOver(auth.signed, delivery, () => against);

    // A part of the key that had no answer would leave another key.
    if (!nonEmpty(raw) || message === null || !budget.allAnswered) {
      return false;
    }

    const signature = Buffer.from(received, auth.encoding);

    try {
      const key =
        auth.algorithm === 'ed25519'
          ? createPublicKey({
              key: Buffer.concat([ED25519_SPKI, Buffer.from(raw, 'hex')]),
              format: 'der',
              type: 'spki',
            })
          : createPublicKey(raw);

      return verifySignature(
        auth.algorithm === 'ed25519' ? null : 'sha256',
        message,
        key,
        signature,
      );
    } catch {
      return false;
    }
  }

  private async jwt(
    auth: Extract<AuthIR, { kind: 'jwt' }>,
    delivery: UnverifiedDelivery,
  ): Promise<boolean> {
    const carried = headed(delivery.headers, auth.header ?? 'authorization');
    const token = carried?.replace(/^Bearer\s+/i, '');

    if (!nonEmpty(token)) {
      return false;
    }

    const [head, claims, signature] = token.split('.');

    if (!head || !claims || !signature) {
      return false;
    }

    let header: unknown;
    let payload: unknown;

    try {
      header = JSON.parse(Buffer.from(head, 'base64url').toString('utf8'));
      payload = JSON.parse(Buffer.from(claims, 'base64url').toString('utf8'));
    } catch {
      return false;
    }

    if (fieldOf(header, 'alg') !== 'RS256') {
      return false;
    }

    const keys = await this.scoped(() => this.jwks.keys(auth.jwks));
    const kid = fieldOf(header, 'kid');
    const key =
      typeof kid === 'string' && kid !== ''
        ? keys.get(kid)
        : firstOf([...keys.values()]);

    if (!key) {
      return false;
    }

    const signed = verifySignature(
      'RSA-SHA256',
      Buffer.from(`${head}.${claims}`),
      key,
      Buffer.from(signature, 'base64url'),
    );

    if (!signed) {
      return false;
    }

    if (
      nonEmpty(auth.audience) &&
      !within(fieldOf(payload, 'aud'), auth.audience)
    ) {
      return false;
    }

    if (nonEmpty(auth.issuer) && fieldOf(payload, 'iss') !== auth.issuer) {
      return false;
    }

    // Last, so that it says why only of a token that is good otherwise.
    const outOfTime = outOfTimeAs(payload, this.clock.now());

    if (outOfTime !== null) {
      throw new DeliveryTokenOutOfTimeError(outOfTime);
    }

    return true;
  }

  private fresh(
    auth: AuthIR,
    delivery: UnverifiedDelivery,
    budget: EvaluationBudget,
  ): boolean {
    const freshness =
      auth.kind === 'hmac' || auth.kind === 'asymmetric'
        ? auth.freshness
        : null;

    if (!freshness) {
      return true;
    }

    const at = Number.parseInt(
      evaluateText(
        freshness.at,
        this.bindings(readToVerify(delivery), budget),
      ) ?? '',
      10,
    );

    if (Number.isNaN(at)) {
      return false;
    }

    return Math.abs(this.clock.now().getTime() / 1000 - at) <= freshness.within;
  }

  answer(delivered: Delivered): string | null {
    const respond = this.readable.webhook?.respond;

    if (!respond) {
      return null;
    }

    const against = this.bindings(delivered);

    return isTrue(respond.when, against)
      ? evaluateText(respond.body, against)
      : null;
  }

  delivery(delivered: Delivered): string {
    // With another id, the same delivery would be read twice.
    const named =
      this.readable.webhook?.delivery &&
      textUnlessStopped(
        this.readable.webhook.delivery,
        this.bindings(delivered),
      );

    return (
      named ??
      createHash('sha256')
        .update(delivered.raw ?? Buffer.from(''))
        .digest('hex')
    );
  }

  async routes(): Promise<WorkspaceId | null> {
    return this.workspaceId;
  }

  async read(delivered: Delivered): Promise<WebhookReading> {
    const ignoreWhen = this.readable.webhook?.ignoreWhen;
    const calling = this.lookupCalling();
    const { happenings, unread } = await readEvents(
      this.readable.webhook?.events ?? [],
      (happening) => this.declaring(happening),
      this.bindings(delivered),
      (against) => (ignoreWhen ? isTrue(ignoreWhen, against) : false),
      (event, against) => this.enriched(event, against, calling),
      (request, against) =>
        this.onBehalfOf(async () => {
          const fetched = await this.connected(
            request,
            (token) =>
              this.outbound
                .bytes(request, against, this.credentials, token)
                .then(
                  (bytes) => ({ bytes }),
                  (error: unknown) => {
                    if (
                      error instanceof UpstreamError &&
                      error.status === UNAUTHORIZED
                    ) {
                      return { refused: error };
                    }

                    throw error;
                  },
                ),
            (sent) => 'refused' in sent,
          );

          if ('refused' in fetched) {
            throw fetched.refused;
          }

          return fetched.bytes;
        }),
    );

    return { happenings, unread, unanswered: this.#budget.unanswered };
  }

  private async enriched(
    event: EventIR,
    against: CelVariables,
    calling: LookupCalling,
  ): Promise<Enriched> {
    const lookup = event.lookup;

    if (!lookup) {
      return against;
    }

    return lookup.kind === 'call'
      ? calledFor(lookup, against, calling)
      : requestedFor(lookup, against, calling, () =>
          this.onBehalfOf(() => this.lookedUp(lookup.request, against)),
        );
  }

  private declaring(happening: string): DeclaredHappening | null {
    return (
      this.readable.integration.declares.find(
        (each) => each.happening.value === happening,
      ) ?? null
    );
  }

  private bindings(
    delivered: Delivered,
    budget = this.#budget,
  ): Record<string, unknown> {
    return {
      ...budget.asVariable,
      ...budget.during(() => ({
        body: sanitizedForCel(delivered.body ?? {}, 'body'),
        headers: sanitizedForCel(delivered.headers, 'headers'),
        raw: delivered.raw ? Buffer.from(delivered.raw).toString('utf8') : '',
      })),
    };
  }

  private lookedUp(request: RequestIR, against: CelVariables) {
    return this.connected(
      request,
      (token) => this.outbound.run(request, against, this.credentials, token),
      (sent) => sent.status === UNAUTHORIZED,
    );
  }

  private async connected<T>(
    request: RequestIR,
    send: (token: ConnectionToken | null) => Promise<T>,
    unauthorized: (sent: T) => boolean,
  ): Promise<T> {
    const connection = await this.connectionFor(request);
    const token = connection ? (this.#refreshed ?? connection.token) : null;
    const first = await send(token);

    if (!connection || !token || !unauthorized(first)) {
      return first;
    }

    const refreshed = await connection.unauthorized(token);

    if (!refreshed) {
      return first;
    }

    this.#refreshed = refreshed;

    return send(refreshed);
  }

  private async connectionFor(
    request: RequestIR,
  ): Promise<ActiveConnection | null> {
    if (request.auth?.kind !== 'oauth2') {
      return null;
    }

    this.#connection ??= this.connectionOf();

    const connection = await this.#connection;

    if (!connection) {
      throw new TeamConnectionMissingError(this.readable.integration.name);
    }

    return connection;
  }

  private async onBehalfOf<T>(work: () => Promise<T>): Promise<T> {
    if (!(await this.limits.take(this.workspaceId.value))) {
      throw new OutboundLimitReachedError(this.limits.perSecond);
    }

    return this.scoped(work);
  }

  private async scoped<T>(work: () => Promise<T>): Promise<T> {
    return this.scope.within(this.workspaceId, work);
  }
}

const equal = (a: string, b: string): boolean => {
  const one = Buffer.from(a);
  const two = Buffer.from(b);

  return one.length === two.length && timingSafeEqual(one, two);
};

const within = (aud: unknown, wanted: string): boolean =>
  Array.isArray(aud) ? aud.includes(wanted) : aud === wanted;
