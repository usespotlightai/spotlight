import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { ChangeNotices } from '@platform/live/change-notices';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { ArtifactDeleted } from '@work/domain/events/artifact-deleted.event';
import { ArtifactPublished } from '@work/domain/events/artifact-published.event';
import { ArtifactShared } from '@work/domain/events/artifact-shared.event';
import { ChatRunEnded } from '@work/domain/events/chat-run-ended.event';
import { DispatchOrdered } from '@work/domain/events/dispatch-ordered.event';
import { NoticeResolved } from '@work/domain/events/notice-resolved.event';
import { TaskAssigned } from '@work/domain/events/task-assigned.event';
import { TaskBlockersChanged } from '@work/domain/events/task-blockers-changed.event';
import { TaskDeleted } from '@work/domain/events/task-deleted.event';
import { TaskNoted } from '@work/domain/events/task-noted.event';
import { ArtifactId } from '@work/domain/value-objects/artifact-id.vo';
import { ArtifactVersionNumber } from '@work/domain/value-objects/artifact-version-number.vo';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { NotePosition } from '@work/domain/value-objects/note-position.vo';
import { NoticeId } from '@work/domain/value-objects/notice-id.vo';
import { WORK_CHANGE_NOTICES } from '@work/presentation/live/work.change-notices';
import { describe, expect, it } from 'vitest';

const WORKSPACE = WorkspaceId.of('ws_1');

const noticesOf = (...events: DomainEvent[]) => {
  const notices = new ChangeNotices();
  notices.register(WORK_CHANGE_NOTICES);
  return notices.of(events, (name, error) => {
    throw new Error(`${name} failed: ${String(error)}`);
  });
};

describe('Work change notices', () => {
  it('tells the person about a private artifact, and the workspace about one of the team', () => {
    const of = [
      ArtifactId.of('artifact_1'),
      WORKSPACE,
      TeamId.of('team_1'),
    ] as const;
    const ada = UserId.of('user_1');

    expect(
      noticesOf(
        new ArtifactPublished(...of, ada, ArtifactVersionNumber.first()),
        new ArtifactShared(...of, ada),
        new ArtifactDeleted(
          ArtifactId.of('artifact_2'),
          WORKSPACE,
          TeamId.of('team_1'),
          null,
          [],
        ),
      ).map((each) => [each.channel, each.topic, each.ids]),
    ).toEqual([
      ['person:user_1', 'artifact', { artifactId: 'artifact_1' }],
      ['workspace:ws_1', 'artifact', { artifactId: 'artifact_1' }],
      ['workspace:ws_1', 'artifact', { artifactId: 'artifact_2' }],
    ]);
  });

  it('tells the chat’s starter about the chat, and the workspace about tasks and runs', () => {
    expect(
      noticesOf(
        new ChatRunEnded(
          ChatId.of('chat_1'),
          WORKSPACE,
          UserId.of('user_1'),
          RunId.of('run_1'),
          true,
        ),
        new TaskAssigned(TaskId.of('task_1'), WORKSPACE, UserId.of('user_1')),
        new DispatchOrdered(RunId.of('run_1'), WORKSPACE),
        new TaskNoted(
          TaskId.of('task_2'),
          WORKSPACE,
          NotePosition.of(0),
          'message',
        ),
        new NoticeResolved(
          NoticeId.of('notice_1'),
          WORKSPACE,
          UserId.of('user_1'),
          new Date('2026-11-09T12:00:00.000Z'),
        ),
      ),
    ).toEqual([
      { channel: 'person:user_1', topic: 'chat', ids: { chatId: 'chat_1' } },
      { channel: 'workspace:ws_1', topic: 'task', ids: { taskId: 'task_1' } },
      { channel: 'workspace:ws_1', topic: 'run', ids: { runId: 'run_1' } },
      { channel: 'workspace:ws_1', topic: 'task', ids: { taskId: 'task_2' } },
      {
        channel: 'workspace:ws_1',
        topic: 'inbox',
        ids: { noticeId: 'notice_1' },
      },
    ]);
  });

  it('marks a change of the links between tasks, because it touches tasks the event does not name', () => {
    expect(
      noticesOf(
        new TaskBlockersChanged(TaskId.of('task_1'), WORKSPACE, [], null),
        new TaskDeleted(TaskId.of('task_2'), WORKSPACE),
      ),
    ).toEqual([
      {
        channel: 'workspace:ws_1',
        topic: 'task',
        ids: { taskId: 'task_1', links: 'changed' },
      },
      {
        channel: 'workspace:ws_1',
        topic: 'task',
        ids: { taskId: 'task_2', links: 'changed' },
      },
    ]);
  });

  it('tells about every kind of task and chat event', () => {
    const events = join(__dirname, '../../domain/events');
    const kinds = readdirSync(events).flatMap((file) =>
      Array.from(
        readFileSync(join(events, file), 'utf8').matchAll(
          /readonly kind = '((?:task|chat)\.[a-z-]+)'/g,
        ),
        (found) => found[1],
      ),
    );
    const told = new Set(WORK_CHANGE_NOTICES.flatMap((each) => each.kinds));

    expect(kinds.length).toBeGreaterThan(20);
    // It changes nothing that anybody sees.
    expect(kinds.filter((kind) => !told.has(kind))).toEqual([
      'chat.wake-up-missed',
    ]);
  });
});
