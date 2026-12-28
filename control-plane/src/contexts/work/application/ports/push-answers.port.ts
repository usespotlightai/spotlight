import type {
  PushAnswer,
  PushedRef,
} from '@work/domain/value-objects/push-answer.vo';

export const PUSH_ANSWERS = Symbol('PUSH_ANSWERS');

/** What hooks said to pushes onto branches with an open pull request, for the push that follows and the same one again. */
export interface PushAnswersPort {
  /** Keeps the answer in place of an earlier one to the same push, and drops the outdated ones of the task. */
  keep(answer: PushAnswer): Promise<void>;
  to(pushed: PushedRef): Promise<PushAnswer | null>;
  forget(pushed: PushedRef): Promise<void>;
}
