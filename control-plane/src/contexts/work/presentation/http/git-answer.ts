import type { Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

import {
  GIT_SERVICES,
  type GitAnswerDto,
  type GitService,
} from '@work/application/dto/git-call.dto';

export const isGitService = (value: string): value is GitService =>
  GIT_SERVICES.some((each) => each === value);

export interface GitIncoming extends AsyncIterable<Uint8Array> {
  headers: Record<string, string | string[] | undefined>;
}

export interface GitOutgoing extends Writable {
  status(code: number): GitOutgoing;
  setHeader(name: string, value: string): void;
}

const readerLeft = (error: unknown): boolean =>
  error instanceof Error &&
  'code' in error &&
  error.code === 'ERR_STREAM_PREMATURE_CLOSE';

export const writeGitAnswer = async (
  answered: GitAnswerDto,
  response: GitOutgoing,
): Promise<void> => {
  response.status(answered.status);
  for (const [name, value] of Object.entries(answered.headers)) {
    response.setHeader(name, value);
  }

  if (!answered.body) {
    response.end();
    return;
  }

  // A pack can be larger than the memory, so no more of it is taken than its reader takes.
  try {
    await pipeline(answered.body, response);
  } catch (error) {
    if (!readerLeft(error)) {
      throw error;
    }
  }
};
