import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import {
  ChatMessage,
  type ChatMessageKind,
} from '@work/domain/entities/chat-message.entity';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { ChatPullRequest } from '@work/domain/value-objects/chat-pull-request.vo';
import { MessagePosition } from '@work/domain/value-objects/message-position.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-09-26T09:00:00.000Z');
const RUN = RunId.of('run_1');
const ADA = UserId.of('user_1');
const OPENED = ChatPullRequest.of({
  task: TaskId.of('task_1'),
  url: PullRequestUrl.of('https://github.com/acme/api/pull/1'),
});

const message = () =>
  ChatMessage.sent({
    position: MessagePosition.of(0),
    by: UserId.of('user_1'),
    body: ChatMessageBody.of('Split it.'),
    at: NOW,
  });

describe('ChatMessage', () => {
  it('remembers the run that acknowledged it', () => {
    const acknowledged = message().acknowledge(RUN, NOW);

    expect(acknowledged.unacknowledged).toBe(false);
    expect(acknowledged.wasAcknowledgedBy(RUN)).toBe(true);
    expect(acknowledged.wasAcknowledgedBy(RunId.of('run_2'))).toBe(false);
  });

  it('keeps the run that acknowledged it first', () => {
    const acknowledged = message()
      .acknowledge(RUN, NOW)
      .acknowledge(RunId.of('run_2'), NOW);

    expect(acknowledged.wasAcknowledgedBy(RUN)).toBe(true);
  });

  it('waits to be acknowledged again once unacknowledged', () => {
    const back = message().acknowledge(RUN, NOW).unacknowledge();

    expect(back.unacknowledged).toBe(true);
    expect(back.wasAcknowledgedBy(RUN)).toBe(false);
  });

  it('cannot be unacknowledged when no run acknowledged it', () => {
    expect(() => message().unacknowledge()).toThrow(InconsistentStateError);
  });

  it('does not name the run that acknowledged it without the time', () => {
    expect(() =>
      ChatMessage.rehydrate({
        position: MessagePosition.of(0),
        kind: 'message',
        body: ChatMessageBody.of('Split it.'),
        at: NOW,
        author: UserId.of('user_1'),
        runId: null,
        attachments: [],
        traces: [],
        proposal: null,
        acknowledgedAt: null,
        acknowledgedBy: RUN,
        pullRequest: null,
      }),
    ).toThrow(InconsistentStateError);
  });

  it('has a notice only under what a person sent or Spotlight noted', () => {
    const noticed = (kind: 'noted' | 'failed') =>
      ChatMessage.rehydrate({
        position: MessagePosition.of(0),
        kind,
        body: ChatMessageBody.of('Merged.').withNotice('Also tagged here.'),
        at: NOW,
        author: null,
        runId: kind === 'failed' ? RUN : null,
        attachments: [],
        traces: [],
        proposal: null,
        acknowledgedAt: null,
        acknowledgedBy: null,
        pullRequest: null,
      });

    expect(noticed('noted').body.notice).toBe('Also tagged here.');
    expect(() => noticed('failed')).toThrow(InconsistentStateError);
  });

  it('is a message only when a person sent it', () => {
    expect(() =>
      ChatMessage.rehydrate({
        position: MessagePosition.of(0),
        kind: 'message',
        body: ChatMessageBody.of('Split it.'),
        at: NOW,
        author: null,
        runId: RUN,
        attachments: [],
        traces: [],
        proposal: null,
        acknowledgedAt: null,
        acknowledgedBy: null,
        pullRequest: null,
      }),
    ).toThrow(InconsistentStateError);
  });

  it('is a run failure that waits for no run to take it up', () => {
    const failed = ChatMessage.failed({
      position: MessagePosition.of(1),
      runId: RUN,
      reason: ChatMessageBody.of('Exit code: 1'),
      at: NOW,
    });

    expect(failed.kind).toBe('failed');
    expect(failed.runId).toEqual(RUN);
    expect(failed.unacknowledged).toBe(false);
  });

  const read = (
    kind: ChatMessageKind,
    runId: RunId | null,
    author: UserId | null,
    pullRequest: ChatPullRequest | null,
  ) =>
    ChatMessage.rehydrate({
      position: MessagePosition.of(1),
      kind,
      body: ChatMessageBody.of('Split it.'),
      at: NOW,
      author,
      runId,
      attachments: [],
      traces: [],
      proposal: null,
      acknowledgedAt: null,
      acknowledgedBy: null,
      pullRequest,
    });

  it.each([
    ['opened', RUN, OPENED, false],
    ['happened', null, null, true],
    ['failed', RUN, null, false],
  ] as const)(
    'reads what %s by its own author, and whether it waits for a run',
    (kind, runId, pullRequest, waits) => {
      expect(read(kind, runId, null, pullRequest).unacknowledged).toBe(waits);
    },
  );

  it.each([
    ['opened', 'by no run', null, null, OPENED],
    ['opened', 'by a person', RUN, ADA, OPENED],
    ['opened', 'without a pull request', RUN, null, null],
    ['happened', 'by a run', RUN, null, null],
    ['happened', 'by a person', null, ADA, null],
    ['happened', 'with a pull request', null, null, OPENED],
    ['look-skipped', 'without a skipped look', null, null, null],
    ['failed', 'by no run', null, null, null],
    ['failed', 'by a person', RUN, ADA, null],
    ['failed', 'with a pull request', RUN, null, OPENED],
  ] as const)(
    'does not read what %s %s',
    (kind, _, runId, author, pullRequest) => {
      expect(() => read(kind, runId, author, pullRequest)).toThrow(
        InconsistentStateError,
      );
    },
  );
});
