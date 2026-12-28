import { ACTS_AS } from '@integrations/domain/value-objects/acts-as.vo';
import type { ApiSpecKind } from '@integrations/domain/value-objects/api-spec.vo';
import { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';
import { IntegrationLogo } from '@integrations/domain/value-objects/integration-logo.vo';
import { Integration } from '@integrations/domain/value-objects/integration.vo';
import { OAuthScope } from '@integrations/domain/value-objects/oauth-scope.vo';
import { TOOL_INPUT_NAME } from '@integrations/domain/value-objects/provided-tool.vo';
import { sendingRunnersSchema } from '@integrations/infrastructure/sending-runners.schema';
import { madeBy } from '@platform/definitions/definition-schema';
import { InvalidIdentifierError } from '@shared-kernel/domain/exceptions/invalid-identifier.error';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import {
  DOTTED_NAME,
  INTEGRATION_KEY_SHAPE,
  isSlug,
  SLUG_SHAPE,
  slugAdvice,
} from '@shared-kernel/domain/value-objects/identifier-shapes';
import { LineRole } from '@shared-kernel/domain/value-objects/line-role.vo';
import { SecretName } from '@shared-kernel/domain/value-objects/secret-name.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { z } from 'zod';

const NAME = new RegExp(`^${INTEGRATION_KEY_SHAPE}$`);
const HAPPENING = new RegExp(`^${DOTTED_NAME}$`);
const MARK_KIND = HAPPENING;
const TOOL = new RegExp(`^${INTEGRATION_KEY_SHAPE}\\.${SLUG_SHAPE}$`);
const WITHIN = /^\d+s$/;

const EXPRESSION = /^\s*\$\{\{(.+)\}\}\s*$/s;

const expression = z.string().refine((written) => EXPRESSION.test(written), {
  // oxlint-disable-next-line no-template-curly-in-string -- how an expression is written in the file
  error: 'must be an expression, written as ${{ ... }}',
});

const templated = z.string();

const key = (example: string) =>
  z.string().refine(isSlug, { error: `${slugAdvice(example)}.` });

const NAMES_A_SECRET = 'names a workspace secret, as in secret.SLACK_BOT_TOKEN';

const secretRef = z
  .string()
  .refine(
    (written) => SecretName.referencedBy(written) !== null,
    NAMES_A_SECRET,
  );

type HintFile = string | { [field: string]: HintFile };

const hint: z.ZodType<HintFile> = z.lazy(() =>
  z.union([
    z.string().min(1, 'is a type, as in string or list<Issue>'),
    z.record(z.string(), hint),
  ]),
);

const shapeSchema = z.record(z.string(), hint);

const TYPE_NAME = /^[A-Z][A-Za-z0-9]*$/;

const freshnessSchema = z.object({
  at: expression,
  within: z.string().regex(WITHIN, 'is a number of seconds, as in 300s'),
});

const hmacSchema = z.object({
  algorithm: z.enum(['sha256', 'sha1', 'sha512']).default('sha256'),
  secret: secretRef,
  signed: expression.optional(),
  encoding: z.enum(['hex', 'base64']).default('hex'),
  prefix: z.string().default(''),
  header: z.string().optional(),
  freshness: freshnessSchema.optional(),
});

const tokenSchema = z.object({
  secret: secretRef,
  header: z.string().optional(),
});

const oauth2UseSchema = z.object({
  connection: z.literal(true).default(true),
});

const asymmetricSchema = z.object({
  algorithm: z.enum(['ed25519', 'rsa-sha256']),
  key: templated,
  signed: expression.optional(),
  encoding: z.enum(['hex', 'base64']).default('hex'),
  header: z.string().optional(),
  freshness: freshnessSchema.optional(),
});

const jwtSchema = z.object({
  jwks: z.url(),
  header: z.string().optional(),
  audience: z.string().optional(),
  issuer: z.string().optional(),
});

const authOptions = z.object({
  hmac: hmacSchema.optional(),
  token: tokenSchema.optional(),
  oauth2: oauth2UseSchema.optional(),
  asymmetric: asymmetricSchema.optional(),
  jwt: jwtSchema.optional(),
  secrets: z
    .array(secretRef)
    .min(
      1,
      'names each secret that Spotlight injects into the request, as in secret.LINEAR_API_KEY',
    )
    .optional(),
});

type AuthOptions = z.infer<typeof authOptions>;

const namesOne = (auth: AuthOptions): boolean => {
  const options: readonly unknown[] = Object.values(auth);

  return options.filter((each) => each !== undefined).length === 1;
};

const verifySchema = authOptions
  .refine(namesOne, 'names exactly one way to authenticate')
  .refine(
    (auth) => !auth.oauth2 && !auth.secrets,
    'verifies a delivery by hmac, token, asymmetric or jwt',
  );

const requestAuthSchema = authOptions
  .refine(namesOne, 'names exactly one way to authenticate')
  .refine(
    (auth) => auth.oauth2 !== undefined || auth.secrets !== undefined,
    'authenticates a request by its oauth2 connection, or by the secrets that Spotlight injects for the hosts they are bound to',
  );

const captureSchema = z.record(z.string(), expression);

const requestSchema = z.object({
  response: shapeSchema.optional(),
  method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']).default('POST'),
  url: templated,
  query: z.record(z.string(), templated).default({}),
  headers: z.record(z.string(), templated).default({}),
  body: z
    .union([templated, z.array(z.unknown()), z.record(z.string(), z.unknown())])
    .optional(),
  auth: requestAuthSchema.optional(),
  expect: z
    .object({
      success: expression.optional(),
      status: z.array(z.number()).optional(),
    })
    .optional(),
  capture: captureSchema.optional(),
  retry: z
    .object({
      times: z.number().int().min(0).default(0),
      backoff: z.string().optional(),
    })
    .optional(),
});

const readySchema = requestSchema.extend({
  attempts: z
    .number()
    .int()
    .min(1, 'is 1 to 30 attempts')
    .max(30, 'is 1 to 30 attempts')
    .default(10),
});

const uploadsSchema = z.object({
  each: expression,
  prepare: requestSchema,
  send: requestSchema,
  complete: requestSchema.optional(),
  ready: readySchema.optional(),
});

const CURRENCY = /^[A-Z]{3}$/;

const usageSchema = z
  .object({
    inputTokens: expression.optional(),
    outputTokens: expression.optional(),
    cost: expression.optional(),
    currency: templated
      .refine(
        (written) => EXPRESSION.test(written) || CURRENCY.test(written),
        'is an ISO 4217 code, as in USD',
      )
      .optional(),
    model: templated.optional(),
  })
  .superRefine((usage, context) => {
    if (
      usage.inputTokens === undefined &&
      usage.outputTokens === undefined &&
      usage.cost === undefined
    ) {
      context.addIssue({
        code: 'custom',
        message: 'reads at least one of inputTokens, outputTokens and cost',
      });
    }

    if (usage.cost !== undefined && usage.currency === undefined) {
      context.addIssue({
        code: 'custom',
        path: ['currency'],
        message: 'names the currency of cost, as in USD',
      });
    }

    if (usage.cost === undefined && usage.currency !== undefined) {
      context.addIssue({
        code: 'custom',
        path: ['currency'],
        message: 'goes only with cost',
      });
    }
  });

const actionSchema = z.object({
  from: z.enum(['spotlight', 'network']).optional(),
  runners: sendingRunnersSchema.optional(),
  timeoutSeconds: z
    .number()
    .int()
    .min(1, 'is 1 to 60 seconds')
    .max(60, 'is 1 to 60 seconds')
    .optional(),
  request: requestSchema,
  uploads: uploadsSchema.optional(),
  usage: usageSchema.optional(),
});

const SCALAR_INPUT_TYPES = ['string', 'number', 'integer', 'boolean'] as const;

const toolInputSchema = z
  .object({
    type: z.enum(SCALAR_INPUT_TYPES).optional(),
    schema: z.record(z.string(), z.unknown()).optional(),
    description: z.string().optional(),
    required: z.boolean().default(false),
    default: templated.optional(),
    stdin: z.boolean().default(false),
  })
  .refine(
    (input) => input.type === undefined || input.schema === undefined,
    'takes a type, or a JSON Schema as its schema, but not both',
  );

const approvalSchema = z.object({
  because: z
    .string()
    .min(
      1,
      'says why a person has to approve it. The person reads this before they decide',
    ),
});

const toolSchema = z.object({
  action: key('comment'),
  approval: approvalSchema.optional(),
  description: z
    .string()
    .min(1, 'says when an agent should use it. The agent reads this to decide'),
  inputs: z
    .record(
      z
        .string()
        .regex(
          TOOL_INPUT_NAME,
          'is letters, digits, dashes and underscores, as in issue or team_id',
        ),
      toolInputSchema,
    )
    .default({}),
  output: expression.optional(),
  idempotency: expression.optional(),
  readOnly: z.boolean().optional(),
  enabledOnMark: z
    .string()
    .regex(MARK_KIND, 'names its integration first, as in sentry.issue')
    .optional(),
});

const approvalOverrideSchema = z.union([approvalSchema, z.literal(false)]);

const specToolsSchema = z
  .object({
    include: z.array(z.string().min(1)).default([]),
    exclude: z.array(z.string().min(1)).default([]),
    approval: z.record(key('delete-pet'), approvalOverrideSchema).default({}),
  })
  .default({ include: [], exclude: [], approval: {} });

const openapiSchema = z
  .object({
    url: z.url().optional(),
    document: z.record(z.string(), z.unknown()).optional(),
    baseUrl: z.url().optional(),
    revision: z.string().min(1).optional(),
    auth: requestAuthSchema.optional(),
    tools: specToolsSchema,
  })
  .refine(
    (spec) => (spec.url === undefined) !== (spec.document === undefined),
    'is read from a url, or written out in full as its document, but not both',
  );

const graphqlSchema = z.object({
  url: z.url(),
  document: z.string().min(1).optional(),
  revision: z.string().min(1).optional(),
  depth: z.number().int().min(1).max(5).optional(),
  auth: requestAuthSchema.optional(),
  tools: specToolsSchema,
});

const mcpSchema = z.object({
  url: z.url(),
  auth: requestAuthSchema.optional(),
  tools: specToolsSchema,
});

const markSchema = z.object({
  kind: z
    .string()
    .regex(MARK_KIND, 'names its integration first, as in linear.issue'),
  value: expression,
  find: z.boolean().default(true),
});

const raiseFields = z.object({
  happening: z
    .string()
    .regex(HAPPENING, 'names its integration first, as in slack.app_mention'),
  label: z.string().min(1).optional(),
  summary: z.string().min(1).optional(),
  answers: z.boolean().default(false),
  continuesChat: expression.optional(),
  message: expression.optional(),
  author: z.object({ email: expression }).optional(),
  opens: z
    .union([
      z.object({
        lineRole: madeBy(LineRole.of),
        station: madeBy(StationKey.of).optional(),
        title: expression,
        description: expression.optional(),
        assignBy: z.object({ email: expression }).optional(),
      }),
      z.object({
        chat: z.object({
          by: z.object({ email: expression }),
          harness: key('claude-code').optional(),
          surroundings: expression.optional(),
        }),
      }),
    ])
    .optional(),
  branch: expression.optional(),
  marks: z.array(markSchema).default([]),
  attachments: z
    .object({
      each: expression,
      name: expression,
      type: expression.optional(),
      size: expression.optional(),
      fetch: requestSchema,
    })
    .optional(),
});

const raiseSchema = raiseFields.superRefine((raise, context) => {
  if (raise.continuesChat === undefined) {
    return;
  }

  for (const needed of ['message', 'author'] as const) {
    if (raise[needed] === undefined) {
      context.addIssue({
        code: 'custom',
        path: [needed],
        message: 'is needed with continuesChat',
      });
    }
  }

  if (raise.opens && 'chat' in raise.opens) {
    context.addIssue({
      code: 'custom',
      path: ['continuesChat'],
      message: 'goes without opens.chat, which already continues a chat',
    });
  }
});

const lookupSchema = z
  .object({
    request: requestSchema.optional(),
    capture: captureSchema.optional(),
    call: z
      .string()
      .regex(
        TOOL,
        'names a tool as the integration and the tool, as in triage.classify',
      )
      .optional(),
    with: z.record(z.string(), z.unknown()).optional(),
  })
  .superRefine((lookup, context) => {
    if ((lookup.request === undefined) === (lookup.call === undefined)) {
      context.addIssue({
        code: 'custom',
        message:
          'names exactly one of request and call. A lookup either makes a request or calls a tool',
      });
    }

    if (lookup.request !== undefined && lookup.capture === undefined) {
      context.addIssue({
        code: 'custom',
        path: ['capture'],
        message: 'names what the lookup keeps from the response',
      });
    }

    if (lookup.call !== undefined && lookup.capture !== undefined) {
      context.addIssue({
        code: 'custom',
        path: ['capture'],
        message:
          'goes only with request. An expression reads the output of the tool as lookup',
      });
    }

    if (lookup.with !== undefined && lookup.call === undefined) {
      context.addIssue({
        code: 'custom',
        path: ['with'],
        message: 'sets inputs for a tool. It goes only with call',
      });
    }
  });

const eventSchema = z.object({
  forEach: expression.optional(),
  when: expression,
  lookup: lookupSchema.optional(),
  raise: raiseSchema,
});

const webhookSchema = z.object({
  shape: shapeSchema.optional(),
  verify: verifySchema,
  respond: z.object({ when: expression, body: expression }).optional(),
  ignoreWhen: expression.optional(),
  route: z.object({ by: expression }).optional(),
  parse: z.enum(['json', 'form']).default('json'),
  delivery: expression.optional(),
  events: z.array(eventSchema).min(1, 'is what this integration can raise'),
});

const pollSchema = z.object({
  shape: shapeSchema.optional(),
  every: z.string().regex(WITHIN, 'is a number of seconds, as in 60s'),
  request: requestSchema,
  cursor: expression.optional(),
  events: z.array(eventSchema).min(1),
});

const scheduleSchema = z.object({
  cron: z.string().min(1),
  action: key('post-message'),
});

const scope = z.string().refine(OAuthScope.isToken, OAuthScope.SHAPE);

const tokenHosts = z
  .array(
    z
      .string()
      .regex(
        /^[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?$/i,
        'names a host, as in files.slack.com',
      ),
  )
  .optional();

const connectionSchema = z.object({
  actsAs: z.enum(ACTS_AS).default('team'),
  oauth2: z
    .discriminatedUnion('discover', [
      z
        .object({
          discover: z.literal(true),
          scopes: z.array(scope).default([]),
          identity: expression.optional(),
          resource: z.url().optional(),
          hosts: tokenHosts,
        })
        .strict(),
      z
        .object({
          discover: z.literal(false).default(false),
          authorize: z.url(),
          token: z.url(),
          scopes: z.array(scope).default([]),
          identity: expression.optional(),
          registration: z.url().optional(),
          resource: z.url().optional(),
          hosts: tokenHosts,
          scopeSeparator: z.enum([' ', ',']).default(' '),
          pkce: z.boolean().default(true),
          client: z
            .object({
              id: z.string().min(1, 'is the client ID the provider gave'),
              secret: secretRef.optional(),
            })
            .strict()
            .optional(),
        })
        .strict()
        .refine((oauth2) => !(oauth2.client && nonEmpty(oauth2.registration)), {
          path: ['client'],
          error:
            'names its own client, so it registers none: remove registration or client',
        })
        .refine(
          (oauth2) =>
            oauth2.pkce ||
            (oauth2.client
              ? nonEmpty(oauth2.client.secret)
              : !nonEmpty(oauth2.registration)),
          {
            path: ['pkce'],
            error:
              'is false, which only a client with a secret may use: give client.secret, or remove pkce: false',
          },
        ),
    ])
    .optional(),
  manual: z.object({ secrets: z.array(secretRef).default([]) }).optional(),
});

export const apiSpecsOf = (file: {
  readonly openapi?: unknown;
  readonly graphql?: unknown;
  readonly mcp?: unknown;
}): readonly ApiSpecKind[] =>
  (['openapi', 'graphql', 'mcp'] as const).filter(
    (kind) => file[kind] !== undefined,
  );

export const integrationSchema = z
  .object({
    integration: z
      .string()
      .regex(NAME, 'is the name of the integration, as in slack')
      .refine(
        (named) => !IntegrationKey.isReserved(named),
        IntegrationKey.RESERVED,
      ),
    name: z.string().min(1).optional(),
    logo: z
      .string()
      .refine(IntegrationLogo.isLogo, IntegrationLogo.SHAPE)
      .optional(),
    types: z
      .record(
        z.string().regex(TYPE_NAME, 'is named in capitals, as in Issue'),
        shapeSchema,
      )
      .default({}),
    connection: connectionSchema.optional(),
    webhook: webhookSchema.optional(),
    poll: pollSchema.optional(),
    schedule: scheduleSchema.optional(),
    openapi: openapiSchema.optional(),
    graphql: graphqlSchema.optional(),
    mcp: mcpSchema.optional(),
    actions: z.record(key('post-message'), actionSchema).default({}),
    tools: z.record(key('comment'), toolSchema).default({}),
    on: z
      .record(
        z.string(),
        z
          .array(
            z.object({
              action: key('post-message'),
              to: z.record(z.string(), expression).default({}),
              routes: z.record(z.string(), z.string()).default({}),
              mark: z.array(markSchema).default([]),
            }),
          )
          .min(1, 'runs at least one action'),
      )
      .default({}),
  })
  .refine(
    (file) =>
      Integration.doesSomething({
        webhook: file.webhook !== undefined,
        poll: file.poll !== undefined,
        schedule: file.schedule !== undefined,
        actions: Object.keys(file.actions).length,
        bindings: Object.keys(file.on).length,
        apiSpecs: apiSpecsOf(file),
      }),
    Integration.DOES_NOTHING,
  )
  .refine(
    (file) => Integration.readsOneApiSpec(apiSpecsOf(file)),
    Integration.TWO_API_SPECS,
  );

export type IntegrationFile = z.infer<typeof integrationSchema>;
export type EventFile = z.infer<typeof eventSchema>;
export type LookupFile = z.infer<typeof lookupSchema>;
export type AuthFile = AuthOptions;
export type RequestFile = z.infer<typeof requestSchema>;
export type ActionFile = z.infer<typeof actionSchema>;
export type UsageFile = z.infer<typeof usageSchema>;
export type UploadsFile = z.infer<typeof uploadsSchema>;
export type RaiseFile = z.infer<typeof raiseSchema>;
export type OpenApiFile = z.infer<typeof openapiSchema>;
export type GraphQlFile = z.infer<typeof graphqlSchema>;
export type McpFile = z.infer<typeof mcpSchema>;
export type ToolInputFile = z.infer<typeof toolInputSchema>;

export const written = (raw: string): string => {
  return (EXPRESSION.exec(raw)?.[1] ?? raw).trim();
};

export const isExpression = (raw: string): boolean => EXPRESSION.test(raw);

export const secretOf = (reference: string): string => {
  const named = SecretName.referencedBy(reference);

  if (!named) {
    throw new InvalidIdentifierError('secret', NAMES_A_SECRET);
  }

  return named.value;
};
