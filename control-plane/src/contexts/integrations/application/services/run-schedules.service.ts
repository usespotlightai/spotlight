import type {
  DefinedIntegration,
  DefinedIntegrationsPort,
  TeamDefinedIntegrations,
} from '@integrations/application/ports/defined-integrations.port';
import type { IntegrationRuntimePort } from '@integrations/application/ports/integration-runtime.port';
import type { CallAuthResolver } from '@integrations/application/services/call-auth-resolver.service';
import { ScheduleCursorVersionConflictError } from '@integrations/domain/exceptions/schedule-cursor-version-conflict.error';
import type { ScheduleCursorRepository } from '@integrations/domain/repositories/schedule-cursor.repository';
import type { CronCalendar } from '@integrations/domain/services/cron-calendar';
import type { Integration } from '@integrations/domain/value-objects/integration.vo';
import type { Schedule } from '@integrations/domain/value-objects/schedule.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type {
  EntriesApart,
  EntriesApartOf,
} from '@shared-kernel/application/services/entries-apart';
import { sideBySide } from '@shared-kernel/application/services/side-by-side';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

// A cron or an interval may be a minute, so one that fails is not left out for long.
const LONGEST_REST_MS = 5 * 60_000;

// One team at a service that takes long to answer holds up no other.
const TEAMS_AT_ONCE = { inAll: 8, each: 1 };

export class RunSchedules {
  readonly #entries: EntriesApart;

  constructor(
    private readonly defined: DefinedIntegrationsPort,
    private readonly runtime: IntegrationRuntimePort,
    private readonly callAuthResolver: CallAuthResolver,
    private readonly cursors: ScheduleCursorRepository,
    private readonly calendar: CronCalendar,
    private readonly clock: ClockPort,
    private readonly log: LoggerPort,
    apart: EntriesApartOf,
  ) {
    this.#entries = apart.job('Schedules', { longestMs: LONGEST_REST_MS });
  }

  async runDue(): Promise<void> {
    const now = this.clock.now();

    await sideBySide(
      await this.defined.everywhere(),
      (each) => each.teamId.value,
      TEAMS_AT_ONCE,
      (applied) => this.ofTeam(applied, now),
    );
  }

  private async ofTeam(
    { teamId, integrations }: TeamDefinedIntegrations,
    now: Date,
  ): Promise<void> {
    for (const integration of this.runtime.integrations(integrations)) {
      const { schedule } = integration;

      if (schedule) {
        await this.#entries.work(
          {
            key: `${teamId.value} ${integration.key.value}`,
            named: { team: teamId.value, integration: integration.key.value },
          },
          () => this.one(teamId, integrations, integration, schedule, now),
        );
      }
    }
  }

  private async one(
    teamId: TeamId,
    definitions: readonly DefinedIntegration[],
    integration: Integration,
    schedule: Schedule,
    now: Date,
  ): Promise<void> {
    const cursor = await this.cursors.of(teamId, integration.key);
    const turn = cursor.turn(schedule, now, this.calendar);

    if (turn === 'waits') {
      return;
    }

    // Read before the turn is taken, so that one that cannot be read, as while the database is gone, does not lose it.
    const callAuth =
      turn === 'starts'
        ? null
        : await this.callAuthResolver.of(teamId, integration);

    try {
      await this.cursors.save(cursor.claimed(schedule, now, this.calendar));
    } catch (error) {
      if (error instanceof ScheduleCursorVersionConflictError) {
        return;
      }

      throw error;
    }

    if (!callAuth) {
      return;
    }

    try {
      const acted = await this.runtime.runSchedule(
        definitions,
        integration,
        callAuth,
      );

      if (acted.kind === 'failed') {
        this.log.warn(
          {
            team: teamId.value,
            integration: integration.key.value,
            error: acted.error,
          },
          'A scheduled action failed',
        );
      }
    } catch (error) {
      this.log.warn(
        { err: error, team: teamId.value, integration: integration.key.value },
        'Running a schedule',
      );
    }
  }
}
