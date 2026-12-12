import { ChangeReviewModule } from '@change-review/change-review.module';
import { GitHubModule } from '@github/github.module';
import { IdentityModule } from '@identity/identity.module';
import { RUN_ENDING_CAUSES } from '@insights/application/ports/run-endings.port';
import { SEND_BACK_CAUSES } from '@insights/application/ports/send-back-causes.port';
import { InsightsModule } from '@insights/insights.module';
import { LinesModule } from '@lines/lines.module';
import {
  MAINTENANCE_CONTROLLERS,
  MAINTENANCE_PROVIDERS,
} from '@maintenance/maintenance.wiring';
import { MemoryModule } from '@memory/memory.module';
import { Module } from '@nestjs/common';
import { contextBindings } from '@platform/bindings/context-bindings';
import { CANARY_PATTERNS } from '@replays/application/ports/canary-patterns.port';
import { CORRECTED_RUNS } from '@replays/application/ports/corrected-runs.port';
import { PATTERN_AIMS } from '@replays/application/ports/pattern-aims.port';
import { PATTERN_SIGNALS } from '@replays/application/ports/pattern-signals.port';
import { SEARCH_ASK_TITLES } from '@replays/application/ports/search-ask-titles.port';
import { SEARCH_LESSONS } from '@replays/application/ports/search-lessons.port';
import { STATION_THEMES } from '@replays/application/ports/station-themes.port';
import { ReplaysModule } from '@replays/replays.module';
import { WorkModule } from '@work/work.module';

const BINDINGS = contextBindings([
  PATTERN_SIGNALS,
  CANARY_PATTERNS,
  CORRECTED_RUNS,
  SEARCH_LESSONS,
  STATION_THEMES,
  SEARCH_ASK_TITLES,
  PATTERN_AIMS,
  SEND_BACK_CAUSES,
  RUN_ENDING_CAUSES,
]);

@Module({
  imports: [
    IdentityModule,
    GitHubModule,
    LinesModule,
    WorkModule,
    MemoryModule,
    InsightsModule,
    ReplaysModule,
    ChangeReviewModule,
  ],
  controllers: [...MAINTENANCE_CONTROLLERS],
  providers: [...MAINTENANCE_PROVIDERS, ...BINDINGS.exposed],
  exports: [...BINDINGS.exposedTokens],
})
export class MaintenanceModule {}

@Module({
  imports: [MaintenanceModule],
  providers: [...BINDINGS.bound],
  exports: [...BINDINGS.tokens],
})
export class MaintenanceBindingsModule {}
