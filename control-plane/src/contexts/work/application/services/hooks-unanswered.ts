import { ApplicationError } from '@shared-kernel/application/errors/application-error';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

const PROGRAMMING_ERRORS = [TypeError, RangeError, ReferenceError, SyntaxError];

export const leavesHooksUnanswered = (error: unknown): error is Error =>
  error instanceof UpstreamError ||
  (error instanceof Error &&
    !(error instanceof DomainError) &&
    !(error instanceof ApplicationError) &&
    !PROGRAMMING_ERRORS.some((kind) => error instanceof kind));
