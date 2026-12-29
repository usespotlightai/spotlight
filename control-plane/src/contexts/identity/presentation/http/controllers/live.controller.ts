import {
  SESSION_READER,
  type SessionReaderPort,
} from '@identity/application/ports/session-reader.port';
import { WatchedWorkspacesQuery } from '@identity/application/queries/watched-workspaces.query';
import {
  Controller,
  Headers,
  Inject,
  type MessageEvent,
  Query,
  Sse,
} from '@nestjs/common';
import { QueryBus } from '@nestjs/cqrs';
import {
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiQuery,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { AccessRechecks } from '@platform/access/access-rechecks';
import { whileAllowed } from '@platform/access/while-allowed';
import type { AuthenticatedUser } from '@platform/http/authenticated-user';
import { CurrentUser } from '@platform/http/decorators/current-user.decorator';
import { stillSignedIn } from '@platform/http/person-of-request';
import type { RequestHeaders } from '@platform/http/request-headers';
import { personChannel, workspaceChannel } from '@platform/live/live-feed.port';
import { sinceOf } from '@platform/live/live-replay';
import {
  KEEPALIVE_MS,
  LIVE_RANDOM,
  LiveStreams,
} from '@platform/live/live-streams';
import type { Observable } from 'rxjs';

const RECHECK_MS = 2 * KEEPALIVE_MS;

@ApiTags('live')
@ApiUnauthorizedResponse({ description: 'No valid session' })
@Controller('me')
export class LiveController {
  constructor(
    private readonly queryBus: QueryBus,
    private readonly streams: LiveStreams,
    @Inject(SESSION_READER) private readonly sessions: SessionReaderPort,
    private readonly rechecks: AccessRechecks,
    @Inject(LIVE_RANDOM) private readonly random: () => number,
  ) {}

  @Sse('live')
  @ApiOperation({
    operationId: 'watchLive',
    summary: 'Watch for changes in your workspaces and messages sent to you',
    description:
      'Sends "changed" with a topic, ids, a channel and a sequence for each change in a workspace you may view, and each message other parts of Spotlight send to you, with its own event name. Sequences on one channel go up by one with no gaps. The same change can come more than once: pass over a sequence that you already applied. Give "since" as `<channel>@<sequence>` for each channel you applied, and the stream first sends again the changes you missed, then "ready". "ready" has "heads", the last sequence of each channel, and "complete", which is false if some missed changes could not be sent again: then fetch everything again. A gap in the sequences of one channel means a change was lost: open a new stream with "since". "changed" with the topic "workspaces" means you joined a workspace: open a new stream to watch it. "resync" means some changes were not sent: open a new stream with "since". After about 10 minutes the server sends "reopen", then closes the stream 15 seconds later: open a new stream before it closes. The stream ends when you are no longer signed in or lose access to a workspace it watches: open a new one.',
  })
  @ApiQuery({
    name: 'since',
    required: false,
    isArray: true,
    type: String,
    description:
      'The last sequence you applied on one channel, as `<channel>@<sequence>`, for example `workspace:<id>@42`',
  })
  @ApiProduces('text/event-stream')
  @ApiOkResponse({ description: 'Server-sent events' })
  async watch(
    @CurrentUser() user: AuthenticatedUser,
    @Headers() headers: RequestHeaders,
    @Query('since') since?: string | string[],
  ): Promise<Observable<MessageEvent>> {
    const workspaces = await this.workspacesOf(user.id);

    const channels = [
      personChannel(user.id),
      ...workspaces.map(workspaceChannel),
    ];

    // A person who lost one of the workspaces opens a new stream, which watches the others.
    const access = this.rechecks.whileOpen([
      stillSignedIn(headers, user.id, this.sessions),
      {
        key: `live ${user.id} ${workspaces.join(' ')}`,
        otherwise: 'refused',
        ask: async () => {
          const now = new Set(await this.workspacesOf(user.id));

          return workspaces.every((each) => now.has(each));
        },
      },
    ]);

    return this.streams
      .open(channels, sinceOf([since ?? []].flat(), channels))
      .pipe(whileAllowed(access, RECHECK_MS, this.random() * RECHECK_MS));
  }

  private workspacesOf(personId: string): Promise<readonly string[]> {
    return this.queryBus.execute<WatchedWorkspacesQuery, readonly string[]>(
      new WatchedWorkspacesQuery(personId),
    );
  }
}
