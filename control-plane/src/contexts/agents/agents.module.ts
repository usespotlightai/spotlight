import { AGENTS_CONTROLLERS, AGENTS_PROVIDERS } from '@agents/agents.wiring';
import { AGENT_RECORDS } from '@agents/application/ports/agent-records.port';
import { AGENTS } from '@agents/application/ports/agents.port';
import { IdentityModule } from '@identity/identity.module';
import { LinesModule } from '@lines/lines.module';
import { Module } from '@nestjs/common';
import { RunnersModule } from '@runners/runners.module';
import { RunsModule } from '@runs/runs.module';

@Module({
  imports: [IdentityModule, LinesModule, RunnersModule, RunsModule],
  controllers: [...AGENTS_CONTROLLERS],
  providers: [...AGENTS_PROVIDERS],
  exports: [AGENTS, AGENT_RECORDS],
})
export class AgentsModule {}
