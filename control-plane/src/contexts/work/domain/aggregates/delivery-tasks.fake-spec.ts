// Tasks on the delivery line, and the people who work with them.
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { Task } from '@work/domain/aggregates/task.aggregate';
import type { ConversationViewer } from '@work/domain/services/conversation-audience';
import { ApprovalNeeded } from '@work/domain/value-objects/approval-needed.vo';
import { ApprovalSubject } from '@work/domain/value-objects/approval-subject.vo';
import { ConnectionAsk } from '@work/domain/value-objects/connection-ask.vo';
import { IntegrationName } from '@work/domain/value-objects/integration-name.vo';
import { deliveryLineOf } from '@work/domain/value-objects/line-map.fake-spec';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { NotePosition } from '@work/domain/value-objects/note-position.vo';
import type { Station } from '@work/domain/value-objects/station.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { everybodyActs } from '@work/domain/value-objects/team-actors.fake-spec';
import { TeamMembers } from '@work/domain/value-objects/team-members.vo';
import { TeamStanding } from '@work/domain/value-objects/team-standing.vo';
import { ToolCall } from '@work/domain/value-objects/tool-call.vo';
import { ToolInputs } from '@work/domain/value-objects/tool-inputs.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';

export const START = new Date('2026-11-20T09:00:00.000Z');
export const TEAM_ID = TeamId.of('team_1');
export const PEOPLE = {
  leon: UserId.of('user_leon'),
  maya: UserId.of('user_maya'),
  ola: UserId.of('user_ola'),
} as const;
export const TEAM = TeamMembers.of([PEOPLE.leon, PEOPLE.maya]);
export const actingAs = (person: UserId): ConversationViewer => ({
  person,
  team: TeamStanding.of({
    seesTeam: true,
    actsOnTeam: true,
    memberOfTeam: TEAM.includes(person),
  }),
  actors: everybodyActs,
});
export const LINEAR = IntegrationName.of('linear');

const lineOf = (): LineMap => {
  let next = 0;

  return deliveryLineOf({
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TEAM_ID,
    harness: HarnessId.of('dev'),
    newId: () => `id_${next++}`,
  });
};

export const LINE = lineOf();

export const STATION_KEYS = [
  'backlog',
  'triage',
  'spec',
  'implementation',
  'code-review',
  'completed',
] as const;

export type StationName = (typeof STATION_KEYS)[number];

export const stationAt = (key: StationName): Station => {
  const station = LINE.stationKeyed(StationKey.of(key));

  if (!station) {
    throw new Error(`the delivery line has no ${key} station`);
  }

  return station;
};

export const RANK = TaskRank.of('i');

export const askingApproval = (
  task: Task,
  run: RunId,
  of: UserId | null,
  at: Date,
): Task =>
  task.clearFor(
    ApprovalSubject.toolCall(
      ToolCall.of(Tool.of('linear.comment'), ToolInputs.of({ body: 'x' })),
    ),
    ApprovalNeeded.of('linear.comment', 'It posts publicly.', of),
    {
      line: LINE,
      body: TaskNoteBody.of('Approve linear.comment?'),
      at,
      voice: Voice.station(run),
    },
    run,
    null,
  ).task;

export const connectionOf = (of: UserId): ConnectionAsk =>
  ConnectionAsk.of({
    teamId: TEAM_ID,
    integration: LINEAR,
    providedBy: 'Linear',
    personId: of,
  });

export const openFrom = (task: Task): NotePosition =>
  task.openConversation?.from ?? NotePosition.of(0);

export const opened = (start: StationName): Task => {
  const task = Task.add({
    line: LINE,
    at: stationAt(start).id,
    title: TaskTitle.of('Retry uploads'),
    rank: RANK,
    createdBy: PEOPLE.leon,
    now: START,
    newId: () => 'task_1',
  });

  task.pullEvents();

  return task;
};

export const loadable = (task: Task): boolean => {
  try {
    Task.rehydrate({ ...task });
    return true;
  } catch {
    return false;
  }
};
