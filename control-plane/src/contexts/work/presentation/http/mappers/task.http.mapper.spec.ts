import type { TaskDto } from '@work/application/dto/task.dto';
import { TaskHttpMapper } from '@work/presentation/http/mappers/task.http.mapper';
import { describe, expect, it } from 'vitest';

const dto: TaskDto = {
  id: 'task_1',
  revision: 2,
  stationId: 'station_1',
  title: 'Fix the queue',
  description: '## Steps',
  attachments: [
    { id: 'file_1', name: 'queue.png', contentType: 'image/png', size: 4096 },
  ],
  createdAt: '2026-08-28T09:15:00.000Z',
  progress: 'in-progress',
  awaitingReview: null,
  waitingForYou: false,
  yourMessage: 'message',
  finished: false,
  pullRequests: [],
  createdBy: { id: 'user_1', name: 'Ada', image: null },
  assignee: null,
  note: {
    position: 0,
    station: 'Implementation',
    body: 'The run did not finish after 3 attempts.',
  },
  source: 'linear',
  origin: 'integration',
  hold: null,
  runNotStarted: null,
  handMoves: [
    {
      stationId: 'station_2',
      denial: null,
      skips: [],
      sendsBack: false,
      reroutes: false,
    },
  ],
  blockedBy: [
    {
      id: 'task_0',
      title: 'Add the API',
      teamId: 'team_1',
      station: { color: '#a1a1aa', position: 0, count: 4 },
    },
  ],
  blocks: [
    { id: 'task_2', title: 'Use the API', teamId: 'team_1', station: null },
  ],
  related: [],
  blockable: true,
  startsOver: false,
  configurationChanged: [],
};

describe('TaskHttpMapper', () => {
  it('carries every field a task has, whatever gets added later', () => {
    const response = TaskHttpMapper.toResponse(dto);

    expect(Object.keys(response).sort()).toEqual(Object.keys(dto).sort());
    for (const key of Object.keys(dto).filter(
      (each): each is keyof TaskDto => each in dto,
    )) {
      expect(
        response[key],
        `${key} was dropped crossing to the response`,
      ).not.toBeUndefined();
    }
  });

  it('carries the note as its own shape, not as words', () => {
    const response = TaskHttpMapper.toResponse(dto);

    expect(response.note).toEqual({
      position: 0,
      station: 'Implementation',
      body: 'The run did not finish after 3 attempts.',
    });
  });

  it('gives no note to a task that has no notes', () => {
    expect(TaskHttpMapper.toResponse({ ...dto, note: null }).note).toBeNull();
  });
});
