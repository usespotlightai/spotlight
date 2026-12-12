import { ConfigurationModule } from '@configuration/configuration.module';
import { GitHubModule } from '@github/github.module';
import { IdentityModule } from '@identity/identity.module';
import { CONFIG_CHANGE_VERDICTS } from '@insights/application/ports/config-change-verdicts.port';
import { LINE_HAND_OFFS } from '@insights/application/ports/line-hand-offs.port';
import { LINE_RUN_SPEND } from '@insights/application/ports/line-run-spend.port';
import { RUN_ACCEPTANCE } from '@insights/application/ports/run-acceptance.port';
import { RUN_FACTS_REFRESH } from '@insights/application/ports/run-facts-refresh.port';
import { SETTLED_RUNS } from '@insights/application/ports/settled-runs.port';
import { STATION_CONFIG_RUNS } from '@insights/application/ports/station-config-runs.port';
import { STATION_RUN_COUNTS } from '@insights/application/ports/station-run-counts.port';
import { STATION_RUN_USAGE } from '@insights/application/ports/station-run-usage.port';
import { STATION_WINDOW_RUNS } from '@insights/application/ports/station-window-runs.port';
import {
  CONFIG_CHANGE_OUTCOME_CONTROLLERS,
  CONFIG_CHANGE_OUTCOME_PROVIDERS,
} from '@insights/insights.config-change-outcomes.wiring';
import {
  INSIGHTS_CONTROLLERS,
  INSIGHTS_PROVIDERS,
} from '@insights/insights.wiring';
import { LinesModule } from '@lines/lines.module';
import { MemoryModule } from '@memory/memory.module';
import { Module } from '@nestjs/common';
import { contextBindings } from '@platform/bindings/context-bindings';
import { RunsModule } from '@runs/runs.module';
import { RUN_RESULTS } from '@work/application/ports/run-results.port';
import { WorkModule } from '@work/work.module';

const BINDINGS = contextBindings([RUN_RESULTS]);

@Module({
  imports: [
    IdentityModule,
    GitHubModule,
    LinesModule,
    WorkModule,
    MemoryModule,
    ConfigurationModule,
    RunsModule,
  ],
  controllers: [...INSIGHTS_CONTROLLERS, ...CONFIG_CHANGE_OUTCOME_CONTROLLERS],
  providers: [
    ...INSIGHTS_PROVIDERS,
    ...CONFIG_CHANGE_OUTCOME_PROVIDERS,
    ...BINDINGS.exposed,
  ],
  exports: [
    CONFIG_CHANGE_VERDICTS,
    RUN_ACCEPTANCE,
    SETTLED_RUNS,
    STATION_RUN_COUNTS,
    STATION_CONFIG_RUNS,
    LINE_RUN_SPEND,
    STATION_RUN_USAGE,
    STATION_WINDOW_RUNS,
    LINE_HAND_OFFS,
    RUN_FACTS_REFRESH,
    ...BINDINGS.exposedTokens,
  ],
})
export class InsightsModule {}

@Module({
  imports: [InsightsModule],
  providers: [...BINDINGS.bound],
  exports: [...BINDINGS.tokens],
})
export class InsightsBindingsModule {}
