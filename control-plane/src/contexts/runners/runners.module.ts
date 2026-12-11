import { IdentityModule } from '@identity/identity.module';
import { Module } from '@nestjs/common';
import { BASE_BUILDS } from '@runners/application/ports/base-builds.port';
import { EDITOR_LEASES } from '@runners/application/ports/editor-leases.port';
import { HOST_OUTAGES } from '@runners/application/ports/host-outages.port';
import { IDLE_WORKING_COPIES } from '@runners/application/ports/idle-working-copies.port';
import { INSTALLER_ASSETS } from '@runners/application/ports/installer-assets.port';
import { RUNNER_AUTHENTICATOR } from '@runners/application/ports/runner-authenticator.port';
import { RUNNER_CLAIMANTS } from '@runners/application/ports/runner-claimants.port';
import { RUNNER_CONFIGURATION } from '@runners/application/ports/runner-configuration.port';
import { RUNNER_EGRESS } from '@runners/application/ports/runner-egress.port';
import { RUNNER_LEASES } from '@runners/application/ports/runner-leases.port';
import { RUNNER_POOLS } from '@runners/application/ports/runner-pools.port';
import { RUNNER_READER } from '@runners/application/ports/runner-reader.port';
import { RUNNER_READINESS } from '@runners/application/ports/runner-readiness.port';
import { RUNNERS } from '@runners/application/ports/runners.port';
import { SANDBOX_FORWARDS } from '@runners/application/ports/sandbox-forwards.port';
import { SANDBOX_RETIREMENT } from '@runners/application/ports/sandbox-retirement.port';
import { SANDBOX_SERVERS } from '@runners/application/ports/sandbox-servers.port';
import { SANDBOXES } from '@runners/application/ports/sandboxes.port';
import { WARM_SANDBOXES } from '@runners/application/ports/warm-sandboxes.port';
import { WARM_SLOTS } from '@runners/application/ports/warm-slots.port';
import { WORKING_COPY_STORES } from '@runners/application/ports/working-copy-stores.port';
import { RUNNERS_STARTUP } from '@runners/runners.startup';
import {
  RUNNERS_CONTROLLERS,
  RUNNERS_PROVIDERS,
} from '@runners/runners.wiring';
import { SecretsModule } from '@secrets/secrets.module';

@Module({
  imports: [IdentityModule, SecretsModule],
  controllers: [...RUNNERS_CONTROLLERS],
  providers: [...RUNNERS_PROVIDERS, RUNNERS_STARTUP],
  exports: [
    RUNNER_CLAIMANTS,
    WORKING_COPY_STORES,
    RUNNER_READER,
    RUNNER_READINESS,
    IDLE_WORKING_COPIES,
    INSTALLER_ASSETS,
    RUNNER_CONFIGURATION,
    RUNNER_POOLS,
    RUNNERS,
    RUNNER_LEASES,
    SANDBOXES,
    SANDBOX_RETIREMENT,
    WARM_SANDBOXES,
    BASE_BUILDS,
    WARM_SLOTS,
    EDITOR_LEASES,
    SANDBOX_SERVERS,
    SANDBOX_FORWARDS,
    RUNNER_AUTHENTICATOR,
    RUNNER_EGRESS,
    HOST_OUTAGES,
  ],
})
export class RunnersModule {}
