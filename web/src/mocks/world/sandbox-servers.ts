import type { TaskServerResponseDto } from '@/lib/api';
import { runsOfAnyTask } from '@/mocks/world/run-stories';

const SERVERS: readonly TaskServerResponseDto[] = [
  {
    port: 5173,
    address: '127.0.0.1',
    process: 'node',
    command: ['node', '/workspace/web/node_modules/.bin/vite'],
    cwd: '/workspace/web',
    title: 'Widgets',
    label: 'Web app',
    state: 'running',
  },
  {
    port: 6006,
    address: '0.0.0.0',
    process: 'node',
    command: ['node', '/workspace/web/node_modules/.bin/storybook', 'dev'],
    cwd: '/workspace/web',
    title: 'Storybook',
    label: null,
    state: 'running',
  },
  {
    port: 8000,
    address: '0.0.0.0',
    process: 'python3',
    command: ['python3', '-m', 'http.server', '8000'],
    cwd: '/workspace/screenshots',
    title: 'Directory listing for /',
    label: 'Screenshots',
    state: 'running',
  },
  {
    port: 3000,
    address: '127.0.0.1',
    process: 'node',
    command: ['node', 'dist/main.js'],
    cwd: '/workspace/api',
    title: null,
    label: 'API',
    state: 'stopped',
  },
];

export const serversOfTask = (taskId: string): TaskServerResponseDto[] =>
  runsOfAnyTask(taskId).at(0)?.state === 'claimed' ? [...SERVERS] : [];
