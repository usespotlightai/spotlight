import { ChangeReviewModule } from '@change-review/change-review.module';
import { ConfigurationModule } from '@configuration/configuration.module';
import { GitHubModule } from '@github/github.module';
import { IdentityModule } from '@identity/identity.module';
import { JUDGE_CHANGES } from '@insights/application/ports/judge-changes.port';
import { STATION_CONFIG_PULL_REQUESTS } from '@insights/application/ports/station-config-pull-requests.port';
import { InsightsModule } from '@insights/insights.module';
import { CANARY_TERMS } from '@lines/application/ports/canary-terms.port';
import { LinesModule } from '@lines/lines.module';
import { Module } from '@nestjs/common';
import { contextBindings } from '@platform/bindings/context-bindings';
import { CALIBRATION_REREADS } from '@replays/application/ports/calibration-rereads.port';
import { CONFIG_REVERTS } from '@replays/application/ports/config-reverts.port';
import { SEARCH_OUTCOMES } from '@replays/application/ports/search-outcomes.port';
import { STATION_SEARCH_REQUESTS } from '@replays/application/ports/station-search-requests.port';
import {
  CANARY_CONTROLLERS,
  CANARY_PROVIDERS,
} from '@replays/replays.canary.wiring';
import {
  REPLAYS_CONTROLLERS,
  REPLAYS_PROVIDERS,
} from '@replays/replays.wiring';
import { RunnersModule } from '@runners/runners.module';
import { RunsModule } from '@runs/runs.module';
import { SecretsModule } from '@secrets/secrets.module';
import { TRIAL_PLANNED_MEMORIES } from '@work/application/ports/trial-planned-memories.port';
import { WorkModule } from '@work/work.module';

const BINDINGS = contextBindings([
  CANARY_TERMS,
  STATION_CONFIG_PULL_REQUESTS,
  TRIAL_PLANNED_MEMORIES,
  JUDGE_CHANGES,
]);

@Module({
  imports: [
    IdentityModule,
    GitHubModule,
    LinesModule,
    RunnersModule,
    RunsModule,
    WorkModule,
    ChangeReviewModule,
    InsightsModule,
    ConfigurationModule,
    SecretsModule,
  ],
  controllers: [...REPLAYS_CONTROLLERS, ...CANARY_CONTROLLERS],
  providers: [...REPLAYS_PROVIDERS, ...CANARY_PROVIDERS, ...BINDINGS.exposed],
  exports: [
    CONFIG_REVERTS,
    STATION_SEARCH_REQUESTS,
    CALIBRATION_REREADS,
    SEARCH_OUTCOMES,
    ...BINDINGS.exposedTokens,
  ],
})
export class ReplaysModule {}

@Module({
  imports: [ReplaysModule],
  providers: [...BINDINGS.bound],
  exports: [...BINDINGS.tokens],
})
export class ReplaysBindingsModule {}
