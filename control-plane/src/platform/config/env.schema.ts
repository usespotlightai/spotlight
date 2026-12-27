import { customSettingsPagesSchema } from '@platform/config/custom-settings-pages';
import {
  isContextPrefix,
  isIntegrationEventKind,
} from '@shared-kernel/application/integration-events/integration-event';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import {
  isSlug,
  slugAdvice,
} from '@shared-kernel/domain/value-objects/identifier-shapes';
import { RunnerImage } from '@shared-kernel/domain/value-objects/runner-image.vo';
import {
  SIGNING_SECRET_RULE,
  SigningSecret,
} from '@shared-kernel/domain/value-objects/signing-secret.vo';
import { z } from 'zod';

const LOG_LEVELS = [
  'fatal',
  'error',
  'warn',
  'info',
  'debug',
  'trace',
  'silent',
] as const;

const UNIT_MS: Readonly<Record<string, number>> = {
  ms: 1,
  s: 1_000,
  m: 60_000,
  h: 60 * 60_000,
};

const duration = (fallback: string) =>
  z
    .string()
    .regex(/^\d+(ms|s|m|h)$/, 'is a duration such as 90s, 10m or 12h')
    .default(fallback)
    .transform((raw) => {
      const [, amount, unit] = /^(\d+)(ms|s|m|h)$/.exec(raw) ?? [];
      return Number(amount) * UNIT_MS[unit];
    })
    .pipe(z.number().int().positive());

const unsetWhenEmpty = <T extends z.ZodType>(schema: T) =>
  z.preprocess((raw) => (raw === '' ? undefined : raw), schema.optional());

export const databaseSchema = z.object({
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  DATABASE_POOL_MAX: z.coerce.number().int().positive().default(10),
  DATABASE_CONNECTION_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .positive()
    .default(5_000),
  DATABASE_IDLE_TIMEOUT_MS: z.coerce.number().int().positive().default(30_000),
});

export type DatabaseEnv = z.infer<typeof databaseSchema>;

