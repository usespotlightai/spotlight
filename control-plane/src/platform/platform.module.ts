import { Global, Module } from '@nestjs/common';
import {
  APP_FILTER,
  APP_GUARD,
  DiscoveryModule,
  HttpAdapterHost,
} from '@nestjs/core';
import { CqrsModule } from '@nestjs/cqrs';
import { AccessRechecks } from '@platform/access/access-rechecks';
import { Instance } from '@platform/cluster/instance';
import { CollabServer } from '@platform/collab/collab-server';
import { ENV } from '@platform/config/config.constants';
import { ConfigModule } from '@platform/config/config.module';
import type { Env } from '@platform/config/env.schema';
import { AsyncLocalEffectScope } from '@platform/effects/async-local-effect-scope';
import { DrizzleEffects } from '@platform/effects/drizzle-effects';
import { EffectRetentionWorker } from '@platform/effects/effect-retention.worker';
import { SentryErrorReports } from '@platform/errors/sentry-error-reports';
import { CauseCarrier } from '@platform/events/cause-carrier';
import { EventDelivery } from '@platform/events/event-delivery';
import { EventDeliveryWorker } from '@platform/events/event-delivery.worker';
import { EventOutbox } from '@platform/events/event-outbox';
import { EventProjections } from '@platform/events/event-projections';
import { EventSubscribers } from '@platform/events/event-subscribers';
import { EventWebhook, eventWebhookSink } from '@platform/events/event-webhook';
import { IntegrationEventMappers } from '@platform/events/integration-event-mappers';
import { OutboxRetention } from '@platform/events/outbox-retention';
import { OutboxRetentionWorker } from '@platform/events/outbox-retention.worker';
import { PayloadTypes } from '@platform/events/payload-types';
import { SHARED_KERNEL_PAYLOAD_TYPES } from '@platform/events/shared-kernel-payload-types';
import { CelExpressionEngine } from '@platform/expressions/cel-expression.engine';
import { EXPRESSION_ENGINE } from '@platform/expressions/expression-engine.port';
import { ExpressionFailures } from '@platform/expressions/expression-failures';
import { PostgresReadiness } from '@platform/health/postgres-readiness';
import { ReadinessChecks } from '@platform/health/readiness-checks';
import { ReadinessGauges } from '@platform/health/readiness-gauges';
import { ApiConventions } from '@platform/http/api-conventions';
import { AdminEventDeliveriesController } from '@platform/http/controllers/admin-event-deliveries.controller';
import { AdminEventWebhookController } from '@platform/http/controllers/admin-event-webhook.controller';
import { CustomSettingsPagesController } from '@platform/http/controllers/custom-settings-pages.controller';
import { ErrorReportingController } from '@platform/http/controllers/error-reporting.controller';
import { HealthController } from '@platform/http/controllers/health.controller';
import { ApplicationErrorFilter } from '@platform/http/filters/application-error.filter';
import { InternalErrorFilter } from '@platform/http/filters/internal-error.filter';
import { UnexpectedErrorFilter } from '@platform/http/filters/unexpected-error.filter';
import { AdminGuard } from '@platform/http/guards/admin.guard';
import { RateLimitGuard } from '@platform/http/guards/rate-limit.guard';
import { ForbiddenActs } from '@platform/http/resources/forbidden-acts';
import { DrizzleIdempotentCreates } from '@platform/idempotency/drizzle-idempotent-creates';
import { CryptoIdGenerator } from '@platform/ids/crypto-id.generator';
import { GracefulShutdown } from '@platform/lifecycle/graceful-shutdown';
import { ChangeNotices } from '@platform/live/change-notices';
import { DrizzleLiveNoticeLog } from '@platform/live/drizzle-live-notice-log';
import { InMemoryLiveFeed } from '@platform/live/in-memory-live-feed';
import { LeftNoticesWorker } from '@platform/live/left-notices.worker';
import { LIVE_FEED } from '@platform/live/live-feed.port';
import { LIVE_NOTICE_LOG } from '@platform/live/live-notice-log.port';
import { LiveNoticeRetentionWorker } from '@platform/live/live-notice-retention.worker';
import { LiveNotices } from '@platform/live/live-notices';
import { LIVE_RANDOM, LiveStreams } from '@platform/live/live-streams';
import { RedisLiveFeed } from '@platform/live/redis-live-feed';
import { LoggingModule } from '@platform/logging/logging.module';
import { DEPLOYMENT_HOSTS } from '@platform/outbound/deployment-hosts';
import { HostResolution } from '@platform/outbound/host-resolution';
import { OutboundCalls } from '@platform/outbound/outbound-calls';
import { OutboundGuard } from '@platform/outbound/outbound-guard';
import { OutboundResolution } from '@platform/outbound/outbound-resolution';
import { DrizzleOutages } from '@platform/persistence/drizzle/drizzle-outages';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { DrizzleModule } from '@platform/persistence/drizzle/drizzle.module';
import { DrizzleReading } from '@platform/persistence/drizzle/drizzle.reading';
import { Leadership } from '@platform/redis/leadership';
import { RedisConnection } from '@platform/redis/redis-connection';
import { InMemoryWorkSignals } from '@platform/signals/in-memory-work-signals';
import { RedisWorkSignals } from '@platform/signals/redis-work-signals';
import { WorkSignalMappers } from '@platform/signals/work-signal-mappers';
import { WorkSignalling } from '@platform/signals/work-signalling';
import { OtelTelemetry } from '@platform/telemetry/otel-telemetry';
import { OutboxGauges } from '@platform/telemetry/outbox-gauges';
import { TelemetryShutdown } from '@platform/telemetry/telemetry-shutdown';
import { SystemClock } from '@platform/time/system-clock';
import { RandomTokenIssuer } from '@platform/tokens/random-token-issuer.service';
import { JoseWorkloadTokens } from '@platform/workload/jose-workload-tokens';
import {
  CLOCK,
  type ClockPort,
  WALL_CLOCK,
} from '@shared-kernel/application/ports/clock.port';
import { DOMAIN_EVENT_DISPATCHER } from '@shared-kernel/application/ports/domain-event-dispatcher.port';
import { EFFECT_SCOPE } from '@shared-kernel/application/ports/effect-scope.port';
import { EFFECTS } from '@shared-kernel/application/ports/effects.port';
import {
  ERROR_REPORTS,
  type ErrorReportsPort,
} from '@shared-kernel/application/ports/error-reports.port';
import { ID_GENERATOR } from '@shared-kernel/application/ports/id-generator.port';
import { IDEMPOTENT_CREATES } from '@shared-kernel/application/ports/idempotent-creates.port';
import { IDEMPOTENT_LOOKUPS } from '@shared-kernel/application/ports/idempotent-lookups.port';
import {
  LOGGER,
  type LoggerPort,
} from '@shared-kernel/application/ports/logger.port';
import {
  OUTAGES,
  type OutagesPort,
} from '@shared-kernel/application/ports/outages.port';
import {
  TELEMETRY,
  type TelemetryPort,
} from '@shared-kernel/application/ports/telemetry.port';
import { TOKEN_ISSUER } from '@shared-kernel/application/ports/token-issuer.port';
import { TRANSACTION } from '@shared-kernel/application/ports/transaction.port';
import { WORK_SIGNALS } from '@shared-kernel/application/ports/work-signals.port';
import { WORKLOAD_TOKENS } from '@shared-kernel/application/ports/workload-tokens.port';
import {
  ENTRIES_APART,
  EntriesApartOf,
} from '@shared-kernel/application/services/entries-apart';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { HostAllowList } from '@shared-kernel/domain/value-objects/host-allow-list.vo';
import { SigningSecret } from '@shared-kernel/domain/value-objects/signing-secret.vo';

