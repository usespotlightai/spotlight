import type { TaskServerResponseDto } from '@/lib/api';
import { runsOfAnyTask } from '@/mocks/world/run-stories';

const SERVERS: readonly TaskServerResponseDto[] = [
  {
    port: 5173,
    address: '127.0.0.1',
    process: 'node',
    command: ['node', '/workspace/web/node_modules/.bin/vite'],
    cwd: '/workspace/web',
  },
  {
    port: 6006,
    address: '0.0.0.0',
    process: 'node',
    command: ['node', '/workspace/web/node_modules/.bin/storybook', 'dev'],
    cwd: '/workspace/web',
  },
];

export const serversOfTask = (taskId: string): TaskServerResponseDto[] =>
  runsOfAnyTask(taskId).at(0)?.state === 'claimed' ? [...SERVERS] : [];
