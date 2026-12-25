import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { RunFailureCode } from '@shared-kernel/domain/value-objects/run-failure-code';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import type { RunResult } from '@work/domain/value-objects/run-result.vo';

const NOT_FAILURES: ReadonlySet<RunFailureCode> = new Set([
  'cancelled',
  'superseded',
]);

export const ChatRunFailure = {
  of(result: RunResult): ChatMessageBody | null {
    if (
      result.stopped ||
      !result.failure ||
      NOT_FAILURES.has(result.failure.code)
    ) {
      return null;
    }

    if (result.failure.code === 'credential-rejected') {
      return ChatMessageBody.of(
        'The model provider rejected the runner’s credential; fix it, then send again.',
      );
    }

    if (result.failure.code === 'secrets-not-allowed') {
      return ChatMessageBody.of(
        'The operator of this deployment stopped letting the platform pool use secrets while the run was going on; send again to try again.',
      );
    }

    if (result.failure.code === 'usage-limited') {
      return ChatMessageBody.of(
        'The usage limit kept stopping the run; send it again later.',
      );
    }

    return ChatMessageBody.cut(
      nonEmpty(result.message?.trim())
        ? result.message
        : `Exit code: ${result.exitCode}`,
    );
  },

  exhausted(
    attempts: number,
    failure: RunFailureCode | null,
  ): ChatMessageBody | null {
    return failure && !NOT_FAILURES.has(failure)
      ? ChatMessageBody.of(`The run did not finish after ${attempts} attempts.`)
      : null;
  },
};