export const envSchema = databaseSchema
  .extend({
    NODE_ENV: z
      .enum(['development', 'test', 'production'])
      .default('development'),
    PORT: z.coerce.number().int().positive().default(3000),
    DATABASE_READ_URL: z.url({ protocol: /^postgres(ql)?$/ }).optional(),
    DATABASE_READ_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .positive()
      .default(15_000),
    BETTER_AUTH_SECRET: z.string().min(32),
    BETTER_AUTH_URL: z.url(),
    GITHUB_CLIENT_ID: z.string().min(1),
    GITHUB_CLIENT_SECRET: z.string().min(1),
    GITHUB_APP_ID: z.string().min(1),
    GITHUB_APP_PRIVATE_KEY: z.string().min(1),
    GITHUB_WEBHOOK_SECRET: z.string().default(''),
    SPOTLIGHT_SECRETS_KEY: z.string().min(1).optional(),
    SPOTLIGHT_SECRETS_KMS_KEY_ID: z.string().min(1).optional(),
    SPOTLIGHT_PUBLIC_URL: z.url().optional(),
    SPOTLIGHT_PLATFORM_EGRESS_URL: z.url({ protocol: /^https?$/ }).optional(),
    SPOTLIGHT_PLATFORM_EGRESS_TOKEN: z
      .string()
      .regex(/^[A-Za-z0-9._~-]{32,255}$/)
      .optional(),
    // Turns on the admin API under /api/admin. Without it, every admin route answers 404.
    SPOTLIGHT_ADMIN_TOKEN: z
      .string()
      .regex(/^[A-Za-z0-9._~-]{32,255}$/)
      .optional(),
    // The provision URL of the platform pool, which Spotlight adds to each workspace. With no value, Spotlight adds no platform pool.
    SPOTLIGHT_PLATFORM_POOL_URL: unsetWhenEmpty(
      z.url({ protocol: /^https?$/ }),
    ),
    SPOTLIGHT_PLATFORM_POOL_SECRET: unsetWhenEmpty(
      z.string().refine(SigningSecret.isWellFormed, SIGNING_SECRET_RULE),
    ),
    // The labels that the platform pool serves, separated by commas. With no value, it serves only work that names no runners.
    SPOTLIGHT_PLATFORM_POOL_LABELS: z
      .string()
      .default('')
      .transform((raw) =>
        raw
          .split(',')
          .map((each) => each.trim())
          .filter((each) => each !== ''),
      )
      .pipe(
        z
          .array(z.string().refine(isSlug, `${slugAdvice('vpc-internal')}.`))
          .refine((labels) => new Set(labels).size === labels.length, {
            error: 'names a label twice',
          }),
      ),
    SPOTLIGHT_PLATFORM_POOL_EGRESS: unsetWhenEmpty(z.literal('spotlight')),
    // The work that the platform pool of a new workspace takes from the start, separated by commas: secrets (runs that use secrets) and review-work (checks and diffs). With no value, it takes neither until the operator allows it through the admin API. It never changes an existing platform pool.
    SPOTLIGHT_PLATFORM_POOL_ALLOWS: z
      .string()
      .default('')
      .transform((raw) =>
        raw
          .split(',')
          .map((each) => each.trim())
          .filter((each) => each !== ''),
      )
      .pipe(
        z
          .array(
            z.enum(['secrets', 'review-work'], {
              error: 'names secrets or review-work',
            }),
          )
          .refine((allows) => new Set(allows).size === allows.length, {
            error: 'names a kind of work twice',
          }),
      ),
    // Whether a platform pool that Spotlight adds, to a new workspace or to one that has none, takes work from the start, or only after the operator enables it through the admin API. It never changes an existing platform pool.
    SPOTLIGHT_PLATFORM_POOL_INITIALLY: unsetWhenEmpty(
      z.enum(['enabled', 'disabled'], { error: 'is enabled or disabled' }),
    ),
    // The images that the platform pool runs, separated by commas. With no value, Spotlight gives it work that asks for any image.
    SPOTLIGHT_PLATFORM_POOL_IMAGES: z
      .string()
      .default('')
      .transform((raw) =>
        raw
          .split(',')
          .map((each) => each.trim())
          .filter((each) => each !== ''),
      )
      .pipe(
        z.array(
          z.string().refine(RunnerImage.isWellFormed, {
            error:
              'is a lowercase image reference with an optional tag or digest, as in ghcr.io/acme/runner:main',
          }),
        ),
      ),
    // The deployment event webhook: Spotlight sends the integration events of every workspace to this URL, signed per Standard Webhooks. With no value, it sends none.
    SPOTLIGHT_EVENT_WEBHOOK_URL: unsetWhenEmpty(z.url({ protocol: /^https$/ })),
    SPOTLIGHT_EVENT_WEBHOOK_SECRET: unsetWhenEmpty(
      z.string().refine(SigningSecret.isWellFormed, SIGNING_SECRET_RULE),
    ),
    // The integration event kinds to send in full, or the contexts whose integration events to send, separated by commas, as in identity.,runs.run-usage-recorded.v2. With no value, Spotlight sends every integration event.
    SPOTLIGHT_EVENT_WEBHOOK_KINDS: z
      .string()
      .default('')
      .transform((raw) =>
        raw
          .split(',')
          .map((each) => each.trim())
          .filter((each) => each !== ''),
      )
      .pipe(
        z.array(
          z
            .string()
            .refine(
              (each) => isIntegrationEventKind(each) || isContextPrefix(each),
              'is an integration event kind, such as runs.run-usage-recorded.v2, or a context, such as identity.',
            ),
        ),
      ),
    // The pages that the deployment adds to the settings of the web app, in JSON. Each page is a custom element that a script on this origin defines. With no value, there are none.
    SPOTLIGHT_CUSTOM_SETTINGS_PAGES: customSettingsPagesSchema,
    // An empty value permits every public host. A private address is called only for a host the list names.
    SPOTLIGHT_OUTBOUND_ALLOWED_HOSTS: z.string().default(''),
    SPOTLIGHT_OUTBOUND_ALLOW_LOOPBACK: z.stringbool().default(false),
    SPOTLIGHT_OUTBOUND_RATE_LIMIT: z.coerce.number().min(1).default(50),
    HOOK_SIGNING_KEY: z.string().min(1).optional(),
    VAPID_PUBLIC_KEY: unsetWhenEmpty(
      z.string().regex(/^[A-Za-z0-9_-]{86,88}$/),
    ),
    VAPID_PRIVATE_KEY: unsetWhenEmpty(
      z.string().regex(/^[A-Za-z0-9_-]{42,44}$/),
    ),
    VAPID_SUBJECT: unsetWhenEmpty(z.string().regex(/^(mailto:|https:\/\/).+/)),
    OAUTH_CLIENTS: z.string().default('{}'),
    // The Slack app of this deployment that makes an app for each agent. With no value, agents have no apps of their own in Slack.
    SLACK_MANAGER_CLIENT_ID: unsetWhenEmpty(z.string().min(1)),
    SLACK_MANAGER_CLIENT_SECRET: unsetWhenEmpty(z.string().min(1)),
    // Lets several control-plane instances share live drafts, run streams, live changes, host tunnels, the leader lease and the sign-in rate limit.
    REDIS_URL: z.url({ protocol: /^rediss?$/ }).optional(),
    SPOTLIGHT_INSTANCE_URL: z.url({ protocol: /^http$/ }).optional(),
    SPOTLIGHT_LONG_POLL_MS: z.coerce.number().int().positive().default(10_000),
    SPOTLIGHT_SANDBOX_GRACE: duration('10m'),
    SPOTLIGHT_ATTACHED_LIMIT: duration('12h'),
    SPOTLIGHT_WARM_SANDBOX_AGE: duration('24h'),
    SPOTLIGHT_MCP_RELIST_SECONDS: z.coerce
      .number()
      .int()
      .positive()
      .default(600),
    SPOTLIGHT_CATALOG_URL: z.url().default('https://catalog.usespotlight.ai'),
    SPOTLIGHT_CATALOG_TOKEN: z.string().min(1).optional(),
    S3_BUCKET: z.string().min(1),
    S3_KEY_PREFIX: z.string().optional(),
    S3_REGION: z.string().default('us-east-1'),
    S3_ENDPOINT: z.url().optional(),
    S3_PUBLIC_ENDPOINT: z.url().optional(),
    S3_RUNNER_ENDPOINT: z.url().optional(),
    S3_ACCESS_KEY_ID: z.string().optional(),
    S3_SECRET_ACCESS_KEY: z.string().optional(),
    S3_FORCE_PATH_STYLE: z.stringbool().default(false),
    S3_PUBLIC_FORCE_PATH_STYLE: z.stringbool().default(false),
    SMTP_URL: z.string().min(1).optional(),
    MAIL_FROM: z.string().min(1).default('Spotlight <noreply@usespotlight.ai>'),
    SPOTLIGHT_INSTALLER_DIR: z.string().default('/opt/spotlight/installer'),
    SPOTLIGHT_RELEASE: z.string().optional(),
    SENTRY_DSN: z.string().optional(),
    SENTRY_WEB_DSN: z.string().optional(),
    SENTRY_ENVIRONMENT: z.string().optional(),
    LOG_LEVEL: z.enum(LOG_LEVELS).optional(),
    SPOTLIGHT_REPLAY_CALIBRATION: z.enum(['refuse', 'warn']).default('refuse'),
    SPOTLIGHT_JUDGE_PROPOSALS: z.enum(['on', 'off']).default('on'),
    SPOTLIGHT_REPLAY_CALIBRATION_MIN_SUCCESS: z.coerce
      .number()
      .min(0)
      .max(1)
      .default(0.7),
    SPOTLIGHT_REPLAY_CALIBRATION_MAX_DISCORDANCE: z.coerce
      .number()
      .min(0)
      .max(1)
      .default(0.2),
    SPOTLIGHT_REPLAY_CALIBRATION_MAX_SENT_BACK_SUCCESS: z.coerce
      .number()
      .min(0)
      .max(1)
      .default(0.3),
  })
  .refine(
    (env) =>
      nonEmpty(env.SPOTLIGHT_SECRETS_KEY) ||
      nonEmpty(env.SPOTLIGHT_SECRETS_KMS_KEY_ID),
    {
      path: ['SPOTLIGHT_SECRETS_KEY'],
      error:
        'wraps each workspace data key when SPOTLIGHT_SECRETS_KMS_KEY_ID names no AWS KMS key; generate one with: openssl rand -base64 32',
    },
  )
  .refine(
    (env) =>
      (env.SPOTLIGHT_PLATFORM_EGRESS_URL === undefined) ===
      (env.SPOTLIGHT_PLATFORM_EGRESS_TOKEN === undefined),
    {
      path: ['SPOTLIGHT_PLATFORM_EGRESS_TOKEN'],
      error:
        'goes with SPOTLIGHT_PLATFORM_EGRESS_URL. Set both to name the platform egress, or neither; generate a token with: openssl rand -hex 32',
    },
  )
  .refine(
    (env) =>
      (env.SPOTLIGHT_PLATFORM_POOL_URL === undefined) ===
      (env.SPOTLIGHT_PLATFORM_POOL_SECRET === undefined),
    {
      path: ['SPOTLIGHT_PLATFORM_POOL_SECRET'],
      error:
        'goes with SPOTLIGHT_PLATFORM_POOL_URL. Set both to add the platform pool to each workspace, or neither; generate a secret with: echo "whsec_$(openssl rand -base64 32)"',
    },
  )
  .refine(
    (env) =>
      env.SPOTLIGHT_PLATFORM_POOL_URL !== undefined ||
      (env.SPOTLIGHT_PLATFORM_POOL_LABELS.length === 0 &&
        env.SPOTLIGHT_PLATFORM_POOL_IMAGES.length === 0 &&
        env.SPOTLIGHT_PLATFORM_POOL_ALLOWS.length === 0 &&
        env.SPOTLIGHT_PLATFORM_POOL_INITIALLY === undefined &&
        env.SPOTLIGHT_PLATFORM_POOL_EGRESS === undefined),
    {
      path: ['SPOTLIGHT_PLATFORM_POOL_URL'],
      error:
        'is not set, so Spotlight adds no platform pool. Please set it, or leave SPOTLIGHT_PLATFORM_POOL_LABELS, SPOTLIGHT_PLATFORM_POOL_IMAGES, SPOTLIGHT_PLATFORM_POOL_ALLOWS, SPOTLIGHT_PLATFORM_POOL_INITIALLY and SPOTLIGHT_PLATFORM_POOL_EGRESS empty',
    },
  )
  .refine(
    (env) =>
      env.SPOTLIGHT_PLATFORM_POOL_EGRESS === undefined ||
      env.SPOTLIGHT_PLATFORM_EGRESS_URL !== undefined,
    {
      path: ['SPOTLIGHT_PLATFORM_POOL_EGRESS'],
      error:
        'names the platform egress. Please set SPOTLIGHT_PLATFORM_EGRESS_URL and SPOTLIGHT_PLATFORM_EGRESS_TOKEN, or leave SPOTLIGHT_PLATFORM_POOL_EGRESS empty',
    },
  )
  .refine(
    (env) =>
      (env.SPOTLIGHT_EVENT_WEBHOOK_URL === undefined) ===
      (env.SPOTLIGHT_EVENT_WEBHOOK_SECRET === undefined),
    {
      path: ['SPOTLIGHT_EVENT_WEBHOOK_SECRET'],
      error:
        'goes with SPOTLIGHT_EVENT_WEBHOOK_URL. Set both to send events to the deployment event webhook, or neither; generate a secret with: echo "whsec_$(openssl rand -base64 32)"',
    },
  )
  .refine(
    (env) =>
      env.SPOTLIGHT_EVENT_WEBHOOK_URL !== undefined ||
      env.SPOTLIGHT_EVENT_WEBHOOK_KINDS.length === 0,
    {
      path: ['SPOTLIGHT_EVENT_WEBHOOK_URL'],
      error:
        'is not set, so Spotlight sends no events. Please set it, or leave SPOTLIGHT_EVENT_WEBHOOK_KINDS empty',
    },
  )
  .refine(
    (env) =>
      [env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY, env.VAPID_SUBJECT].every(
        (each) => each === undefined,
      ) ||
      [env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY, env.VAPID_SUBJECT].every(
        (each) => each !== undefined,
      ),
    {
      path: ['VAPID_PUBLIC_KEY'],
      error:
        'goes with VAPID_PRIVATE_KEY and VAPID_SUBJECT. Set all three to send Web Push, or none; generate a key pair with: npx web-push generate-vapid-keys',
    },
  )
  .refine(
    (env) =>
      (env.SLACK_MANAGER_CLIENT_ID === undefined) ===
      (env.SLACK_MANAGER_CLIENT_SECRET === undefined),
    {
      path: ['SLACK_MANAGER_CLIENT_ID'],
      error: 'goes with SLACK_MANAGER_CLIENT_SECRET. Set both, or none',
    },
  )
  .transform((env) => ({
    ...env,
    LOG_LEVEL:
      env.LOG_LEVEL ?? (env.NODE_ENV === 'development' ? 'debug' : 'info'),
  }));

export type Env = z.infer<typeof envSchema>;
