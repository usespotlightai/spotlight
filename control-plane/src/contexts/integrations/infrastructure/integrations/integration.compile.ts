import { createHash } from 'node:crypto';

import type { ExpressionErrorDto } from '@integrations/application/dto/expression-check.dto';
import type {
  IntegrationCompilerPort,
  ParsedIntegration,
  SpecOperations,
} from '@integrations/application/ports/integration-compiler.port';
import {
  INTEGRATIONS,
  integrationAt,
} from '@integrations/application/rendering/integration-problems';
import { InvalidIntegrationPartError } from '@integrations/domain/exceptions/invalid-integration-part.error';
import { InvalidIntegrationError } from '@integrations/domain/exceptions/invalid-integration.error';
import {
  type ApprovalOverride,
  generatedTools,
} from '@integrations/domain/services/generated-tools';
import {
  personlessCallDenial,
  unofferedTool,
} from '@integrations/domain/services/personless-calls';
import { readsASecret } from '@integrations/domain/services/secret-reads';
import {
  ACTION_CALLERS,
  type ActionCaller,
} from '@integrations/domain/value-objects/action-caller.vo';
import {
  Action,
  type ActionFields,
} from '@integrations/domain/value-objects/action.vo';
import { ActsAs } from '@integrations/domain/value-objects/acts-as.vo';
import { ApiSpec } from '@integrations/domain/value-objects/api-spec.vo';
import { ApprovalNeeded } from '@integrations/domain/value-objects/approval-needed.vo';
import {
  type BindableEvents,
  Binding,
} from '@integrations/domain/value-objects/binding.vo';
import { CronExpression } from '@integrations/domain/value-objects/cron-expression.vo';
import { DeclaredHappening } from '@integrations/domain/value-objects/declared-happening.vo';
import { DefinedActions } from '@integrations/domain/value-objects/defined-actions.vo';
import { DefinitionDocument } from '@integrations/domain/value-objects/definition-document.vo';
import { HappeningName } from '@integrations/domain/value-objects/happening-name.vo';
import { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';
import { IntegrationLogo } from '@integrations/domain/value-objects/integration-logo.vo';
import { Integration } from '@integrations/domain/value-objects/integration.vo';
import { MarkKind } from '@integrations/domain/value-objects/mark-kind.vo';
import { OfferedTools } from '@integrations/domain/value-objects/offered-tools.vo';
import { Opening } from '@integrations/domain/value-objects/opening.vo';
import { OperationFilter } from '@integrations/domain/value-objects/operation-filter.vo';
import { Poll } from '@integrations/domain/value-objects/poll.vo';
import { ProvidedTool } from '@integrations/domain/value-objects/provided-tool.vo';
import { Schedule } from '@integrations/domain/value-objects/schedule.vo';
import { TokenDestinations } from '@integrations/domain/value-objects/token-destinations.vo';
import { ToolBacking } from '@integrations/domain/value-objects/tool-backing.vo';
import { ToolName } from '@integrations/domain/value-objects/tool-name.vo';
import { Webhook } from '@integrations/domain/value-objects/webhook.vo';
import { cronCalendar } from '@integrations/infrastructure/integrations/cron-calendar';
import type { Additions } from '@integrations/infrastructure/integrations/expression-position';
import {
  hintProblems,
  orderedTypes,
  type Shape,
} from '@integrations/infrastructure/integrations/hints';
import {
  type ActionFile,
  type AuthFile,
  apiSpecsOf,
  type EventFile,
  type GraphQlFile,
  type IntegrationFile,
  integrationSchema,
  isExpression,
  type LookupFile,
  type McpFile,
  type OpenApiFile,
  type RaiseFile,
  type RequestFile,
  secretOf,
  type ToolInputFile,
  type UploadsFile,
  type UsageFile,
  written,
} from '@integrations/infrastructure/integrations/integration.schema';
import { Place } from '@integrations/infrastructure/integrations/place';
import { seenAs } from '@integrations/infrastructure/integrations/scopes';
import {
  piecesIn,
  type Structured,
  type Templated,
} from '@integrations/infrastructure/integrations/templating';
import { verificationGaps } from '@integrations/infrastructure/integrations/verification-gaps';
import type {
  Expression,
  ExpressionEnginePort,
} from '@platform/expressions/expression-engine.port';
import { ExpressionError } from '@platform/expressions/expression.errors';
import type { NamedType, SchemaFields } from '@platform/expressions/scope';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { InvalidIdentifierError } from '@shared-kernel/domain/exceptions/invalid-identifier.error';
import { InvalidInputSchemaError } from '@shared-kernel/domain/exceptions/invalid-input-schema.error';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { ConfigurationProblem } from '@shared-kernel/domain/value-objects/configuration-problem.vo';
import { FieldPath } from '@shared-kernel/domain/value-objects/field-path.vo';
import { InputSchema } from '@shared-kernel/domain/value-objects/input-schema.vo';
import { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import { SecretName } from '@shared-kernel/domain/value-objects/secret-name.vo';
import { BINDABLE_CHAT_EVENTS } from '@work/application/contracts/bindable-chat-events.contract';
import { BINDABLE_INBOX_REQUEST_EVENTS } from '@work/application/contracts/bindable-inbox-request-events.contract';
import { BINDABLE_NOTICE_EVENTS } from '@work/application/contracts/bindable-notice-events.contract';
import { BINDABLE_TASK_EVENTS } from '@work/application/contracts/bindable-task-events.contract';

interface Freshness {
  readonly at: Expression;
  readonly within: number;
}

export type AuthIR =
  | {
      readonly kind: 'hmac';
      readonly algorithm: 'sha256' | 'sha1' | 'sha512';
      readonly secret: string;
      readonly signed: Expression | null;
      readonly encoding: 'hex' | 'base64';
      readonly prefix: string;
      readonly header: string | null;
      readonly freshness: Freshness | null;
    }
  | {
      readonly kind: 'token';
      readonly secret: string;
      readonly header: string | null;
    }
  | { readonly kind: 'secrets'; readonly secrets: readonly SecretName[] }
  | { readonly kind: 'oauth2' }
  | {
      readonly kind: 'asymmetric';
      readonly algorithm: 'ed25519' | 'rsa-sha256';
      readonly key: Templated;
      readonly signed: Expression | null;
      readonly encoding: 'hex' | 'base64';
      readonly header: string | null;
      readonly freshness: Freshness | null;
    }
  | {
      readonly kind: 'jwt';
      readonly jwks: string;
      readonly header: string | null;
      readonly audience: string | null;
      readonly issuer: string | null;
    };

export interface RequestIR {
  readonly method: string;
  readonly url: Templated;
  readonly query: readonly { name: string; value: Templated }[];
  readonly headers: readonly { name: string; value: Templated }[];
  readonly body: Structured | null;
  readonly auth: AuthIR | null;
  readonly expect: {
    readonly success: Expression | null;
    readonly status: readonly number[] | null;
  } | null;
  readonly capture: readonly { name: string; value: Expression }[];
  readonly fromNetwork: {
    readonly timeoutMs: number;
    readonly placement: RunnerPlacement;
  } | null;
  // The server that gets the token of the connection, where the definition writes it out.
  readonly tokenGoesTo: string | null;
}

export interface UploadsIR {
  readonly each: Expression;
  readonly prepare: RequestIR;
  readonly send: RequestIR;
  readonly complete: RequestIR | null;
  readonly ready: ReadyIR | null;
}

export interface ReadyIR extends RequestIR {
  readonly attempts: number;
}

export interface UsageIR {
  readonly inputTokens: Expression | null;
  readonly outputTokens: Expression | null;
  readonly cost: Expression | null;
  readonly currency: Templated | null;
  readonly model: Templated | null;
}

interface ActionIR extends RequestIR {
  readonly uploads: UploadsIR | null;
  readonly usage: UsageIR | null;
}

export interface RaiseIR {
  readonly happening: string;
  readonly answers: boolean;
  readonly continuesChat: Expression | null;
  readonly message: Expression | null;
  readonly author: { readonly email: Expression } | null;
  readonly opens: {
    readonly lineRole: string;
    readonly station: string | null;
    readonly title: Expression;
    readonly description: Expression | null;
    readonly assignBy: { readonly email: Expression } | null;
  } | null;
  readonly chat: {
    readonly by: { readonly email: Expression };
    readonly harness: string | null;
    // What is written where somebody said it.
    readonly surroundings: Expression | null;
  } | null;
  readonly branch: Expression | null;
  readonly marks: readonly {
    kind: MarkKind;
    value: Expression;
    finds: boolean;
  }[];
  readonly attachments: AttachmentsIR | null;
}

export interface AttachmentsIR {
  readonly each: Expression;
  readonly name: Expression;
  readonly type: Expression | null;
  readonly size: Expression | null;
  readonly fetch: RequestIR;
}

export interface RequestLookupIR {
  readonly kind: 'request';
  readonly request: RequestIR;
  readonly capture: readonly { name: string; value: Expression }[];
}

export interface CallLookupIR {
  readonly kind: 'call';
  readonly tool: ToolName;
  readonly with: Structured;
}

type LookupIR = RequestLookupIR | CallLookupIR;

export interface EventIR {
  readonly forEach: Expression | null;
  readonly when: Expression;
  readonly whenReadsLookup: boolean;
  readonly lookup: LookupIR | null;
  readonly raise: RaiseIR;
}

interface WebhookIR {
  readonly verify: AuthIR;
  readonly respond: {
    readonly when: Expression;
    readonly body: Expression;
  } | null;
  readonly ignoreWhen: Expression | null;
  readonly route: Expression | null;
  readonly parse: 'json' | 'form';
  readonly delivery: Expression | null;
  readonly events: readonly EventIR[];
}

interface PollIR {
  readonly request: RequestIR;
  readonly cursor: Expression | null;
  readonly events: readonly EventIR[];
}

interface OAuth2ClientIR {
  readonly id: string;
  readonly secret: string | null;
}

export interface OAuth2Endpoints {
  readonly issuer: string | null;
  readonly authorize: string;
  readonly token: string;
  readonly scopes: readonly string[];
  readonly identity: Expression | null;
  readonly registration: string | null;
  readonly resource: string | null;
  readonly client: OAuth2ClientIR | null;
  readonly scopeSeparator: ' ' | ',';
  readonly pkce: boolean;
}

export type OAuth2IR =
  | ({ readonly discoverAt: null } & Omit<OAuth2Endpoints, 'issuer'>)
  | {
      readonly discoverAt: string;
      readonly scopes: readonly string[];
      readonly identity: Expression | null;
      readonly resource: string | null;
    };

interface ConnectionIR {
  readonly actsAs: ActsAs;
  readonly oauth2: OAuth2IR | null;
  readonly manual: { readonly secrets: readonly string[] } | null;
}

export interface OnBindingIR {
  readonly event: string;
  readonly action: string;
  readonly to: readonly { name: string; value: Expression }[];
  readonly routes: ReadonlyMap<string, string>;
  readonly mark: readonly { kind: MarkKind; value: Expression }[];
}

interface ToolInputIR {
  readonly name: string;
  readonly schema: InputSchema;
  readonly description: string | null;
  readonly required: boolean;
  readonly default: Templated | null;
  readonly stdin: boolean;
}

interface ToolIR {
  readonly name: string;
  readonly inputs: readonly ToolInputIR[];
  readonly output: Expression | null;
  readonly idempotency: Expression | null;
}

interface ApiSpecIR {
  readonly spec: ApiSpec;
  readonly auth: AuthIR | null;
  readonly filter: OperationFilter;
  readonly approvals: ReadonlyMap<string, ApprovalOverride>;
}

export interface ReadableIntegration {
  readonly path: string;
  readonly integration: Integration;
  readonly apiSpec: ApiSpecIR | null;
  readonly webhook: WebhookIR | null;
  readonly poll: PollIR | null;
  readonly connection: ConnectionIR | null;
  readonly actions: ReadonlyMap<string, ActionIR>;
  readonly on: readonly OnBindingIR[];
  readonly tools: ReadonlyMap<string, ToolIR>;
}

export type Compiled =
  | {
      readonly ok: true;
      readonly readable: ReadableIntegration;
      readonly definition: IntegrationFile;
      readonly offered: OfferedTools;
      readonly generated: readonly ProvidedTool[];
      readonly skipped: readonly string[];
      readonly warnings: readonly ConfigurationProblem[];
      readonly refusedOnSaving: readonly ConfigurationProblem[];
      readonly places: ReadonlyMap<string, Place>;
      readonly secretReferences: readonly SecretReferenceAt[];
    }
  | {
      readonly ok: false;
      readonly problems: readonly ConfigurationProblem[];
      readonly secretReferences: readonly SecretReferenceAt[];
    };

const reasoned = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const becauseOf = (error: unknown): string =>
  error instanceof InvalidIntegrationError ||
  error instanceof InvalidIntegrationPartError ||
  error instanceof InvalidIdentifierError ||
  error instanceof InvalidInputSchemaError
    ? error.because
    : reasoned(error);

const NETWORK_TIMEOUT_SECONDS = 30;

const actionFieldsOf = (name: string, action: ActionFile): ActionFields => ({
  name,
  fromNetwork: action.from === 'network',
  placement: RunnerPlacement.of(action.runners ?? []),
  waitsSeconds: action.timeoutSeconds ?? null,
  uploads: action.uploads
    ? { sendsBody: action.uploads.send.body !== undefined }
    : null,
  auth: {
    oauth2: Boolean(action.request.auth?.oauth2),
    secrets: Boolean(action.request.auth?.secrets),
  },
  headers: Object.keys(action.request.headers),
  url: action.request.url,
});

const BINDABLE: BindableEvents = {
  task: BINDABLE_TASK_EVENTS,
  chat: BINDABLE_CHAT_EVENTS,
  'inbox-request': BINDABLE_INBOX_REQUEST_EVENTS,
  notice: BINDABLE_NOTICE_EVENTS,
};

const uncompiled = (source: string, place: Place): Expression => ({
  source,
  location: place.field.rendered,
  evaluate: () => {
    throw new InconsistentStateError(
      'expression',
      `${place.field.rendered} did not compile`,
    );
  },
});

const doubted = (error: ExpressionErrorDto): string =>
  nonEmpty(error.suggestion)
    ? `does not check: ${error.message}. Did you mean ${error.suggestion}?`
    : `does not check: ${error.message}`;

export interface SecretReferenceAt {
  readonly path: FieldPath;
  readonly name: string;
}

class Compiler {
  readonly problems: ConfigurationProblem[] = [];
  readonly warnings: ConfigurationProblem[] = [];
  readonly secretReferences: SecretReferenceAt[] = [];
  readonly places = new Map<string, Place>();
  readonly tokenOrigins: string[] = [];
  private readonly warned = new Set<string>();

  constructor(
    private readonly expressions: ExpressionEnginePort,
    private readonly path: string,
    private readonly hinting: boolean,
  ) {}

  get secrets(): readonly string[] {
    return [...new Set(this.secretReferences.map((each) => each.name))];
  }

  referenced(reference: string, path: FieldPath): string {
    const name = secretOf(reference);
    this.secretReferences.push({ path, name });

    return name;
  }

  sendsTokenTo(url: string | null | undefined): void {
    const origin = nonEmpty(url) ? writtenOriginOf(url) : null;

    if (nonEmpty(origin)) {
      this.tokenOrigins.push(origin);
    }
  }

  part<T>(at: FieldPath, build: () => T): T | null {
    try {
      return build();
    } catch (error) {
      this.problems.push(
        ConfigurationProblem.of({
          path: this.path,
          at,
          reason: becauseOf(error),
        }),
      );

      return null;
    }
  }

  declared(
    event: EventFile,
    where: FieldPath,
    integration: IntegrationKey,
  ): DeclaredHappening | null {
    const happening = this.part(where.to('raise', 'happening'), () =>
      integration.claim(HappeningName.of(event.raise.happening)),
    );
    const opens = linesOpened(event.raise);
    const opening = opens
      ? this.part(where.to('raise', 'opens'), () =>
          Opening.of({
            lineRole: opens.lineRole,
            station: opens.station ?? null,
          }),
        )
      : null;

    if (!happening || (opens && !opening)) {
      return null;
    }

    return this.part(where.to('raise'), () =>
      DeclaredHappening.of({
        happening,
        label: event.raise.label ?? event.raise.happening,
        summary: event.raise.summary ?? event.raise.happening,
        answers: event.raise.answers,
        finds: event.raise.marks
          .filter((mark) => mark.find)
          .map((mark) => MarkKind.of(mark.kind)),
        findsByBranch: event.raise.branch !== undefined,
        opens: opening,
      }),
    );
  }

  required(raw: string, place: Place): Expression {
    return this.expression(raw, place) ?? uncompiled(raw, place);
  }

  expression(raw: string, place: Place): Expression | null {
    if (readsASecret(raw)) {
      this.problems.push(
        ConfigurationProblem.of({
          path: this.path,
          at: place.field,
          reason:
            'reads a secret’s value. No expression may read a secret. Name the secret in auth.secrets, and Spotlight injects it for the hosts it is bound to',
        }),
      );

      return null;
    }

    const source = written(raw);

    try {
      const compiled = this.expressions.compile(source, {
        location: place.field.rendered,
      });
      const result = place.checked(this.expressions, source);

      this.places.set(place.field.rendered, place);

      for (const error of result.errors) {
        this.warn(place.field, doubted(error));
      }

      for (const warning of result.warnings) {
        this.warn(warning.field, warning.message);
      }

      return compiled;
    } catch (error) {
      this.problems.push(
        ConfigurationProblem.of({
          path: this.path,
          at: place.field,
          reason:
            error instanceof ExpressionError ? error.message : reasoned(error),
        }),
      );

      return null;
    }
  }

  warn(at: FieldPath, reason: string): void {
    const key = `${at.rendered} ${reason}`;

    if (!this.warned.has(key)) {
      this.warned.add(key);
      this.warnings.push(
        ConfigurationProblem.of({
          path: this.path,
          at,
          reason,
          severity: 'warning',
        }),
      );
    }
  }

  templated(raw: string, place: Place): Templated {
    if (isExpression(raw)) {
      const whole = this.expression(raw, place);

      return { parts: whole ? [whole] : [] };
    }

    const parts: (string | Expression)[] = [];
    let from = 0;

    for (const found of piecesIn(raw)) {
      const start = found.at;

      if (start > from) {
        parts.push(raw.slice(from, start));
      }

      const piece = this.expression(found.written, place);
      if (piece) {
        parts.push(piece);
      }

      from = start + found.written.length;
    }

    if (from < raw.length || parts.length === 0) {
      parts.push(raw.slice(from));
    }

    return { parts };
  }

  structured(raw: unknown, place: Place): Structured {
    if (typeof raw === 'string') {
      return { kind: 'templated', templated: this.templated(raw, place) };
    }

    if (Array.isArray(raw)) {
      return {
        kind: 'list',
        items: raw.map((each, index) =>
          this.structured(each, place.inside(index)),
        ),
      };
    }

    if (raw !== null && typeof raw === 'object') {
      return {
        kind: 'map',
        entries: Object.entries(raw).map(([key, each]) => ({
          key,
          value: this.structured(each, place.inside(key)),
        })),
      };
    }

    return {
      kind: 'value',
      value: typeof raw === 'number' || typeof raw === 'boolean' ? raw : null,
    };
  }

  freshness(
    freshness: { at: string; within: string } | undefined,
    place: Place,
  ): Freshness | null {
    if (!freshness) {
      return null;
    }

    return {
      at: this.required(freshness.at, place.to('at')),
      within: Number.parseInt(freshness.within, 10),
    };
  }

  auth(auth: AuthFile, place: Place): AuthIR {
    if (auth.hmac) {
      const secret = this.referenced(
        auth.hmac.secret,
        place.field.to('hmac', 'secret'),
      );

      return {
        kind: 'hmac',
        algorithm: auth.hmac.algorithm,
        secret,
        signed: nonEmpty(auth.hmac.signed)
          ? this.expression(auth.hmac.signed, place.to('hmac.signed'))
          : null,
        encoding: auth.hmac.encoding,
        prefix: auth.hmac.prefix,
        header: auth.hmac.header ?? null,
        freshness: this.freshness(
          auth.hmac.freshness,
          place.to('hmac.freshness'),
        ),
      };
    }

    if (auth.token) {
      const secret = this.referenced(
        auth.token.secret,
        place.field.to('token', 'secret'),
      );

      return {
        kind: 'token',
        secret,
        header: auth.token.header ?? null,
      };
    }

    if (auth.secrets) {
      const secrets = [
        ...new Set(
          auth.secrets.map((each, at) =>
            this.referenced(each, place.field.to('secrets', at)),
          ),
        ),
      ];

      return { kind: 'secrets', secrets: secrets.map(SecretName.of) };
    }

    if (auth.asymmetric) {
      return {
        kind: 'asymmetric',
        algorithm: auth.asymmetric.algorithm,
        key: this.templated(auth.asymmetric.key, place.to('asymmetric.key')),
        signed: nonEmpty(auth.asymmetric.signed)
          ? this.expression(
              auth.asymmetric.signed,
              place.to('asymmetric.signed'),
            )
          : null,
        encoding: auth.asymmetric.encoding,
        header: auth.asymmetric.header ?? null,
        freshness: this.freshness(
          auth.asymmetric.freshness,
          place.to('asymmetric.freshness'),
        ),
      };
    }

    if (auth.jwt) {
      return {
        kind: 'jwt',
        jwks: auth.jwt.jwks,
        header: auth.jwt.header ?? null,
        audience: auth.jwt.audience ?? null,
        issuer: auth.jwt.issuer ?? null,
      };
    }

    return { kind: 'oauth2' };
  }

  request(request: RequestFile, at: Place): RequestIR {
    const carriesToken =
      request.auth?.oauth2 !== undefined || namesToken(request);

    if (carriesToken) {
      this.sendsTokenTo(request.url);
    }

    const place = at.adding(
      this.hinting && request.response ? { response: request.response } : {},
    );

    return {
      method: request.method,
      url: this.templated(request.url, place.to('url')),
      query: Object.entries(request.query).map(([name, value]) => ({
        name,
        value: this.templated(value, place.to('query').each(name)),
      })),
      headers: Object.entries(request.headers).map(([name, value]) => ({
        name,
        value: this.templated(value, place.to('headers').each(name)),
      })),
      body:
        request.body !== undefined
          ? this.structured(request.body, place.to('body'))
          : null,
      auth: request.auth ? this.auth(request.auth, place.to('auth')) : null,
      expect: request.expect
        ? {
            success: nonEmpty(request.expect.success)
              ? this.expression(
                  request.expect.success,
                  place.to('expect.success'),
                )
              : null,
            status: request.expect.status ?? null,
          }
        : null,
      capture: Object.entries(request.capture ?? {}).map(([name, value]) => ({
        name,
        value: this.required(value, place.to('capture').each(name)),
      })),
      fromNetwork: null,
      tokenGoesTo: carriesToken ? writtenOriginOf(request.url) : null,
    };
  }

  action(
    name: string,
    action: ActionFile,
    at: Place,
    field: FieldPath,
  ): ActionIR {
    const request = {
      ...this.request(action.request, at.to('request')),
      uploads: action.uploads
        ? this.uploads(action.uploads, at.to('uploads'))
        : null,
      usage: action.usage
        ? this.usage(
            action.usage,
            at
              .to('usage')
              .adding(
                this.hinting && action.request.response
                  ? { response: action.request.response }
                  : {},
              ),
          )
        : null,
    };

    for (const problem of Action.problemsOf(actionFieldsOf(name, action))) {
      this.refuse(field.to(...problem.at.segments), problem.because);
    }

    return action.from === 'network'
      ? {
          ...request,
          fromNetwork: {
            timeoutMs:
              (action.timeoutSeconds ?? NETWORK_TIMEOUT_SECONDS) * 1_000,
            placement: RunnerPlacement.of(action.runners ?? []),
          },
        }
      : request;
  }

  usage(usage: UsageFile, at: Place): UsageIR {
    const read = (raw: string | undefined, field: string) =>
      nonEmpty(raw) ? this.expression(raw, at.to(field)) : null;
    const text = (raw: string | undefined, field: string) =>
      nonEmpty(raw) ? this.templated(raw, at.to(field)) : null;

    return {
      inputTokens: read(usage.inputTokens, 'inputTokens'),
      outputTokens: read(usage.outputTokens, 'outputTokens'),
      cost: read(usage.cost, 'cost'),
      currency: text(usage.currency, 'currency'),
      model: text(usage.model, 'model'),
    };
  }

  uploads(uploads: UploadsFile, at: Place): UploadsIR {
    return {
      each: this.required(uploads.each, at.to('each')),
      prepare: this.request(uploads.prepare, at.to('prepare')),
      send: this.request(uploads.send, at.to('send')),
      complete: uploads.complete
        ? this.request(uploads.complete, at.to('complete'))
        : null,
      ready: uploads.ready
        ? {
            ...this.request(uploads.ready, at.to('ready')),
            attempts: uploads.ready.attempts,
          }
        : null,
    };
  }

  refuse(at: FieldPath, reason: string): void {
    this.problems.push(
      ConfigurationProblem.of({ path: this.path, at, reason }),
    );
  }

  event(event: EventFile, place: Place): EventIR {
    const each = place.adding(
      nonEmpty(event.forEach) ? { iterates: true } : {},
    );
    const looked = each.adding(
      event.lookup?.call !== undefined ? { looksUp: true } : {},
    );
    const captured = Object.keys(event.lookup?.capture ?? {}).map((name) => ({
      name,
      field: place.field.to('lookup', 'capture', name),
    }));

    return {
      forEach: nonEmpty(event.forEach)
        ? this.expression(event.forEach, place.to('forEach'))
        : null,
      when: this.required(event.when, looked.to('when')),
      whenReadsLookup:
        event.lookup?.call !== undefined &&
        each.to('when').checked(this.expressions, written(event.when)).errors
          .length > 0,
      lookup: event.lookup
        ? this.lookup(event.lookup, each.to('lookup'))
        : null,
      raise: this.raise(event.raise, looked.to('raise').adding({ captured })),
    };
  }

  lookup(lookup: LookupFile, place: Place): LookupIR | null {
    if (lookup.call !== undefined) {
      const call = lookup.call;
      const tool = this.part(place.field.to('call'), () => ToolName.of(call));

      return tool
        ? {
            kind: 'call',
            tool,
            with: this.structured(lookup.with ?? {}, place.to('with')),
          }
        : null;
    }

    return lookup.request
      ? {
          kind: 'request',
          request: this.request(lookup.request, place.to('request')),
          capture: Object.entries(lookup.capture ?? {}).map(
            ([name, value]) => ({
              name,
              value: this.required(value, place.to('capture').each(name)),
            }),
          ),
        }
      : null;
  }

  raise(raise: RaiseFile, place: Place): RaiseIR {
    const opens = linesOpened(raise);
    const chat = chatOpened(raise);

    return {
      happening: raise.happening,
      answers: raise.answers,
      continuesChat: nonEmpty(raise.continuesChat)
        ? this.expression(raise.continuesChat, place.to('continuesChat'))
        : null,
      message: nonEmpty(raise.message)
        ? this.expression(raise.message, place.to('message'))
        : null,
      author: raise.author
        ? {
            email: this.required(raise.author.email, place.to('author.email')),
          }
        : null,
      opens: opens
        ? {
            lineRole: opens.lineRole,
            station: opens.station ?? null,
            title: this.required(opens.title, place.to('opens.title')),
            description: nonEmpty(opens.description)
              ? this.expression(
                  opens.description,
                  place.to('opens.description'),
                )
              : null,
            assignBy: opens.assignBy
              ? {
                  email: this.required(
                    opens.assignBy.email,
                    place.to('opens.assignBy.email'),
                  ),
                }
              : null,
          }
        : null,
      chat: chat
        ? {
            by: {
              email: this.required(
                chat.by.email,
                place.to('opens.chat.by.email'),
              ),
            },
            harness: chat.harness ?? null,
            surroundings: nonEmpty(chat.surroundings)
              ? this.expression(
                  chat.surroundings,
                  place.to('opens.chat.surroundings'),
                )
              : null,
          }
        : null,
      branch: nonEmpty(raise.branch)
        ? this.expression(raise.branch, place.to('branch'))
        : null,
      marks: raise.marks.map((mark, index) => ({
        kind: MarkKind.of(mark.kind),
        value: this.required(
          mark.value,
          place.to('marks').each(index).to('value'),
        ),
        finds: mark.find,
      })),
      attachments: raise.attachments
        ? {
            each: this.required(
              raise.attachments.each,
              place.to('attachments.each'),
            ),
            name: this.required(
              raise.attachments.name,
              place.to('attachments.name'),
            ),
            type: nonEmpty(raise.attachments.type)
              ? this.expression(
                  raise.attachments.type,
                  place.to('attachments.type'),
                )
              : null,
            size: nonEmpty(raise.attachments.size)
              ? this.expression(
                  raise.attachments.size,
                  place.to('attachments.size'),
                )
              : null,
            fetch: this.request(
              raise.attachments.fetch,
              place.to('attachments.fetch'),
            ),
          }
        : null,
    };
  }
}

type SpecFile =
  | { readonly kind: 'openapi'; readonly file: OpenApiFile }
  | { readonly kind: 'graphql'; readonly file: GraphQlFile }
  | { readonly kind: 'mcp'; readonly file: McpFile };

const specFileOf = (file: IntegrationFile): SpecFile | null =>
  file.openapi
    ? { kind: 'openapi', file: file.openapi }
    : file.graphql
      ? { kind: 'graphql', file: file.graphql }
      : file.mcp
        ? { kind: 'mcp', file: file.mcp }
        : null;

const documentOf = (written: SpecFile): string | null =>
  written.kind === 'mcp' || written.file.document === undefined
    ? null
    : typeof written.file.document === 'string'
      ? written.file.document
      : JSON.stringify(written.file.document);

const revisionOf = (written: SpecFile): string | null =>
  written.kind === 'mcp' ? null : (written.file.revision ?? null);

const fingerprintOf = (written: SpecFile): string =>
  createHash('sha256')
    .update(
      JSON.stringify({
        kind: written.kind,
        url: written.file.url ?? null,
        document: documentOf(written),
        baseUrl:
          written.kind === 'openapi' ? (written.file.baseUrl ?? null) : null,
        revision: revisionOf(written),
        depth: written.kind === 'graphql' ? (written.file.depth ?? null) : null,
        connected: written.file.auth?.oauth2 !== undefined,
      }),
    )
    .digest('hex');

const apiSpecOf = (written: SpecFile, auth: AuthIR | null): ApiSpec => {
  const document = documentOf(written);

  return ApiSpec.of({
    kind: written.kind,
    url: written.file.url ?? null,
    document,
    baseUrl: written.kind === 'openapi' ? (written.file.baseUrl ?? null) : null,
    depth: written.kind === 'graphql' ? (written.file.depth ?? null) : null,
    injectedSecrets: auth?.kind === 'secrets' ? auth.secrets : [],
    connected: auth?.kind === 'oauth2',
    fingerprint: fingerprintOf(written),
  });
};

const discoveredAt = (mcp: string | null): string => {
  if (mcp === null) {
    throw new InvalidIntegrationPartError(
      'connection',
      'discovers how to connect from its MCP server, but mcp.url names no MCP server',
    );
  }

  return mcp;
};

const oauth2Of = (
  written: NonNullable<NonNullable<IntegrationFile['connection']>['oauth2']>,
  mcp: string | null,
  identity: Expression | null,
  client: OAuth2ClientIR | null,
): OAuth2IR =>
  written.discover
    ? {
        discoverAt: discoveredAt(mcp),
        scopes: written.scopes,
        identity,
        resource: written.resource ?? null,
      }
    : {
        discoverAt: null,
        authorize: written.authorize,
        token: written.token,
        scopes: written.scopes,
        registration: written.registration ?? null,
        resource: written.resource ?? null,
        identity,
        client,
        scopeSeparator: written.scopeSeparator,
        pkce: written.pkce,
      };

const inputSchemaOf = (input: ToolInputFile): InputSchema =>
  input.schema
    ? InputSchema.of(
        nonEmpty(input.description) && !('description' in input.schema)
          ? { ...input.schema, description: input.description }
          : input.schema,
      )
    : InputSchema.ofType(input.type ?? 'string', input.description ?? null);

const addressOf = (raw: unknown): string => {
  const integration =
    typeof raw === 'object' && raw !== null && 'integration' in raw
      ? raw.integration
      : null;

  try {
    return typeof integration === 'string'
      ? integrationAt(IntegrationKey.of(integration).value)
      : INTEGRATIONS;
  } catch {
    return INTEGRATIONS;
  }
};

const textsIn = (written: unknown): readonly string[] => {
  if (typeof written === 'string') {
    return [written];
  }

  return typeof written === 'object' && written !== null
    ? Object.entries(written).flatMap(([name, held]) => [
        name,
        ...textsIn(held),
      ])
    : [];
};

// Whether an expression of the request names the token of the connection. It may answer yes for a text that only looks like it, which names one more host to the person who connects.
const namesToken = (request: RequestFile): boolean =>
  textsIn([request.url, request.query, request.headers, request.body])
    .flatMap((text) => [...piecesIn(text)])
    .some(({ written }) => /(?<![.\w])connection\b/.test(written));

const WRITTEN_HOST = /^(https?):\/\/([^/?#]+)(?:[/?#]|$)/i;

export const writtenOriginOf = (url: string): string | null => {
  const cut = url.indexOf('${{');
  const found = WRITTEN_HOST.exec(cut === -1 ? url : url.slice(0, cut));

  if (found === null || (cut !== -1 && found[0].endsWith(found[2]))) {
    return null;
  }

  try {
    return new URL(`${found[1]}://${found[2]}`).origin;
  } catch {
    return null;
  }
};

// Each event is read against every item of what came.
const MOST_EVENTS = 100;

const crowdedEventsOf = (
  file: IntegrationFile,
): readonly { readonly at: FieldPath; readonly events: number }[] =>
  (['webhook', 'poll'] as const).flatMap((source) => {
    const events = file[source]?.events.length ?? 0;

    return events > MOST_EVENTS
      ? [{ at: FieldPath.of([source, 'events']), events }]
      : [];
  });

export const compileIntegration = (
  raw: unknown,
  expressions: ExpressionEnginePort,
  specOperations: SpecOperations | null = null,
): Compiled => {
  const read = integrationSchema.safeParse(raw);

  if (!read.success) {
    const path = addressOf(raw);

    return {
      ok: false,
      problems: read.error.issues.map((issue) =>
        ConfigurationProblem.of({
          path,
          at: FieldPath.of(issue.path),
          reason: issue.message,
        }),
      ),
      secretReferences: [],
    };
  }

  const file = read.data;
  const path = addressOf(file);
  const hintWarnings = hintProblemsOf(path, file);
  const hinting = hintWarnings.length === 0;
  const typeOrder = orderedTypes(file.types).order;
  const compiler = new Compiler(expressions, path, hinting);
  compiler.warnings.push(...hintWarnings);
  const crowded = crowdedEventsOf(file).map(({ at, events }) => {
    compiler.warn(
      at,
      `has ${events} events. It keeps working, but it can be saved again only with ${MOST_EVENTS} events at most`,
    );

    return ConfigurationProblem.of({
      path,
      at,
      reason: `is at most ${MOST_EVENTS} events`,
    });
  });

  const unsafe = verificationGaps(file.webhook?.verify).map(
    ({ at, reason }) => {
      compiler.warn(
        at,
        `${reason}. It keeps working, but it cannot be saved again like this`,
      );

      return ConfigurationProblem.of({ path, at, reason });
    },
  );

  const hinted = (additions: Additions): Additions =>
    hinting ? additions : {};
  const root = Place.root().adding(
    hinted({
      types: typeOrder.map((name): NamedType => [
        name,
        file.types[name] as SchemaFields,
      ]),
    }),
  );
  const hooked = root
    .to('webhook')
    .adding(hinted(file.webhook?.shape ? { body: file.webhook.shape } : {}));
  const polled = root
    .to('poll')
    .adding(hinted(file.poll?.shape ? { body: file.poll.shape } : {}));
  const key = IntegrationKey.of(file.integration);

  const webhook: WebhookIR | null = file.webhook
    ? {
        verify: compiler.auth(file.webhook.verify, hooked.to('verify')),
        respond: file.webhook.respond
          ? {
              when: compiler.required(
                file.webhook.respond.when,
                hooked.to('respond.when'),
              ),
              body: compiler.required(
                file.webhook.respond.body,
                hooked.to('respond.body'),
              ),
            }
          : null,
        ignoreWhen: nonEmpty(file.webhook.ignoreWhen)
          ? compiler.expression(
              file.webhook.ignoreWhen,
              hooked.to('ignoreWhen'),
            )
          : null,
        route: file.webhook.route
          ? compiler.expression(file.webhook.route.by, hooked.to('route.by'))
          : null,
        parse: file.webhook.parse,
        delivery: nonEmpty(file.webhook.delivery)
          ? compiler.expression(file.webhook.delivery, hooked.to('delivery'))
          : null,
        events: file.webhook.events.map((event, at) =>
          compiler.event(event, hooked.to('events').each(at)),
        ),
      }
    : null;

  const poll: PollIR | null = file.poll
    ? {
        request: compiler.request(file.poll.request, polled.to('request')),
        cursor: nonEmpty(file.poll.cursor)
          ? compiler.expression(file.poll.cursor, polled.to('cursor'))
          : null,
        events: file.poll.events.map((event, at) =>
          compiler.event(event, polled.to('events').each(at)),
        ),
      }
    : null;

  const schemas = new Map<ToolInputFile, InputSchema>();
  const inputsOf = new Map<string, Record<string, string>>();
  for (const [toolName, tool] of Object.entries(file.tools)) {
    const typed = inputsOf.get(tool.action) ?? {};
    for (const [name, input] of Object.entries(tool.inputs)) {
      const schema =
        compiler.part(
          FieldPath.of(['tools', toolName, 'inputs', name, 'schema']),
          () => inputSchemaOf(input),
        ) ?? InputSchema.ofType('string');
      schemas.set(input, schema);
      const type = seenAs(schema);
      typed[name] = !(name in typed) || typed[name] === type ? type : 'dyn';
    }
    inputsOf.set(tool.action, typed);
  }

  const subjectOf = new Map(
    Object.keys(file.on).map((event) => [
      event,
      Binding.aboutOf(event, BINDABLE),
    ]),
  );
  const callersOf = new Map<string, Set<ActionCaller>>();
  const calls = (action: string, by: ActionCaller) =>
    callersOf.set(action, (callersOf.get(action) ?? new Set()).add(by));
  for (const [event, listed] of Object.entries(file.on)) {
    const about = subjectOf.get(event);
    if (about) {
      for (const { action } of listed) {
        calls(action, about);
      }
    }
  }
  const calledByALookup = new Set(
    [...(file.webhook?.events ?? []), ...(file.poll?.events ?? [])].flatMap(
      (event) => {
        const call = event.lookup?.call;
        const named = nonEmpty(call) ? ToolName.parsed(call) : null;

        return named?.integration.equals(key) ? [named.name] : [];
      },
    ),
  );
  for (const [name, tool] of Object.entries(file.tools)) {
    calls(tool.action, 'tool');
    if (calledByALookup.has(name)) {
      calls(tool.action, 'lookup');
    }
  }
  if (file.schedule) {
    calls(file.schedule.action, 'schedule');
  }

  const actions = new Map<string, ActionIR>();
  for (const [name, action] of Object.entries(file.actions)) {
    const inputs = inputsOf.get(name);
    const callers = callersOf.get(name);

    actions.set(
      name,
      compiler.action(
        name,
        action,
        root
          .to('actions')
          .each(name)
          .adding({
            ...(inputs ? { inputs } : {}),
            ...(callers
              ? { calls: ACTION_CALLERS.filter((by) => callers.has(by)) }
              : {}),
          }),
        FieldPath.of(['actions', name]),
      ),
    );
  }

  const defined = Object.entries(file.actions).some(
    ([name, action]) =>
      Action.problemsOf(actionFieldsOf(name, action)).length > 0,
  )
    ? null
    : compiler.part(FieldPath.of(['actions']), () =>
        DefinedActions.of(
          Object.entries(file.actions).map(([name, action]) =>
            Action.of(actionFieldsOf(name, action)),
          ),
        ),
      );

  const tools = new Map<string, ToolIR>();
  for (const [name, tool] of Object.entries(file.tools)) {
    const at = `tools.${name}`;
    const placed = root.to('tools').each(name);

    compiler.part(FieldPath.of(['tools', name, 'action']), () =>
      defined?.calledBy(tool.action, 'tool', at),
    );

    tools.set(name, {
      name,
      inputs: Object.entries(tool.inputs).map(([input, declared]) => ({
        name: input,
        schema: schemas.get(declared) ?? inputSchemaOf(declared),
        description: declared.description ?? null,
        required: declared.required,
        stdin: declared.stdin,
        default:
          declared.default !== undefined
            ? compiler.templated(
                declared.default,
                placed.to('inputs').each(input).to('default'),
              )
            : null,
      })),
      output: nonEmpty(tool.output)
        ? compiler.expression(
            tool.output,
            placed.to('output').adding({
              inputs: inputsOf.get(tool.action) ?? {},
              calls: calledByALookup.has(name) ? ['tool', 'lookup'] : ['tool'],
            }),
          )
        : null,
      idempotency: nonEmpty(tool.idempotency)
        ? compiler.expression(
            tool.idempotency,
            placed.to('idempotency').adding({
              inputs: inputsOf.get(tool.action) ?? {},
              calls: ['tool'],
            }),
          )
        : null,
    });
  }

  const oauth2File = file.connection?.oauth2;
  for (const host of oauth2File?.hosts ?? []) {
    compiler.sendsTokenTo(`https://${host}/`);
  }
  const connection: ConnectionIR | null = file.connection
    ? {
        actsAs: ActsAs.of(file.connection.actsAs),
        oauth2: oauth2File
          ? compiler.part(FieldPath.of(['connection', 'oauth2']), () =>
              oauth2Of(
                oauth2File,
                file.mcp?.url ?? null,
                nonEmpty(oauth2File.identity)
                  ? compiler.expression(
                      oauth2File.identity,
                      root.to('connection.oauth2.identity'),
                    )
                  : null,
                oauth2File.discover || !oauth2File.client
                  ? null
                  : {
                      id: oauth2File.client.id,
                      secret: nonEmpty(oauth2File.client.secret)
                        ? compiler.referenced(
                            oauth2File.client.secret,
                            FieldPath.of([
                              'connection',
                              'oauth2',
                              'client',
                              'secret',
                            ]),
                          )
                        : null,
                    },
              ),
            )
          : null,
        manual: file.connection.manual
          ? {
              secrets: file.connection.manual.secrets.map((each, at) =>
                compiler.referenced(
                  each,
                  FieldPath.of(['connection', 'manual', 'secrets', at]),
                ),
              ),
            }
          : null,
      }
    : null;

  const written = specFileOf(file);
  const filter = written
    ? compiler.part(FieldPath.of([written.kind, 'tools']), () =>
        OperationFilter.of(written.file.tools),
      )
    : null;
  const approvals = new Map<string, ApprovalOverride>();
  if (written) {
    for (const [name, approval] of Object.entries(
      written.file.tools.approval,
    )) {
      const at = FieldPath.of([written.kind, 'tools', 'approval', name]);
      const override = compiler.part(at, () =>
        approval === false ? false : ApprovalNeeded.of(approval, at.rendered),
      );
      if (override !== null) {
        approvals.set(name, override);
      }
    }
  }
  const apiSpecIR: ApiSpecIR | null =
    written && filter
      ? (() => {
          const auth = written.file.auth
            ? compiler.auth(written.file.auth, root.to(written.kind).to('auth'))
            : null;
          if (auth?.kind === 'oauth2') {
            compiler.sendsTokenTo(written.file.url);
            compiler.sendsTokenTo(
              written.kind === 'openapi' ? written.file.baseUrl : null,
            );
          }
          const spec = compiler.part(FieldPath.of([written.kind]), () =>
            apiSpecOf(written, auth),
          );

          return spec ? { spec, auth, filter, approvals } : null;
        })()
      : null;

  const schedule = file.schedule
    ? (() => {
        const written = file.schedule;
        const cron = compiler.part(FieldPath.of(['schedule', 'cron']), () =>
          CronExpression.of(written.cron, cronCalendar),
        );
        const action = compiler.part(FieldPath.of(['schedule', 'action']), () =>
          defined?.calledBy(written.action, 'schedule', 'schedule'),
        );

        return cron && action ? Schedule.of({ cron, action }) : null;
      })()
    : null;

  const bindings: Binding[] = [];
  const on: OnBindingIR[] = Object.entries(file.on).flatMap(([event, listed]) =>
    listed.map((binding, at) => {
      const about = subjectOf.get(event);
      const place = root
        .to('on')
        .each(event)
        .each(at)
        .adding(about ? { calls: [about] } : {});
      const bound = compiler.part(FieldPath.of(['on', event, at]), () =>
        Binding.of({
          event,
          action: binding.action,
          known: BINDABLE,
          marked: binding.mark.length > 0,
          routed: Object.keys(binding.routes).length > 0,
        }),
      );
      const action = compiler.part(
        FieldPath.of(['on', event, at, 'action']),
        () =>
          bound
            ? defined?.calledBy(
                binding.action,
                bound.about,
                `binding on ${event}`,
              )
            : null,
      );

      if (bound && action) {
        bindings.push(bound);
      }

      return {
        event,
        action: binding.action,
        to: Object.entries(binding.to).map(([name, value]) => ({
          name,
          value: compiler.required(value, place.to('to').each(name)),
        })),
        routes: new Map(Object.entries(binding.routes)),
        mark: binding.mark.map((mark, index) => ({
          kind: MarkKind.of(mark.kind),
          value: compiler.required(
            mark.value,
            place.to('mark').each(index).to('value'),
          ),
        })),
      };
    }),
  );

  const webhookDeclares = (file.webhook?.events ?? []).map((event, at) =>
    compiler.declared(event, FieldPath.of(['webhook', 'events', at]), key),
  );
  const pollDeclares = (file.poll?.events ?? []).map((event, at) =>
    compiler.declared(event, FieldPath.of(['poll', 'events', at]), key),
  );
  const approvalOf = (
    written: { because: string } | undefined,
    name: string,
  ): ApprovalNeeded | null =>
    written ? ApprovalNeeded.of(written, `tools.${name}.approval`) : null;

  const raisedMarks = new Set([
    ...[...(file.webhook?.events ?? []), ...(file.poll?.events ?? [])].flatMap(
      (event) => event.raise.marks.map((mark) => mark.kind),
    ),
    ...Object.values(file.on).flatMap((listed) =>
      listed.flatMap((binding) => binding.mark.map((mark) => mark.kind)),
    ),
  ]);

  for (const [name, tool] of Object.entries(file.tools)) {
    if (nonEmpty(tool.enabledOnMark) && !raisedMarks.has(tool.enabledOnMark)) {
      compiler.warn(
        FieldPath.of(['tools', name, 'enabledOnMark']),
        `names ${tool.enabledOnMark}, but no event or binding of the integration marks a task with it`,
      );
    }
  }

  const providedTools = [...tools.values()].map((tool) =>
    compiler.part(FieldPath.of(['tools', tool.name]), () =>
      ProvidedTool.of({
        integration: key,
        name: tool.name,
        description: file.tools[tool.name].description,
        backing: ToolBacking.action(file.tools[tool.name].action),
        approval: approvalOf(file.tools[tool.name].approval, tool.name),
        readOnly: file.tools[tool.name].readOnly ?? false,
        enabledOnMark: enabledOnMarkOf(file.tools[tool.name].enabledOnMark),
        inputs: tool.inputs.map((input) => ({
          name: input.name,
          schema: input.schema,
          description: input.description,
          required: input.required,
          defaulted: input.default !== null,
          stdin: input.stdin,
        })),
      }),
    ),
  );

  const named = file.name?.trim();
  const generation =
    specOperations && apiSpecIR && written
      ? compiler.part(FieldPath.of([written.kind, 'tools']), () =>
          generatedTools({
            integration: key,
            integrationName: !nonEmpty(named) ? key.value : named,
            spec: apiSpecIR.spec,
            hash: specOperations.hash,
            operations: specOperations.operations,
            filter: apiSpecIR.filter,
            approvals: apiSpecIR.approvals,
            handWritten: Object.keys(file.tools),
          }),
        )
      : null;

  if (written && specOperations) {
    const named = new Set(specOperations.operations.map((each) => each.name));

    for (const name of approvals.keys()) {
      if (!named.has(name)) {
        compiler.warn(
          FieldPath.of([written.kind, 'tools', 'approval', name]),
          `names ${name}, but no operation of its ${apiSpecIR?.spec.label ?? 'spec'} has that name`,
        );
      }
    }
  }

  const ownTools = [
    ...providedTools.filter(isPresent),
    ...(generation?.tools ?? []),
  ];
  const calledAt = (events: readonly EventFile[], kind: 'webhook' | 'poll') =>
    events.map((event, at) => ({
      call: event.lookup?.call,
      at: FieldPath.of([kind, 'events', at, 'lookup', 'call']),
    }));

  for (const { call, at } of [
    ...calledAt(file.webhook?.events ?? [], 'webhook'),
    ...calledAt(file.poll?.events ?? [], 'poll'),
  ]) {
    const named = nonEmpty(call) ? ToolName.parsed(call) : null;

    if (named?.integration.equals(key)) {
      const provided = ownTools.find((each) => each.tool.equals(named));
      const denial = provided
        ? personlessCallDenial(
            'lookup',
            provided,
            connection?.actsAs ?? ActsAs.team(),
          )
        : unofferedTool(named);

      if (nonEmpty(denial)) {
        compiler.refuse(at, denial);
      }
    }
  }

  if (compiler.problems.length > 0 || !defined) {
    return {
      ok: false,
      problems: [...compiler.problems, ...compiler.warnings],
      secretReferences: compiler.secretReferences,
    };
  }

  try {
    const integration = Integration.of({
      key,
      name: file.name,
      logo: nonEmpty(file.logo) ? IntegrationLogo.of(file.logo) : null,
      webhook: file.webhook
        ? Webhook.of({ declares: webhookDeclares.filter(isPresent) })
        : null,
      poll: file.poll
        ? Poll.of({
            every: Number.parseInt(file.poll.every, 10),
            declares: pollDeclares.filter(isPresent),
          })
        : null,
      schedule,
      actions: defined,
      bindings,
      connectsOver: connection?.oauth2
        ? 'oauth2'
        : connection
          ? 'secrets'
          : null,
      actsAs: connection?.actsAs,
      apiSpecs: apiSpecsOf(file),
      credentials: compiler.secrets.map((name) => SecretName.of(name)),
      writtenTools: providedTools.filter(isPresent),
      tokenGoesTo: TokenDestinations.of({
        origins: compiler.tokenOrigins,
        tokenUrl:
          connection?.oauth2?.discoverAt === null
            ? connection.oauth2.token
            : null,
      }),
    });
    const offered = OfferedTools.generatedFor(
      integration,
      generation?.tools ?? [],
    );

    return {
      ok: true,
      readable: {
        path,
        integration,
        apiSpec: apiSpecIR,
        webhook,
        poll,
        connection,
        actions,
        on,
        tools,
      },
      definition: file,
      offered,
      generated: generation?.tools ?? [],
      skipped: generation?.skipped ?? [],
      warnings: compiler.warnings,
      refusedOnSaving: [...crowded, ...unsafe],
      places: compiler.places,
      secretReferences: compiler.secretReferences,
    };
  } catch (error) {
    return {
      ok: false,
      problems: [
        ConfigurationProblem.of({
          path,
          at: FieldPath.root(),
          reason: reasoned(error),
        }),
        ...compiler.warnings,
      ],
      secretReferences: compiler.secretReferences,
    };
  }
};

const isPresent = <T>(each: T | null): each is T => each !== null;

const enabledOnMarkOf = (written: string | undefined): MarkKind | null =>
  nonEmpty(written) ? MarkKind.of(written) : null;

const shapeAt = (shape: Shape, at: FieldPath): [Shape, FieldPath] => [
  shape,
  at,
];

const hintProblemsOf = (
  path: string,
  file: IntegrationFile,
): ConfigurationProblem[] => {
  const known = new Set(Object.keys(file.types));
  const shapes: [Shape, FieldPath][] = [
    ...Object.entries(file.types).map(([name, shape]): [Shape, FieldPath] => [
      shape as Shape,
      FieldPath.of(['types', name]),
    ]),
    ...(file.webhook?.shape
      ? [shapeAt(file.webhook.shape, FieldPath.of(['webhook', 'shape']))]
      : []),
    ...(file.poll?.shape
      ? [shapeAt(file.poll.shape, FieldPath.of(['poll', 'shape']))]
      : []),
    ...(file.poll?.request.response
      ? [
          shapeAt(
            file.poll.request.response,
            FieldPath.of(['poll', 'request', 'response']),
          ),
        ]
      : []),
    ...Object.entries(file.actions).flatMap(([name, action]) =>
      action.request.response
        ? [
            shapeAt(
              action.request.response,
              FieldPath.of(['actions', name, 'request', 'response']),
            ),
          ]
        : [],
    ),
  ];

  const problems = shapes.flatMap(([shape, at]) =>
    hintProblems(shape, at, known),
  );
  const { cycle } = orderedTypes(file.types);

  return [
    ...problems,
    ...(nonEmpty(cycle)
      ? [
          {
            at: FieldPath.of(['types', cycle]),
            reason:
              'refers to itself, directly or through other types. A check cannot follow such a type',
          },
        ]
      : []),
  ].map((each) =>
    ConfigurationProblem.of({
      path,
      at: each.at,
      reason: each.reason,
      severity: 'warning',
    }),
  );
};

type LinesOpened = Extract<
  NonNullable<RaiseFile['opens']>,
  { lineRole: string }
>;

type ChatOpened = Extract<
  NonNullable<RaiseFile['opens']>,
  { chat: unknown }
>['chat'];

const linesOpened = (raise: RaiseFile): LinesOpened | null =>
  raise.opens && 'lineRole' in raise.opens ? raise.opens : null;

const chatOpened = (raise: RaiseFile): ChatOpened | null =>
  raise.opens && 'chat' in raise.opens ? raise.opens.chat : null;

export class IntegrationCompiler implements IntegrationCompilerPort {
  constructor(private readonly expressions: ExpressionEnginePort) {}

  compile(
    raw: unknown,
    specOperations: SpecOperations | null,
  ): ParsedIntegration {
    const compiled = compileIntegration(raw, this.expressions, specOperations);

    return compiled.ok
      ? {
          ok: true,
          integration: compiled.readable.integration,
          offered: compiled.offered,
          document: DefinitionDocument.of(compiled.definition),
          spec: compiled.readable.apiSpec?.spec ?? null,
          skipped: compiled.skipped,
          warnings: compiled.warnings,
          refusedOnSaving: compiled.refusedOnSaving,
        }
      : compiled;
  }
}
