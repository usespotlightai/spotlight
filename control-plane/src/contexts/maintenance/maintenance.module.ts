import { ChangeReviewModule } from '@change-review/change-review.module';
import { GitHubModule } from '@github/github.module';
import { IdentityModule } from '@identity/identity.module';
import { InsightsModule } from '@insights/insights.module';
import { LinesModule } from '@lines/lines.module';
import {
  MAINTENANCE_CONTROLLERS,
  MAINTENANCE_PROVIDERS,
} from '@maintenance/maintenance.wiring';
import { MemoryModule } from '@memory/memory.module';
import { Module } from '@nestjs/common';
import { ReplaysModule } from '@replays/replays.module';
import { WorkModule } from '@work/work.module';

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
  providers: [...MAINTENANCE_PROVIDERS],
})
export class MaintenanceModule {}
