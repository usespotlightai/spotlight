import type { TeamDirectoryPort } from '@identity/application/ports/team-directory.port';
import type {
  DefinedIntegration,
  DefinedIntegrationsPort,
  TeamDefinedIntegrations,
} from '@integrations/application/ports/defined-integrations.port';
import type { DeliveryReactionsPort } from '@integrations/application/ports/delivery-reactions.port';
import type {
  IntegrationRuntimePort,
  PollResult,
} from '@integrations/application/ports/integration-runtime.port';
import type { LookupCallsPort } from '@integrations/application/ports/lookup-calls.port';
import type { CallAuthResolver } from '@integrations/application/services/call-auth-resolver.service';
import type { PollCursor } from '@integrations/domain/aggregates/poll-cursor.aggregate';
import { PollCursorVersionConflictError } from '@integrations/domain/exceptions/poll-cursor-version-conflict.error';
import type { PollCursorRepository } from '@integrations/domain/repositories/poll-cursor.repository';
import type { Integration } from '@integrations/domain/value-objects/integration.vo';
import type { Poll } from '@integrations/domain/value-objects/poll.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type {
  EntriesApart,
  EntriesApartOf,
} from '@shared-kernel/application/services/entries-apart';
import { OncePer } from '@shared-kernel/application/services/once-per';
import { sideBySide } from '@shared-kernel/application/services/side-by-side';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

const SKIPPED_FOR_MS = 10 * 60_000;

// A cron or an interval may be a minute, so one that fails is not left out for long.
const LONGEST_REST_MS = 5 * 60_000;

// One team at a service that takes long to answer holds up no other.
const TEAMS_AT_ONCE = { inAll: 8, each: 1 };

export class ProcessDuePolls {
  readonly #entries: EntriesApart;

  readonly #skipped = new OncePer(SKIPPED_FOR_MS);

  constructor(
    private readonly defined: DefinedIntegrationsPort,
    private readonly runtime: IntegrationRuntimePort,
    private readonly teams: TeamDirectoryPort,
    private readonly callAuthResolver: CallAuthResolver,
    private readonly cursors: PollCursorRepository,
    private readonly reactions: DeliveryReactionsPort,
    private readonly lookups: LookupCallsPort,
    private readonly clock: ClockPort,
    private readonly log: LoggerPort,
    apart: EntriesApartOf,
  ) {
    this.#entries = apart.job('Polls', { longestMs: LONGEST_REST_MS });
  }

  async processDue(): Promise<void> {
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
      const { poll } = integration;

      if (poll) {
        await this.#entries.work(
          {
            key: `${teamId.value} ${integration.key.value}`,
            named: { team: teamId.value, integration: integration.key.value },
          },
          () => this.one(teamId, integrations, integration, poll, now),
        );
      }
    }
  }

  private async one(
    teamId: TeamId,
    definitions: readonly DefinedIntegration[],
    integration: Integration,
    poll: Poll,
    now: Date,
  ): Promise<void> {
    const integrationKey = integration.key.value;
    const cursor = await this.cursors.of(teamId, integration.key);

    if (!cursor.isDue(poll, now)) {
      return;
    }

    const team = await this.teams.find(teamId);

    if (!team) {
      if (this.#skipped.due(`${teamId.value}\n${integrationKey}`, now)) {
        this.log.warn(
          {
            teamId: teamId.value,
            integration: integrationKey,
            reason: 'team-not-found',
          },
          'Skipped a poll',
        );
      }
      return;
    }

    const held = await this.claimed(cursor, poll, now);

    if (!held) {
      return;
    }

    const polled = await this.asked(teamId, definitions, integration, held);

    if (!polled) {
      return;
    }

    if (polled.kind === 'failed') {
      this.log.warn(
        {
          team: teamId.value,
          integration: integrationKey,
          error: polled.error,
        },
        'A service answered a poll with an error',
      );
      return;
    }

    const failure = await this.reactions.react(
      team.workspaceId,
      teamId,
      polled.happenings,
      held.happeningsKeyFor(polled.cursor),
    );

    if (failure) {
      this.log.warn(
        {
          team: teamId.value,
          integration: integrationKey,
          transient: failure.transient,
          error: failure.reason,
        },
        'Work could not react to what a poll found',
      );
      return;
    }

    if (polled.unanswered.length > 0) {
      this.log.warn(
        {
          team: teamId.value,
          integration: integrationKey,
          expressions: polled.unanswered,
        },
        'Expressions of a poll had no answer, so what they read is missing',
      );
    }

    for (const { later, ...notRead } of polled.notRead) {
      this.log.warn(
        { team: teamId.value, integration: integrationKey, ...notRead },
        later
          ? 'A poll did not read all of an event, so the next poll reads the rest'
          : 'A poll gave up on an event, so what it would have raised is missing',
      );
    }

    if (polled.unread === 0 && !polled.cursorUnanswered) {
      await this.saved(held.advancedTo(polled.cursor));
      return;
    }

    if (polled.unread > 0) {
      this.log.warn(
        {
          team: teamId.value,
          integration: integrationKey,
          unread: polled.unread,
        },
        'A poll reached its limit of lookup calls or of time, so the next poll reads its other events',
      );
    }

    await this.saved(held.keptWith(polled.handled));
  }

  // Null when it could not be asked at all, which the log then says.
  private async asked(
    teamId: TeamId,
    definitions: readonly DefinedIntegration[],
    integration: Integration,
    held: PollCursor,
  ): Promise<PollResult | null> {
    const callAuth = await this.callAuthResolver.of(teamId, integration);

    try {
      return await this.runtime.poll(
        definitions,
        integration,
        held.cursor,
        new Set(held.handled),
        callAuth,
        this.lookups.forRead(teamId),
      );
    } catch (error) {
      this.log.warn(
        { err: error, team: teamId.value, integration: integration.key.value },
        'Polling a service',
      );
      return null;
    }
  }

  private async claimed(
    cursor: PollCursor,
    poll: Poll,
    now: Date,
  ): Promise<PollCursor | null> {
    try {
      await this.cursors.save(cursor.claimed(poll, now));
    } catch (error) {
      if (error instanceof PollCursorVersionConflictError) {
        return null;
      }

      throw error;
    }

    const held = await this.cursors.of(cursor.teamId, cursor.integration);

    return held.polledAt?.getTime() === now.getTime() ? held : null;
  }

  private async saved(held: PollCursor): Promise<void> {
    try {
      await this.cursors.save(held);
    } catch (error) {
      if (!(error instanceof PollCursorVersionConflictError)) {
        throw error;
      }

      this.log.warn(
        { team: held.teamId.value, integration: held.integration.value },
        'A later poll got the turn before this one stored its cursor',
      );
    }
  }
}
