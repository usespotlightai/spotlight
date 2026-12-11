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

export interface GitOutgoing {
  status(code: number): GitOutgoing;
  setHeader(name: string, value: string): void;
  write(chunk: Uint8Array): boolean;
  end(): void;
}

export const writeGitAnswer = async (
  answered: GitAnswerDto,
  response: GitOutgoing,
): Promise<void> => {
  response.status(answered.status);
  for (const [name, value] of Object.entries(answered.headers)) {
    response.setHeader(name, value);
  }

  if (answered.body) {
    for await (const chunk of answered.body) {
      response.write(chunk);
    }
  }

  response.end();
};
