import type {
  GitAnswerDto,
  GitCallDto,
} from '@work/application/dto/git-call.dto';
import type { CommitSha } from '@work/domain/value-objects/commit-sha.vo';
import type { RefUpdate } from '@work/domain/value-objects/ref-update.vo';

export const RECEIVE_PACK = Symbol('RECEIVE_PACK');

interface PushOutcome {
  accepted(updates: readonly RefUpdate[]): Promise<void>;
  // GitHub's report never arrived whole, so the push may or may not have landed.
  unknown(): Promise<void>;
}

export interface Push {
  readonly updates: readonly RefUpdate[];
  readonly call: GitCallDto;
  // Reads the heads the repository has, before and after a push whose report may be lost.
  readonly headsCall: GitCallDto;
  refused(reason: string): Promise<GitAnswerDto>;
  reported(answer: GitAnswerDto, outcome: PushOutcome): GitAnswerDto;
  // The head of each ref the push updates, a ref with none left out. Null when the answer is no readable list of heads.
  heads(answer: GitAnswerDto): Promise<ReadonlyMap<string, CommitSha> | null>;
}

export type PushRead =
  | { readonly kind: 'read'; readonly push: Push }
  | { readonly kind: 'unreadable'; readonly answer: GitAnswerDto };

export interface ReceivePackPort {
  read(call: GitCallDto): Promise<PushRead>;
}
