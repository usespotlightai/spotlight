import type {
  MemoryReviewResponseDto,
  ProposedMemoryResponseDto,
} from '@/lib/api';
import { nonEmpty } from '@/lib/non-empty';
import { minutesAfter, runEnded } from '@/mocks/world/inbox-places';
import { MAYA, TOM } from '@/mocks/world/people';
import {
  DISK_DUMPS_MESSAGE,
  DRAIN_ANSWER,
  GONE_REMEMBER,
  GONE_THOUGHT,
  provenanceStep,
} from '@/mocks/world/work-stories';

const RUN_ID = 'run_retries_2';
const DISK_RUN_ID = 'run_disk_1';
// Of an agent's chat, so the task has no such run.
export const LEARNING_RUN_ID = 'run_agent_learning';

const HANDBOOK = 'acme/handbook';

const HANDBOOK_PULL = 'https://github.com/acme/handbook/pull/';

const nameOf = (key: string): string => key.split('/').at(-1) ?? key;

const folderOf = (key: string): string =>
  ['memory/platform', ...key.split('/').slice(0, -1)].join('/');

// As the control plane writes it: the names of the exported Terraform, and the place the key names.
const hclOf = (key: string): string => {
  const [line, station] = key.split('/').slice(0, -1);
  const scope = [line, station].filter(nonEmpty);

  return [
    `resource "spotlight_memories" "${['platform', ...(scope.length > 0 ? scope : ['team'])].join('_')}" {`,
    '  team_id = spotlight_team.platform.id',
    ...(nonEmpty(line) ? [`  line    = "${line}"`] : []),
    ...(nonEmpty(station) ? [`  station = "${station}"`] : []),
    '  files = {',
    `    "${nameOf(key)}" = file("\${path.module}/${folderOf(key)}/${nameOf(key)}.md")`,
    '  }',
    '}',
    '',
  ].join('\n');
};

const proposed = (
  over: Partial<ProposedMemoryResponseDto> &
    Pick<ProposedMemoryResponseDto, 'id' | 'body'> & {
      key: string;
      writable?: boolean;
    },
): ProposedMemoryResponseDto => {
  const { key, writable = true, ...rest } = over;

  return {
    state: 'proposed',
    scope: 'team',
    repository: null,
    paths: [],
    forgets: null,
    draft: {
      key,
      folder: { repository: HANDBOOK, path: folderOf(key) },
      file: `${nameOf(key)}.md`,
      text: `${nonEmpty(over.repository) ? `---\nrepository: ${over.repository}\n---\n` : ''}${over.body}\n`,
      hcl: hclOf(key),
      writable,
    },
    pullRequest: null,
    acceptedBy: null,
    closedBy: null,
    settledAt: null,
    ending: null,
    harness: 'claude-code',
    steps: [],
    notes: [],
    restsOn: 'run',
    replaces: null,
    alike: [],
    ...rest,
  };
};

export const seedMemoryReviews = (): Record<
  string,
  MemoryReviewResponseDto
> => ({
  [LEARNING_RUN_ID]: {
    taskId: 'task_retries',
    runId: LEARNING_RUN_ID,
    mayDecide: true,
    failures: [],
    memories: [
      proposed({
        id: 'memory_partner_limits',
        key: 'delivery/partner-rate-limits',
        scope: 'line',
        body: 'Partners raise a rate limit only after a request by email, which takes two working days.',
        restsOn: 'answer',
        notes: [
          {
            position: 2,
            by: 'person',
            author: MAYA,
            text: 'Write to them first. Partners raise a limit only by email, and it takes two working days.',
          },
        ],
      }),
    ],
  },
  [RUN_ID]: {
    taskId: 'task_retries',
    runId: RUN_ID,
    mayDecide: true,
    failures: [],
    memories: [
      proposed({
        id: 'memory_billing',
        key: 'drain-webhook-retries-first',
        state: 'merged',
        ending: 'merged',
        body: 'Leave billing-retries alone while billing is being reconciled; drain webhook-retries first.',
        pullRequest: {
          url: `${HANDBOOK_PULL}41`,
          state: 'merged',
          held: false,
        },
        settledAt: minutesAfter(runEnded(RUN_ID), 20),
        notes: [
          {
            position: 1,
            by: 'person',
            author: MAYA,
            text: DRAIN_ANSWER,
          },
        ],
      }),
      proposed({
        id: 'memory_gone',
        key: 'delivery/implementation/gone-is-permanent',
        state: 'merged',
        ending: 'merged',
        pullRequest: {
          url: `${HANDBOOK_PULL}41`,
          state: 'merged',
          held: false,
        },
        settledAt: minutesAfter(runEnded(RUN_ID), 20),
        scope: 'station',
        repository: 'acme/worker',
        paths: ['src/retries/deliver.ts'],
        body: 'A 410 Gone from a webhook endpoint is permanent, so its deliveries are dropped rather than retried.',
        steps: [
          provenanceStep(RUN_ID, GONE_THOUGHT),
          provenanceStep(RUN_ID, GONE_REMEMBER, 'remember'),
        ],
      }),
      proposed({
        id: 'memory_redeploy_check',
        key: 'delivery/check-retry-queues-after-redeploy',
        writable: false,
        scope: 'line',
        repository: 'acme/worker',
        body: 'After the queue worker is redeployed, check the retry queues for jobs that never ran; a redeploy can leave them stranded.',
        notes: [
          {
            position: 0,
            by: 'world',
            author: null,
            text: 'Webhook deliveries have been failing since the queue worker was redeployed on Friday.',
          },
        ],
      }),
    ],
  },
  [DISK_RUN_ID]: {
    taskId: 'task_disk',
    runId: DISK_RUN_ID,
    mayDecide: true,
    failures: [],
    memories: [
      proposed({
        id: 'memory_crash_dumps',
        key: 'incidents/investigate/clear-crash-dumps',
        state: 'merged',
        ending: 'merged',
        pullRequest: {
          url: `${HANDBOOK_PULL}44`,
          state: 'merged',
          held: false,
        },
        settledAt: minutesAfter(runEnded(DISK_RUN_ID), 70),
        scope: 'station',
        repository: 'acme/infra',
        paths: ['terraform/workers/eu-west-1.tf'],
        body: 'Workers in eu-west-1 write core dumps to /var/crash; clear them before resizing a disk, or the resize fills up again within a day.',
        steps: [provenanceStep(DISK_RUN_ID, DISK_DUMPS_MESSAGE)],
      }),
      proposed({
        id: 'memory_disk_size',
        key: 'incidents/disk-size',
        state: 'closed',
        scope: 'line',
        repository: 'acme/infra',
        body: 'Size eu-west-1 worker disks at 200 GB, double the other regions.',
        ending: 'dismissed',
        closedBy: { id: TOM.id, name: TOM.name, image: TOM.image },
        settledAt: minutesAfter(runEnded(DISK_RUN_ID), 72),
      }),
    ],
  },
});
