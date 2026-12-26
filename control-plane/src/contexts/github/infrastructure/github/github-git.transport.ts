import { addAbortSignal, Readable } from 'node:stream';

import { GitHubUnansweredError } from '@github/application/errors/github-unanswered.error';
import {
  REPOSITORY_ACCESS,
  type RepositoryAccessPort,
} from '@github/application/ports/repository-access.port';
import type {
  GitAnswer,
  GitCall,
  RepositoryGitPort,
} from '@github/application/ports/repository-git.port';
import { Inject, Injectable } from '@nestjs/common';
import {
  LOGGER,
  type LoggerPort,
} from '@shared-kernel/application/ports/logger.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

// How long a call can stand still: until GitHub answers, and then between two parts of the answer. A large pack can take a slow reader longer than this in all.
const STILL_MS = 600_000;

// Never forward the caller's own authorization upstream.
const FORWARDED = [
  'content-type',
  'content-encoding',
  'accept',
  'accept-encoding',
  'git-protocol',
  'user-agent',
];

const ANSWERED = ['content-type', 'content-encoding', 'cache-control'];

const carried = (
  headers: GitCall['headers'],
  wanted: readonly string[],
): Record<string, string> => {
  const taken: Record<string, string> = {};

  for (const name of wanted) {
    const value = headers[name];
    if (typeof value === 'string') {
      taken[name] = value;
    }
  }

  return taken;
};

async function* goingOn(
  body: AsyncIterable<Uint8Array>,
  still: NodeJS.Timeout,
): AsyncGenerator<Uint8Array> {
  try {
    for await (const part of body) {
      still.refresh();
      yield part;
    }
  } finally {
    clearTimeout(still);
  }
}

const reasonOf = (error: unknown): string => {
  const cause =
    typeof error === 'object' && error !== null && 'cause' in error
      ? (error.cause ?? error)
      : error;

  return cause instanceof Error ? cause.message : String(cause);
};

@Injectable()
export class GitHubGitTransport implements RepositoryGitPort {
  constructor(
    @Inject(REPOSITORY_ACCESS)
    private readonly access: RepositoryAccessPort,
    @Inject(LOGGER)
    private readonly logger: LoggerPort,
  ) {}

  async call(
    workspaceId: WorkspaceId,
    repository: Repository,
    call: GitCall,
  ): Promise<GitAnswer> {
    const credential = await this.access.credential(workspaceId);
    const upstream = `${repository.url}.git${call.path}${call.search}`;

    const stopping = new AbortController();
    const still = setTimeout(() => {
      stopping.abort(new DOMException('The call stood still', 'TimeoutError'));
    }, STILL_MS);
    still.unref();

    const response = await fetch(upstream, {
      signal: stopping.signal,
      method: call.method,
      headers: {
        ...carried(call.headers, FORWARDED),
        authorization: `Basic ${Buffer.from(
          `${credential.username}:${credential.password}`,
        ).toString('base64')}`,
      },
      // Stream the body because packfiles can be very large. Node must have duplex: 'half' to stream.
      ...(call.body
        ? {
            // oxlint-disable-next-line typescript/no-unsafe-type-assertion
            body: Readable.toWeb(
              Readable.from(call.body),
            ) as unknown as BodyInit,
            duplex: 'half',
          }
        : {}),
      redirect: 'manual',
    }).catch((error: unknown) => {
      clearTimeout(still);
      this.logger.warn(
        {
          repository: repository.value,
          path: call.path,
          reason: reasonOf(error),
        },
        'GitHub sent no answer to a git call',
      );
      throw new GitHubUnansweredError(`${call.method} ${call.path}`, error);
    });

    const answered: Record<string, string> = {};
    for (const name of ANSWERED) {
      const value = response.headers.get(name);
      if (nonEmpty(value)) {
        answered[name] = value;
      }
    }

    if (!response.body) {
      clearTimeout(still);
      return { status: response.status, headers: answered, body: null };
    }

    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    const body = Readable.fromWeb(response.body as never);

    return {
      status: response.status,
      headers: answered,
      body: addAbortSignal(
        stopping.signal,
        Readable.from(goingOn(body, still), { highWaterMark: 1 }),
      ),
    };
  }
}
