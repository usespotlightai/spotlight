import type { ConnectionRefresh } from '@integrations/application/services/connection-refresh.service';
import { IntegrationConnection } from '@integrations/domain/aggregates/integration-connection.aggregate';
import type {
  ExpiringConnection,
  IntegrationConnectionRepository,
} from '@integrations/domain/repositories/integration-connection.repository';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type {
  EntriesApart,
  EntriesApartOf,
} from '@shared-kernel/application/services/entries-apart';
import { OncePer } from '@shared-kernel/application/services/once-per';
import { sideBySide } from '@shared-kernel/application/services/side-by-side';

// Teams refreshed at a time, in all and of one workspace. A team's own connections are refreshed one after the other.
const TEAMS_AT_ONCE = { inAll: 10, each: 3 };

// How long a team is refreshed for in one pass. A provider may take 15 seconds not to answer, and the next pass waits for this one.
const TEAM_FOR_MS = 30_000;

// No team is begun later than this in a pass, as many silent providers would else hold back the next pass, and with it the connections of others. Those left begin the next one.
const PASS_BEGINS_FOR_MS = 45_000;

// The longest a connection rests. Its token is refreshed only minutes ahead of its end.
const LONGEST_REST_MS = 5 * 60_000;

// So long before its token expires, a connection is tried once more, however long it was to rest.
const LAST_TRY_AHEAD_MS = 2 * 60_000;

// How often the log names a connection without a usable client. Every pass meets it until the operator changes the client.
const NO_CLIENT_LOGGED_EVERY_MS = 60 * 60_000;

const keyOf = (place: ExpiringConnection): string =>
  [place.teamId.value, place.integration.value, place.owner.key].join(' ');

const byTeam = (
  places: readonly ExpiringConnection[],
): readonly (readonly [ExpiringConnection, ...ExpiringConnection[]])[] => {
  const teams = new Map<
    string,
    [ExpiringConnection, ...ExpiringConnection[]]
  >();

  for (const each of places) {
    const team = teams.get(each.teamId.value);

    if (team) {
      team.push(each);
    } else {
      teams.set(each.teamId.value, [each]);
    }
  }

  return [...teams.values()];
};

export class RefreshConnections {
  readonly #entries: EntriesApart;
  readonly #withoutClient = new OncePer(NO_CLIENT_LOGGED_EVERY_MS);

  // The connections that the last pass did not come to, and how many passes in a row did not.
  #passedOver: ReadonlyMap<string, number> = new Map();

  constructor(
    private readonly connections: IntegrationConnectionRepository,
    private readonly connectionRefresh: ConnectionRefresh,
    private readonly clock: ClockPort,
    private readonly log: LoggerPort,
    apart: EntriesApartOf,
  ) {
    this.#entries = apart.job('Refreshing connections', {
      longestMs: LONGEST_REST_MS,
    });
  }

  async refresh(stopping: () => boolean = () => false): Promise<void> {
    const until = this.clock.now().getTime() + PASS_BEGINS_FOR_MS;
    const expiring = await this.connections.expiringBefore(
      IntegrationConnection.refreshHorizon(this.clock.now()),
    );

    const inTurn = this.inTurn(expiring);
    const left = new Map(
      inTurn.map((each) => [keyOf(each), this.passesOver(each) + 1]),
    );

    this.#passedOver = left;

    await sideBySide(
      byTeam(inTurn),
      ([first]) => first.workspaceId.value,
      TEAMS_AT_ONCE,
      async (team) => {
        if (!stopping() && this.clock.now().getTime() < until) {
          await this.refreshedOf(team, stopping, left);
        }
      },
    );
  }

  private passesOver(place: ExpiringConnection): number {
    return this.#passedOver.get(keyOf(place)) ?? 0;
  }

  // Those that waited the most passes come first. Of the others, those whose last try failed come last, as they may wait for their provider again; else what expires first.
  private inTurn(
    expiring: readonly ExpiringConnection[],
  ): readonly ExpiringConnection[] {
    const turn = (each: ExpiringConnection): number =>
      this.#entries.failedLast(keyOf(each)) ? 1 : 0;

    return expiring
      .filter((each) => !this.#entries.rests(keyOf(each)))
      .sort(
        (one, other) =>
          this.passesOver(other) - this.passesOver(one) ||
          turn(one) - turn(other) ||
          (one.expiresAt?.getTime() ?? 0) - (other.expiresAt?.getTime() ?? 0),
      );
  }

  private async refreshedOf(
    team: readonly ExpiringConnection[],
    stopping: () => boolean,
    left: Map<string, number>,
  ): Promise<void> {
    const until = this.clock.now().getTime() + TEAM_FOR_MS;

    for (const place of team) {
      if (stopping() || this.clock.now().getTime() >= until) {
        return;
      }

      left.delete(keyOf(place));
      await this.refreshed(place);
    }
  }

  private async refreshed(place: ExpiringConnection): Promise<void> {
    const about = {
      team: place.teamId.value,
      integration: place.integration.value,
      owner: place.owner.key,
    };
    let read = false;

    await this.#entries.work(
      {
        key: keyOf(place),
        about: {
          workspaceId: place.workspaceId.value,
          teamId: place.teamId.value,
        },
        named: { integration: about.integration, owner: about.owner },
        // Once the connection is read, it is its provider that does not answer.
        expects: () => read,
        ...(place.expiresAt && {
          triedAgainBy: new Date(place.expiresAt.getTime() - LAST_TRY_AHEAD_MS),
        }),
      },
      async () => {
        const connection = await this.connections.of(
          place.teamId,
          place.integration,
          place.owner,
        );

        read = true;

        if (connection) {
          this.told(
            await this.connectionRefresh.ahead(connection),
            about,
            keyOf(place),
          );
        }
      },
    );
  }

  private told(
    result: Awaited<ReturnType<ConnectionRefresh['ahead']>>,
    about: Record<string, string>,
    key: string,
  ): void {
    if (result === 'failed') {
      this.log.warn(about, 'The integration did not refresh a connection');
    }

    if (
      result === 'no-client' &&
      this.#withoutClient.due(key, this.clock.now())
    ) {
      this.log.warn(
        about,
        'Did not refresh a connection without a usable OAuth client',
      );
    }

    if (result === 'other-client') {
      this.log.info(
        about,
        'Did not refresh a connection made through another OAuth client',
      );
    }

    if (result === 'moved-token-url') {
      this.log.info(
        about,
        'Did not refresh a connection whose server names another token address now',
      );
    }
  }
}
