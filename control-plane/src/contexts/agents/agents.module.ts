import {
  AGENTS_WORK_CONTROLLERS,
  AGENTS_WORK_PROVIDERS,
} from '@agents/agents-work.wiring';
import { AGENTS_CONTROLLERS, AGENTS_PROVIDERS } from '@agents/agents.wiring';
import { AGENT_RECORDS } from '@agents/application/ports/agent-records.port';
import { AGENT_SPENDING } from '@agents/application/ports/agent-spending.port';
import { AGENTS } from '@agents/application/ports/agents.port';
import { HAPPENINGS } from '@agents/application/ports/happenings.port';
import { NOTEBOOKS } from '@agents/application/ports/notebooks.port';
import { ROUTINES } from '@agents/application/ports/routines.port';
import { WAKE_UPS } from '@agents/application/ports/wake-ups.port';
import { IdentityModule } from '@identity/identity.module';
import { LinesModule } from '@lines/lines.module';
import { Module } from '@nestjs/common';
import { RunnersModule } from '@runners/runners.module';
import { RunsModule } from '@runs/runs.module';

@Module({
  imports: [IdentityModule, LinesModule, RunnersModule, RunsModule],
  controllers: [...AGENTS_CONTROLLERS, ...AGENTS_WORK_CONTROLLERS],
  providers: [...AGENTS_PROVIDERS, ...AGENTS_WORK_PROVIDERS],
  exports: [
    AGENTS,
    AGENT_RECORDS,
    AGENT_SPENDING,
    HAPPENINGS,
    NOTEBOOKS,
    ROUTINES,
    WAKE_UPS,
  ],
})
export class AgentsModule {}