// Registers the event webhook subscriber when SPOTLIGHT_EVENT_WEBHOOK_URL is set.
const EVENT_WEBHOOK_REGISTRATION = Symbol('EVENT_WEBHOOK_REGISTRATION');

@Global()
@Module({
  imports: [
    ConfigModule,
    LoggingModule,
    DrizzleModule,
    CqrsModule,
    DiscoveryModule,
  ],
  controllers: [
    HealthController,
    ErrorReportingController,
    CustomSettingsPagesController,
    AdminEventWebhookController,
    AdminEventDeliveriesController,
  ],
  providers: [
    {
      provide: GracefulShutdown,
      inject: [HttpAdapterHost, LOGGER],
      useFactory: (adapters: HttpAdapterHost, logger: LoggerPort) =>
        new GracefulShutdown(adapters, logger),
    },
    {
      provide: RedisConnection,
      inject: [ENV, LOGGER],
      useFactory: (env: Env, logger: LoggerPort) =>
        new RedisConnection(env.REDIS_URL, logger),
    },
    {
      provide: Instance,
      inject: [ENV],
      useFactory: (env: Env) =>
        Instance.of({
          address: env.SPOTLIGHT_INSTANCE_URL,
          port: env.PORT,
          clustered: env.REDIS_URL !== undefined,
        }),
    },
    {
      provide: Leadership,
      inject: [RedisConnection, Instance, LOGGER],
      useFactory: (
        redis: RedisConnection,
        instance: Instance,
        logger: LoggerPort,
      ) => new Leadership(redis.client, instance, logger),
    },
    { provide: APP_GUARD, useClass: RateLimitGuard },
    { provide: APP_GUARD, useClass: AdminGuard },
    { provide: APP_FILTER, useClass: UnexpectedErrorFilter },
    { provide: APP_FILTER, useClass: InternalErrorFilter },
    { provide: APP_FILTER, useClass: ApplicationErrorFilter },
    AccessRechecks,
    CollabServer,
    OutboundCalls,
    {
      provide: DEPLOYMENT_HOSTS,
      inject: [ENV],
      useFactory: (env: Env) =>
        HostAllowList.listed(env.SPOTLIGHT_OUTBOUND_ALLOWED_HOSTS),
    },
    { provide: HostResolution, useFactory: () => new HostResolution() },
    {
      provide: OutboundResolution,
      inject: [HostResolution],
      useFactory: (resolution: HostResolution) =>
        new OutboundResolution(resolution),
    },
    {
      provide: OutboundGuard,
      inject: [DEPLOYMENT_HOSTS, ENV, HostResolution],
      useFactory: (
        hosts: HostAllowList,
        env: Env,
        resolution: HostResolution,
      ) =>
        new OutboundGuard(
          hosts,
          env.SPOTLIGHT_OUTBOUND_ALLOW_LOOPBACK,
          resolution,
        ),
    },
    ExpressionFailures,
    OutboxGauges,
    ReadinessGauges,
    TelemetryShutdown,
    ReadinessChecks,
    {
      provide: PostgresReadiness,
      inject: [ReadinessChecks, ENV],
      useFactory: (checks: ReadinessChecks, env: Env) => {
        const postgres = new PostgresReadiness(env.DATABASE_URL);
        checks.register(postgres);
        return postgres;
      },
    },
    DrizzleContext,
    DrizzleReading,
    { provide: TRANSACTION, useExisting: DrizzleContext },
    CauseCarrier,
    {
      provide: PayloadTypes,
      useFactory: () => {
        const types = new PayloadTypes();
        types.register('shared-kernel', SHARED_KERNEL_PAYLOAD_TYPES);
        return types;
      },
    },
    EventSubscribers,
    IntegrationEventMappers,
    EventProjections,
    ChangeNotices,
    {
      provide: LIVE_FEED,
      inject: [RedisConnection, LOGGER],
      useFactory: (redis: RedisConnection, logger: LoggerPort) => {
        const pubSub = redis.pubSub();

        return pubSub
          ? new RedisLiveFeed(pubSub.client, pubSub.subscriber, logger)
          : new InMemoryLiveFeed();
      },
    },
    WorkSignalMappers,
    WorkSignalling,
    {
      provide: WORK_SIGNALS,
      inject: [RedisConnection, LOGGER, TELEMETRY],
      useFactory: (
        redis: RedisConnection,
        logger: LoggerPort,
        telemetry: TelemetryPort,
      ) => {
        const pubSub = redis.pubSub();

        return pubSub
          ? new RedisWorkSignals(
              pubSub.client,
              pubSub.subscriber,
              logger,
              telemetry,
            )
          : new InMemoryWorkSignals();
      },
    },
    { provide: LIVE_NOTICE_LOG, useClass: DrizzleLiveNoticeLog },
    LiveNoticeRetentionWorker,
    LeftNoticesWorker,
    LiveNotices,
    { provide: LIVE_RANDOM, useValue: Math.random },
    LiveStreams,
    EventOutbox,
    ApiConventions,
    ForbiddenActs,
    { provide: DOMAIN_EVENT_DISPATCHER, useExisting: EventOutbox },
    EventDelivery,
    EventDeliveryWorker,
    {
      provide: OutboxRetention,
      inject: [DrizzleContext, CLOCK, EventSubscribers],
      useFactory: (
        context: DrizzleContext,
        clock: ClockPort,
        subscribers: EventSubscribers,
      ) => new OutboxRetention(context, clock, subscribers),
    },
    OutboxRetentionWorker,
    {
      provide: EVENT_WEBHOOK_REGISTRATION,
      inject: [ENV, OutboundGuard, CLOCK, EventSubscribers],
      useFactory: (
        env: Env,
        guard: OutboundGuard,
        clock: ClockPort,
        subscribers: EventSubscribers,
      ) => {
        if (
          nonEmpty(env.SPOTLIGHT_EVENT_WEBHOOK_URL) &&
          nonEmpty(env.SPOTLIGHT_EVENT_WEBHOOK_SECRET)
        ) {
          const webhook = new EventWebhook(
            {
              url: env.SPOTLIGHT_EVENT_WEBHOOK_URL,
              secret: SigningSecret.of(env.SPOTLIGHT_EVENT_WEBHOOK_SECRET),
            },
            guard,
            clock,
          );

          subscribers.registerSink(
            eventWebhookSink(webhook, env.SPOTLIGHT_EVENT_WEBHOOK_KINDS),
          );
        }

        return true;
      },
    },
    { provide: ID_GENERATOR, useClass: CryptoIdGenerator },
    { provide: CLOCK, useClass: SystemClock },
    { provide: WALL_CLOCK, useClass: SystemClock },
    { provide: ERROR_REPORTS, useClass: SentryErrorReports },
    { provide: OUTAGES, useClass: DrizzleOutages },
    {
      provide: ENTRIES_APART,
      inject: [OUTAGES, CLOCK, LOGGER, ERROR_REPORTS],
      useFactory: (
        outages: OutagesPort,
        clock: ClockPort,
        logger: LoggerPort,
        reports: ErrorReportsPort,
      ) => new EntriesApartOf(outages, clock, logger, reports),
    },
    { provide: TELEMETRY, useClass: OtelTelemetry },
    { provide: EXPRESSION_ENGINE, useClass: CelExpressionEngine },
    RandomTokenIssuer,
    { provide: TOKEN_ISSUER, useClass: RandomTokenIssuer },
    { provide: IDEMPOTENT_CREATES, useClass: DrizzleIdempotentCreates },
    { provide: IDEMPOTENT_LOOKUPS, useExisting: IDEMPOTENT_CREATES },
    DrizzleEffects,
    { provide: EFFECTS, useExisting: DrizzleEffects },
    EffectRetentionWorker,
    AsyncLocalEffectScope,
    { provide: EFFECT_SCOPE, useExisting: AsyncLocalEffectScope },
    {
      provide: WORKLOAD_TOKENS,
      inject: [LOGGER, OutboundGuard],
      useFactory: (logger: LoggerPort, guard: OutboundGuard) =>
        new JoseWorkloadTokens(logger, guard.fetch, (url) => guard.check(url)),
    },
  ],
  exports: [
    DEPLOYMENT_HOSTS,
    HostResolution,
    OutboundGuard,
    RedisConnection,
    Instance,
    Leadership,
    AccessRechecks,
    CollabServer,
    ERROR_REPORTS,
    OUTAGES,
    ENTRIES_APART,
    TELEMETRY,
    ReadinessChecks,
    ConfigModule,
    LoggingModule,
    DrizzleModule,
    CqrsModule,
    DrizzleContext,
    DrizzleReading,
    TRANSACTION,
    CauseCarrier,
    PayloadTypes,
    EventSubscribers,
    IntegrationEventMappers,
    EventProjections,
    ChangeNotices,
    LIVE_FEED,
    LIVE_NOTICE_LOG,
    WorkSignalMappers,
    WORK_SIGNALS,
    LIVE_RANDOM,
    LiveStreams,
    EventOutbox,
    ApiConventions,
    ForbiddenActs,
    DOMAIN_EVENT_DISPATCHER,
    EventDelivery,
    ID_GENERATOR,
    CLOCK,
    WALL_CLOCK,
    EXPRESSION_ENGINE,
    RandomTokenIssuer,
    TOKEN_ISSUER,
    IDEMPOTENT_CREATES,
    IDEMPOTENT_LOOKUPS,
    EFFECTS,
    EFFECT_SCOPE,
    WORKLOAD_TOKENS,
  ],
})
export class PlatformModule {}
