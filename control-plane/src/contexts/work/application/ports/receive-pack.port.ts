import type {
  GitAnswerDto,
  GitCallDto,
} from '@work/application/dto/git-call.dto';
import type { RefUpdate } from '@work/domain/value-objects/ref-update.vo';

export const RECEIVE_PACK = Symbol('RECEIVE_PACK');

export interface PushOutcome {
  accepted(updates: readonly RefUpdate[]): Promise<void>;
  // GitHub's report never arrived whole, so the push may or may not have landed.
  unknown(): Promise<void>;
}

export interface Push {
  readonly updates: readonly RefUpdate[];
  readonly call: GitCallDto;
  // Reads the heads the repository has now, to settle a push whose report was lost.
  readonly headsCall: GitCallDto;
  refused(reason: string): Promise<GitAnswerDto>;
  reported(answer: GitAnswerDto, outcome: PushOutcome): GitAnswerDto;
  // Null when the heads cannot be read.
  landed(heads: GitAnswerDto): Promise<readonly RefUpdate[] | null>;
}

export type PushRead =
  | { readonly kind: 'read'; readonly push: Push }
  | { readonly kind: 'unreadable'; readonly answer: GitAnswerDto };

export interface ReceivePackPort {
  read(call: GitCallDto): Promise<PushRead>;
}
