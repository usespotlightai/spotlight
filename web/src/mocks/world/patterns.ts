import type {
  CorrectionResponseDto,
  GroupingSpendResponseDto,
  LineMaintenanceResponseDto,
  PatternTaskDraftResponseDto,
  PatternFromCorrectionsResponseDto,
  PatternFromUsageResponseDto,
} from '@/lib/api';
import type {
  FindingPart,
  FindingProse,
  Pattern,
  PatternDetail,
} from '@/lib/maintenance';
import { daysAgo, hoursAgo } from '@/mocks/clock';
import {
  DELIVERY_ID,
  EXPERIMENTS_ID,
  INCIDENTS_ID,
  perWorld,
} from '@/mocks/world';

export const PATTERN_ID = 'pattern_null_check';

export const FIXING_PATTERN_ID = 'pattern_retry_after';

export const REVERTED_PATTERN_ID = 'pattern_test_timeout';

export const USAGE_PATTERN_ID = 'pattern_build_cost';

const UNUSED_SKILL_PATTERN_ID = 'pattern_build_unused_skill';

const CONTEXT_PATTERN_ID = 'pattern_build_context';

export const HAND_OFF_PATTERN_ID = 'pattern_review_bounce';

export const CHECKS_PATTERN_ID = 'pattern_build_checks';

export const TOOL_CALL_PATTERN_ID = 'pattern_build_tool_call';

// A fix that changed a skill in the code repository, while Terraform applies the station config from another branch: the runs still call bash.
export const UNAPPLIED_FIX_PATTERN_ID = 'pattern_build_bash_name';

export const RETRY_LOOP_PATTERN_ID = 'pattern_build_retry_loop';

export const REDISCOVERY_PATTERN_ID = 'pattern_build_rediscovery';

export const WASTED_ORDER_PATTERN_ID = 'pattern_build_wasted_order';

export const MEMORY_PATTERN_ID = 'pattern_billing_memory';
export const SLOW_SETUP_PATTERN_ID = 'pattern_build_slow_setup';

// Removed unused skills whose harm watch runs, and whose harm watch ended with no run after the change.
export const WATCHED_REMOVAL_PATTERN_ID = 'pattern_build_unused_runbook';

export const UNEXERCISED_REMOVAL_PATTERN_ID = 'pattern_review_unused_style';

const BUILD_STATION_ID = 'station_implementation';

const REVIEW_STATION_ID = 'station_review';

const FIX_TASK_ID = 'task_retry_after';

const WATCHED_PATTERN_ID = 'pattern_cli_errors';

const ADDRESSED_PATTERN_ID = 'pattern_slow_migrations';

// A maintenance fix under review whose pull request moved on after the History check ran.
const FILED_FIX_PATTERN_ID = 'pattern_slow_fixtures';

const FILED_FIX_TASK_ID = 'task_postgres';

const FILED_FIX_PULL_REQUEST = 'https://github.com/acme/api/pull/431';

const FILES_TO = {
  codebase: 'task',
  station: 'search',
  process: 'memory',
  memory: 'memory-change',
} as const;

const STATION_ICONS: Readonly<Record<string, FindingPart['icon']>> = {
  Spec: { position: 2, count: 5, color: '#5c66d9' },
  Implementation: { position: 3, count: 5, color: '#edc12b' },
  'Code Review': { position: 4, count: 5, color: '#56b98d' },
};

const paragraph = (source: string): FindingPart[] =>
  source
    .split(/(\[[^\]]+\]|@\{[^}]+\})/)
    .filter((each) => each !== '')
    .map((each): FindingPart => {
      if (each.startsWith('[')) {
        return { kind: 'value', text: each.slice(1, -1), icon: null };
      }

      if (each.startsWith('@{')) {
        const name = each.slice(2, -1);

        return {
          kind: 'station',
          text: name,
          icon: STATION_ICONS[name] ?? null,
        };
      }

      return { kind: 'text', text: each, icon: null };
    });

const prose = (parts: {
  headline: string;
  paragraphs: readonly string[];
  share?: FindingProse['share'];
  proposal?: string;
  examplesLead: string | null;
}): FindingProse => ({
  headline: parts.headline,
  paragraphs: parts.paragraphs.map(paragraph),
  share: parts.share ?? null,
  proposal: parts.proposal === undefined ? null : paragraph(parts.proposal),
  examplesLead: parts.examplesLead,
});

export type PatternRecord = {
  pattern: Pattern;
  corrections: CorrectionResponseDto[];
};

const pattern = (
  over: Pick<
    PatternFromCorrectionsResponseDto,
    'id' | 'key' | 'summary' | 'type' | 'state' | 'seen' | 'tasks'
  > &
    Partial<PatternFromCorrectionsResponseDto>,
): PatternFromCorrectionsResponseDto => ({
  lineId: DELIVERY_ID,
  source: 'corrections',
  rank: (over.seen / 3) * (over.tasks / 2),
  recentSeen: over.seen,
  recentTasks: over.tasks,
  lastSeenAt: hoursAgo(5),
  surfacedAt: hoursAgo(5),
  fixingSince: null,
  searchEnd: null,
  searchRefusal: null,
  searchBlock: null,
  searchPullRequest: null,
  configFix: null,
  fixRevert: null,
  handBack: null,
  fixProofs: [],
  dismissedUntil: null,
  dismissedReason: null,
  verdictWait: null,
  outsideChange: null,
  changeVerdict: null,
  route: null,
  filesTo: FILES_TO[over.type],
  stationIds: [BUILD_STATION_ID],
  link: null,
  linked: [],
  linkRoute: null,
  waitingReason: null,
  merges: [],
  threshold: { seen: 3, tasks: 2, withinDays: 14 },
  historyCheck: null,
  fix: null,
  addressed: null,
  ...over,
});

const usagePattern = (
  over: Pick<
    PatternFromUsageResponseDto,
    | 'id'
    | 'key'
    | 'summary'
    | 'stationId'
    | 'state'
    | 'rank'
    | 'seen'
    | 'tasks'
    | 'finding'
  > &
    Partial<PatternFromUsageResponseDto>,
): PatternFromUsageResponseDto => ({
  lineId: DELIVERY_ID,
  source: 'usage',
  type: 'station',
  detector: 'cost-outlier',
  recentSeen: over.seen,
  recentTasks: over.tasks,
  lastSeenAt: hoursAgo(2),
  surfacedAt: hoursAgo(1),
  fixingSince: null,
  searchEnd: null,
  searchRefusal: null,
  searchBlock: null,
  searchPullRequest: null,
  configFix: null,
  fixRevert: null,
  handBack: null,
  fixProofs: [],
  dismissedUntil: null,
  dismissedReason: null,
  verdictWait: null,
  outsideChange: null,
  changeVerdict: null,
  route: null,
  filesTo: 'search',
  settling: null,
  stationIds: [over.stationId],
  link: null,
  linked: [],
  linkRoute: null,
  waitingReason: null,
  merges: [],
  ...over,
});

const removedSkill = (
  over: Pick<
    PatternFromUsageResponseDto,
    'id' | 'stationId' | 'verdictWait' | 'changeVerdict'
  > & { skill: string; station: string },
): PatternFromUsageResponseDto =>
  usagePattern({
    id: over.id,
    key: `usage:unused-skill:${over.stationId}:${over.skill}`,
    detector: 'unused-skill',
    summary: `${over.station} had the skill ${over.skill} on 30 runs in a row, and none of them read it`,
    stationId: over.stationId,
    state: 'resolved',
    rank: 1,
    seen: 30,
    tasks: 8,
    route: {
      kind: 'search',
      taskId: null,
      proposalId: null,
      revisionId: null,
      retirementId: null,
      pullRequest: null,
    },
    verdictWait: over.verdictWait,
    changeVerdict: over.changeVerdict,
    finding: {
      proposal: null,
      prose: null,
      facts: [
        { label: 'Skill', value: over.skill },
        { label: 'Runs that read it', value: '0 of 30' },
      ],
      examples: [],
    },
  });

const correction = (
  over: Pick<CorrectionResponseDto, 'id' | 'taskId' | 'source'> &
    Partial<CorrectionResponseDto>,
): CorrectionResponseDto => ({
  text: null,
  repository: null,
  path: null,
  lineStart: null,
  lineEnd: null,
  before: null,
  after: null,
  at: hoursAgo(5),
  checked: null,
  ...over,
});

const seed = (): Record<string, PatternRecord> => ({
  [PATTERN_ID]: {
    pattern: pattern({
      id: PATTERN_ID,
      key: 'missing-null-check',
      summary: 'Agents read optional settings without a null check',
      type: 'codebase',
      state: 'surfaced',
      seen: 3,
      tasks: 2,
    }),
    corrections: [
      correction({
        id: 'correction_1',
        taskId: 'task_checkout',
        source: 'review-comment',
        text: 'The timeout can be null here, so check it before you add it.',
        repository: 'acme/api',
        path: 'src/checkout/settings.ts',
        lineStart: 41,
        lineEnd: 44,
        at: daysAgo(3),
      }),
      correction({
        id: 'correction_2',
        taskId: 'task_checkout',
        source: 'push',
        repository: 'acme/api',
        path: 'src/checkout/settings.ts',
        before: '3f1c2ab',
        after: '9d04e71',
        at: daysAgo(3),
      }),
      correction({
        id: 'correction_3',
        taskId: 'task_rate_limits',
        source: 'message',
        text: 'Same as last time: the retry count is optional.',
        at: hoursAgo(5),
      }),
    ],
  },
  [REVERTED_PATTERN_ID]: {
    pattern: pattern({
      id: REVERTED_PATTERN_ID,
      key: 'tests-time-out-under-load',
      summary: 'Integration tests time out under load',
      type: 'codebase',
      state: 'surfaced',
      seen: 4,
      tasks: 2,
      surfacedAt: hoursAgo(3),
      fixRevert: {
        at: hoursAgo(3),
        pullRequest: 'https://github.com/acme/api/pull/162',
        number: 162,
        fix: 'https://github.com/acme/api/pull/155',
        fixNumber: 155,
        reason:
          'Raising the default timeout to 30 s for every test hides slow tests instead of fixing them. The two slow tests already have their own timeouts.',
      },
    }),
    corrections: [
      correction({
        id: 'correction_timeout_1',
        taskId: 'task_checkout',
        source: 'review-comment',
        text: 'This integration test times out at the 5 s default under load.',
        repository: 'acme/api',
        at: daysAgo(4),
      }),
      correction({
        id: 'correction_timeout_2',
        taskId: 'task_rate_limits',
        source: 'message',
        text: 'The rate limit test timed out again on CI.',
        at: daysAgo(2),
      }),
    ],
  },
  [WATCHED_PATTERN_ID]: {
    pattern: pattern({
      id: WATCHED_PATTERN_ID,
      key: 'cli-error-messages-inconsistent',
      summary:
        'CLI error messages do not match the format of the sibling commands',
      type: 'codebase',
      state: 'watching',
      seen: 2,
      tasks: 2,
      surfacedAt: null,
    }),
    corrections: [
      correction({
        id: 'correction_cli_1',
        taskId: 'task_checkout',
        source: 'review-comment',
        text: 'Say "error: incident 999 not found", like the other commands.',
        repository: 'acme/cli',
        path: 'src/commands/show.ts',
        lineStart: 22,
        lineEnd: 22,
        at: daysAgo(2),
      }),
      correction({
        id: 'correction_cli_2',
        taskId: 'task_rate_limits',
        source: 'review-comment',
        text: 'The usage line should match the other commands.',
        repository: 'acme/cli',
        path: 'src/commands/ack.ts',
        lineStart: 9,
        lineEnd: 9,
        at: hoursAgo(20),
      }),
    ],
  },
  [ADDRESSED_PATTERN_ID]: {
    pattern: pattern({
      id: ADDRESSED_PATTERN_ID,
      key: 'slow-migration-tests-time-out-under-load',
      summary: 'Slow migration tests time out under load',
      type: 'codebase',
      state: 'watching',
      seen: 1,
      tasks: 1,
      surfacedAt: null,
      lastSeenAt: daysAgo(1),
      addressed: {
        corrections: 1,
        pullRequest: 'https://github.com/acme/api/pull/135',
        tasksSince: 5,
      },
    }),
    corrections: [
      correction({
        id: 'correction_migrations_1',
        taskId: 'task_checkout',
        source: 'review-comment',
        text: 'Two migration tests time out at the 5 s default under load.',
        repository: 'acme/api',
        at: daysAgo(1),
      }),
    ],
  },
  pattern_tests_first: {
    pattern: pattern({
      id: 'pattern_tests_first',
      lineId: EXPERIMENTS_ID,
      key: 'run-tests-first',
      summary: 'Agents open a pull request before the tests pass',
      type: 'process',
      state: 'surfaced',
      seen: 3,
      tasks: 3,
    }),
    corrections: [
      correction({
        id: 'correction_5',
        taskId: 'task_pricing_toggle',
        source: 'message',
        text: 'Please run the tests before you open the pull request.',
        at: daysAgo(2),
      }),
    ],
  },
  [FIXING_PATTERN_ID]: {
    pattern: pattern({
      id: FIXING_PATTERN_ID,
      key: 'retry-after-in-seconds',
      summary: 'Agents read Retry-After as milliseconds',
      type: 'codebase',
      state: 'fixing',
      seen: 4,
      tasks: 3,
      surfacedAt: daysAgo(12),
      fixingSince: daysAgo(4),
      route: {
        kind: 'task',
        taskId: FIX_TASK_ID,
        proposalId: null,
        revisionId: null,
        retirementId: null,
        pullRequest: null,
      },
      historyCheck: {
        command: 'npm run lint',
        at: daysAgo(5),
        caught: 3,
        missed: 0,
        tooWide: 0,
        notCheckable: 1,
      },
      fix: { before: 0.31, after: 0.12 },
      fixProofs: [
        {
          pullRequest: 'https://github.com/acme/api/pull/418',
          head: 'b41d0c95e2f7a3816c4d9e0f1a2b3c4d5e6f7a80',
          kind: 'proved',
          conclusion: 'success',
          title: 'The History check catches the pattern on this commit',
          summary:
            '`spotlight maintenance check` ran on b41d0c9: it caught 3 corrections of the pattern and missed none. 1 correction could not be checked.',
          at: daysAgo(5),
        },
      ],
    }),
    corrections: [
      correction({
        id: 'correction_4',
        taskId: 'task_retries',
        source: 'sent-back',
        text: 'Retry-After is in seconds. This waits a thousand times too short.',
        at: daysAgo(14),
        checked: 'caught',
      }),
    ],
  },
  [FILED_FIX_PATTERN_ID]: {
    pattern: pattern({
      id: FILED_FIX_PATTERN_ID,
      key: 'slow-migration-tests-time-out-under-load',
      summary: 'Slow migration test fixtures time out under load',
      type: 'codebase',
      state: 'filed',
      seen: 3,
      tasks: 2,
      surfacedAt: daysAgo(2),
      route: {
        kind: 'task',
        taskId: FILED_FIX_TASK_ID,
        proposalId: null,
        revisionId: null,
        retirementId: null,
        pullRequest: null,
      },
      historyCheck: {
        command: 'npx vitest run test/migrations',
        at: hoursAgo(6),
        caught: 2,
        missed: 0,
        tooWide: 0,
        notCheckable: 1,
      },
      fixProofs: [
        {
          pullRequest: FILED_FIX_PULL_REQUEST,
          head: '9e1f2a3b4c5d6e7f8091a2b3c4d5e6f708192a3b',
          kind: 'not-checked',
          conclusion: 'failure',
          title: 'No History check ran on this commit',
          summary:
            'The last `spotlight maintenance check` ran on 5c7d8e9, not on 9e1f2a3. Nothing shows that this fix removes the pattern’s cause: commit the fix, run the check, and push.',
          at: hoursAgo(2),
        },
      ],
    }),
    corrections: [
      correction({
        id: 'correction_slow_fixtures_1',
        taskId: 'task_retries',
        source: 'review-comment',
        text: 'The migration fixtures rebuild the schema for every test. That is why they time out under load.',
        at: daysAgo(3),
        checked: 'caught',
      }),
    ],
  },
  [USAGE_PATTERN_ID]: {
    pattern: usagePattern({
      id: USAGE_PATTERN_ID,
      key: `usage:cost-outlier:${BUILD_STATION_ID}`,
      summary:
        'Implementation costs $0.84 per accepted run, 2.6× its baseline of $0.32',
      stationId: BUILD_STATION_ID,
      state: 'surfaced',
      rank: 1.3125,
      seen: 10,
      tasks: 4,
      finding: {
        proposal: null,
        prose: prose({
          headline: 'Implementation runs cost 2.6 times their baseline',
          paragraphs: [
            'An accepted run at @{Implementation} costs [$0.84] over the last 10 runs. The baseline is [$0.32] over the 30 runs before, and the limit is [$0.64], 2 times the baseline. [10] of 10 runs were accepted.',
            'On average a run uses [412.0k] cache read, [2.0k] cache write, [12.0k] input and [800] output tokens. Most runs use [claude-opus-4-5] at [high] effort.',
          ],
          examplesLead: 'Most expensive runs',
        }),
        facts: [
          {
            label: 'Cost per successful run',
            value: '$0.84 over the last 10 runs',
          },
          { label: 'Baseline', value: '$0.32 over the 30 runs before' },
          { label: 'Accepted runs', value: '10 of 10' },
          { label: 'Input tokens', value: '12.0k per run' },
          { label: 'Output tokens', value: '800 per run' },
          { label: 'Cache read tokens', value: '412.0k per run' },
          { label: 'Cache write tokens', value: '2.0k per run' },
          { label: 'Model', value: 'claude-opus-4-5, claude-sonnet-4-5' },
          { label: 'Effort', value: 'high' },
        ],
        examples: [
          {
            runId: 'run_build_costly',
            taskTitle: 'Rework the search index',
            beganAt: hoursAgo(3),
            note: '$3.10, accepted',
            output: null,
            failedTests: [],
          },
          {
            runId: 'run_build_retry',
            taskTitle: 'Retry failed webhooks',
            beganAt: hoursAgo(5),
            note: '$1.42, accepted',
            output: null,
            failedTests: [],
          },
          {
            runId: 'run_build_docs',
            taskTitle: 'Update the API docs',
            beganAt: hoursAgo(9),
            note: '$0.97, accepted',
            output: null,
            failedTests: [],
          },
        ],
      },
    }),
    corrections: [],
  },
  [UNUSED_SKILL_PATTERN_ID]: {
    pattern: usagePattern({
      id: UNUSED_SKILL_PATTERN_ID,
      key: `usage:unused-skill:${BUILD_STATION_ID}:our-migrations`,
      detector: 'unused-skill',
      summary:
        'Implementation had the skill our-migrations on 34 runs in a row, and none of them read it',
      stationId: BUILD_STATION_ID,
      state: 'surfaced',
      rank: 34 / 30,
      seen: 34,
      tasks: 9,
      finding: {
        prose: prose({
          headline: 'Implementation runs do not read the our-migrations skill',
          paragraphs: [
            'The last [34] runs at @{Implementation} had the skill [our-migrations], and none of them read it. The limit is 30 runs in a row on 2 tasks.',
          ],
          examplesLead: 'Latest runs',
        }),
        proposal: null,
        facts: [
          { label: 'Skill', value: 'our-migrations' },
          { label: 'Runs with the skill', value: '34' },
          { label: 'Runs that read it', value: '0 of 34' },
        ],
        examples: [
          {
            runId: 'run_build_costly',
            taskTitle: 'Rework the search index',
            beganAt: hoursAgo(3),
            note: 'Accepted, did not read our-migrations',
            output: null,
            failedTests: [],
          },
          {
            runId: 'run_build_retry',
            taskTitle: 'Retry failed webhooks',
            beganAt: hoursAgo(7),
            note: 'Not accepted, did not read our-migrations',
            output: null,
            failedTests: [],
          },
        ],
      },
    }),
    corrections: [],
  },
  [CONTEXT_PATTERN_ID]: {
    pattern: usagePattern({
      id: CONTEXT_PATTERN_ID,
      key: `usage:context-pressure:${BUILD_STATION_ID}`,
      detector: 'context-pressure',
      summary:
        'Implementation used 80% or more of the context window on 7 of the last 10 runs, with a median of 86%',
      stationId: BUILD_STATION_ID,
      state: 'surfaced',
      rank: 70 / 50,
      seen: 10,
      tasks: 6,
      finding: {
        prose: prose({
          headline:
            'Implementation runs often use 80% or more of the context window',
          paragraphs: [
            'At @{Implementation}, [7] of the last 10 runs used [80%] or more of the context window. The median use is [86%]. The limit is 50% of the runs.',
            'The fullest run used [97%] of its window, [194k] of [200k] tokens. The context window is [200k] tokens. The runs use [claude-sonnet-4-5].',
          ],
          share: { part: 'Context used', rest: 'Free', percent: 86 },
          proposal:
            'Split the station, shorten its prompt, or move detail into a skill.',
          examplesLead: 'Fullest runs',
        }),
        proposal:
          'Split the station, shorten its prompt, or move detail into a skill',
        facts: [
          { label: 'Runs over 80% of the context window', value: '7 of 10' },
          { label: 'Median context use', value: '86%' },
          { label: 'Highest context use', value: '97%, 194k of 200k tokens' },
          { label: 'Context window', value: '200k tokens' },
          { label: 'Model', value: 'claude-sonnet-4-5' },
        ],
        examples: [
          {
            runId: 'run_build_costly',
            taskTitle: 'Rework the search index',
            beganAt: hoursAgo(3),
            note: '97% of a 200k token context window, accepted',
            output: null,
            failedTests: [],
          },
          {
            runId: 'run_build_retry',
            taskTitle: 'Retry failed webhooks',
            beganAt: hoursAgo(7),
            note: '91% of a 200k token context window, not accepted',
            output: null,
            failedTests: [],
          },
        ],
      },
    }),
    corrections: [],
  },
  [HAND_OFF_PATTERN_ID]: {
    pattern: usagePattern({
      id: HAND_OFF_PATTERN_ID,
      key: `usage:hand-off-bounce:${BUILD_STATION_ID}:${REVIEW_STATION_ID}`,
      summary:
        'Review sent work from Implementation back on 4 tasks in the last 14 days',
      type: 'process',
      detector: 'hand-off-bounce',
      filesTo: 'team',
      stationId: BUILD_STATION_ID,
      state: 'fixing',
      fixingSince: hoursAgo(1),
      route: {
        kind: 'team',
        taskId: null,
        proposalId: null,
        revisionId: null,
        retirementId: null,
        pullRequest: null,
      },
      settling: {
        window: 'time',
        runs: 0,
        tasks: 0,
        settlesAt: daysAgo(-14),
      },
      rank: 4 / 3,
      seen: 5,
      tasks: 4,
      finding: {
        prose: prose({
          headline: 'Code Review sends work from Implementation back',
          paragraphs: [
            '@{Code Review} sent work from @{Implementation} back on [4] tasks in the last 14 days. It sent back [5] runs in all. The limit is 3 tasks.',
            '[2] of 5 runs give a reason. The latest reason is “[The new route has no tests]”.',
          ],
          proposal:
            'Agree on what work from [Implementation] must have before [Code Review] takes it.',
          examplesLead: 'Runs sent back',
        }),
        proposal:
          'Agree on what work from Implementation must have before Review takes it',
        facts: [
          { label: 'Passed on by', value: 'Implementation' },
          { label: 'Sent back by', value: 'Review' },
          { label: 'Tasks sent back', value: '4 in the last 14 days' },
          { label: 'Runs sent back', value: '5' },
          { label: 'Reasons given', value: '2 of 5' },
        ],
        examples: [
          {
            runId: 'run_review_migration',
            taskTitle: 'Migrate user settings',
            beganAt: hoursAgo(11),
            note: '“The migration is missing, so the new column never ships.”',
            output: null,
            failedTests: [],
          },
          {
            runId: 'run_review_tests',
            taskTitle: 'Fix flaky login tests',
            beganAt: hoursAgo(15),
            note: '“## Review: send back **No tests for the new endpoint.** Add one for `POST /retries`…”',
            output: null,
            failedTests: [],
          },
          {
            runId: 'run_review_billing',
            taskTitle: 'Billing export',
            beganAt: hoursAgo(19),
            note: 'Sent back with no reason given',
            output: null,
            failedTests: [],
          },
        ],
      },
    }),
    corrections: [],
  },
  [CHECKS_PATTERN_ID]: {
    pattern: usagePattern({
      id: CHECKS_PATTERN_ID,
      key: `usage:checks-after-hand-over:${BUILD_STATION_ID}:["acme/api","npm test"]`,
      summary:
        'Implementation hands over work that fails npm test in acme/api, on 4 tasks in 14 days',
      type: 'codebase',
      detector: 'checks-after-hand-over',
      filesTo: 'task',
      stationId: BUILD_STATION_ID,
      state: 'surfaced',
      rank: 4 / 3,
      seen: 5,
      tasks: 4,
      finding: {
        prose: prose({
          headline: 'Implementation hands over work that fails npm test',
          paragraphs: [
            'Work that @{Implementation} hands over fails [npm test] in [acme/api]. The check failed after hand-over in [5] runs on [4] tasks in 14 days. The limit is 3 tasks.',
            'The failed tests are [test/db-owner.test.ts > incident owner columns > migrates an old-schema db, and is idempotent] on [3] tasks.',
          ],
          proposal:
            'Find out why the same tests fail on different tasks, and fix the tests or the code they test. The tests are [test/db-owner.test.ts > incident owner columns > migrates an old-schema db, and is idempotent]. Tests that fail on work that does not touch them often depend on time, order or machine load.',
          examplesLead: 'Runs that failed the check',
        }),
        proposal:
          'Find out why the same tests fail on different tasks, and fix the tests or the code they test: test/db-owner.test.ts > incident owner columns > migrates an old-schema db, and is idempotent. Tests that fail on work that does not touch them often depend on time, order or machine load',
        facts: [
          { label: 'Check', value: 'npm test' },
          { label: 'Repository', value: 'acme/api' },
          {
            label: 'Failed after hand-over',
            value: '5 runs on 4 tasks in 14 days',
          },
          {
            label: 'Failed tests',
            value:
              'test/db-owner.test.ts > incident owner columns > migrates an old-schema db, and is idempotent (on 3 tasks)',
          },
          {
            label: 'Tasks',
            value:
              'Retry webhook deliveries, Billing export, Settings page and 1 more',
          },
        ],
        examples: [
          {
            runId: 'run_build_webhooks',
            taskTitle: 'Sign webhook payloads',
            beganAt: hoursAgo(23),
            note: 'Failed after hand-over',
            output: [
              'FAIL test/db-owner.test.ts > incident owner columns > migrates an old-schema db, and is idempotent',
              'TestTimeoutError: Test timed out in 5000ms.',
              '❯ test/db-owner.test.ts:92:3',
              'Tests 1 failed | 763 passed (764)',
            ].join('\n'),
            failedTests: [
              'test/db-owner.test.ts > incident owner columns > migrates an old-schema db, and is idempotent',
            ],
          },
          {
            runId: 'run_build_billing',
            taskTitle: 'Billing export',
            beganAt: hoursAgo(27),
            note: 'Failed after hand-over. The output Spotlight keeps does not show the failure: it keeps only the end of the output',
            output: [
              '✓ src/contrast.test.ts (3 tests) 81ms',
              'Test Files 12 passed (12)',
              'Tests 284 passed (284)',
            ].join('\n'),
            failedTests: [],
          },
        ],
      },
    }),
    corrections: [],
  },
  [TOOL_CALL_PATTERN_ID]: {
    pattern: usagePattern({
      id: TOOL_CALL_PATTERN_ID,
      key: `usage:failing-tool-call:${BUILD_STATION_ID}:["Bash","npm run db:migrate","Error: connect ECONNREFUSED N:N"]`,
      summary:
        'Implementation runs fail npm run db:migrate on 3 tasks in 14 days: Error: connect ECONNREFUSED 127.0.0.1:5432',
      type: 'codebase',
      detector: 'failing-tool-call',
      filesTo: 'task',
      stationId: BUILD_STATION_ID,
      state: 'surfaced',
      rank: 1,
      seen: 4,
      tasks: 3,
      finding: {
        prose: prose({
          headline: 'Implementation runs fail npm run db:migrate on 3 tasks',
          paragraphs: [
            'Runs at @{Implementation} call [npm run db:migrate] and it fails [9] times in [4] runs on [3] tasks in 14 days. The limit is 3 tasks. [1] of 5 run attempts could not be read. Spotlight counts them as not failing.',
            'The last error is [Error: connect ECONNREFUSED 127.0.0.1:5432]. After the first failure, the median run takes [14] more steps. These steps cost [$1.86] in 4 runs.',
          ],
          proposal:
            'Fix what makes [npm run db:migrate] fail in the runs. Look at the tool config, a setup step, or how the repository says to use it.',
          examplesLead: 'Runs that failed',
        }),
        proposal:
          'Fix what makes npm run db:migrate fail in the runs: the tool config, a setup step, or how the repository says to use it',
        facts: [
          { label: 'Tool', value: 'Bash' },
          { label: 'Command', value: 'npm run db:migrate' },
          {
            label: 'Error',
            value: 'Error: connect ECONNREFUSED 127.0.0.1:5432',
          },
          {
            label: 'Failed calls',
            value: '9 in 4 runs on 3 tasks in 14 days',
          },
          {
            label: 'Steps after the first failure',
            value: '14 per run, median',
          },
          { label: 'Cost after the first failure', value: '$1.86 over 4 runs' },
          {
            label: 'Attempts not read',
            value:
              '1 of 5 run attempts could not be read, counted as not failing',
          },
          {
            label: 'Tasks',
            value: 'Retry webhook deliveries, Billing export, Settings page',
          },
        ],
        examples: [
          {
            runId: 'run_build_webhooks',
            taskTitle: 'Sign webhook payloads',
            beganAt: hoursAgo(31),
            note: 'Failed, then 17 more steps and $0.62',
            output: null,
            failedTests: [],
          },
          {
            runId: 'run_build_billing',
            taskTitle: 'Billing export',
            beganAt: hoursAgo(80),
            note: 'Failed, then 11 more steps and $0.41',
            output: null,
            failedTests: [],
          },
        ],
      },
    }),
    corrections: [],
  },
  [UNAPPLIED_FIX_PATTERN_ID]: {
    pattern: usagePattern({
      id: UNAPPLIED_FIX_PATTERN_ID,
      key: `usage:failing-tool-call:${BUILD_STATION_ID}:["bash",null,"No such tool available: bash"]`,
      summary:
        'Implementation runs fail bash on 6 tasks in 14 days: No such tool available: bash. Tool names are case-sensitive',
      type: 'codebase',
      detector: 'failing-tool-call',
      filesTo: 'task',
      stationId: BUILD_STATION_ID,
      state: 'surfaced',
      rank: 2,
      seen: 6,
      tasks: 6,
      surfacedAt: hoursAgo(3),
      configFix: {
        mergedAt: daysAgo(4),
        files: ['skills/core/tidepool-conventions/SKILL.md'],
        unappliedAt: hoursAgo(3),
        unappliedParts: [{ kind: 'skill', key: 'tidepool-conventions' }],
      },
      finding: {
        prose: prose({
          headline: 'Implementation runs fail bash on 6 tasks',
          paragraphs: [
            'Runs at @{Implementation} call [bash] and it fails [8] times in [6] runs on [6] tasks in 14 days. The limit is 3 tasks.',
            'The last error is [No such tool available: bash. Tool names are case-sensitive].',
          ],
          proposal:
            'Fix what makes [bash] fail in the runs. Look at the tool config, a setup step, or how the repository says to use it.',
          examplesLead: 'Runs that failed',
        }),
        proposal:
          'Fix what makes bash fail in the runs: the tool config, a setup step, or how the repository says to use it',
        facts: [
          { label: 'Tool', value: 'bash' },
          {
            label: 'Error',
            value:
              'No such tool available: bash. Tool names are case-sensitive',
          },
          {
            label: 'Failed calls',
            value: '8 in 6 runs on 6 tasks in 14 days',
          },
        ],
        examples: [],
      },
    }),
    corrections: [],
  },
  [RETRY_LOOP_PATTERN_ID]: {
    pattern: usagePattern({
      id: RETRY_LOOP_PATTERN_ID,
      key: `usage:retry-loop:${BUILD_STATION_ID}:["Bash","gh run view"]`,
      summary:
        'Implementation runs repeat gh run view up to 7 times in a row on 3 tasks in 14 days',
      type: 'codebase',
      detector: 'retry-loop',
      filesTo: 'task',
      stationId: BUILD_STATION_ID,
      state: 'surfaced',
      rank: 1,
      seen: 4,
      tasks: 3,
      finding: {
        prose: prose({
          headline:
            'Implementation runs repeat gh run view up to 7 times in a row',
          paragraphs: [
            'Runs at @{Implementation} repeat [gh run view] on [3] tasks in 14 days. They do it in [5] loops over [4] runs, and the longest loop has [7] calls in a row. The limit is 3 calls in a row on 3 tasks.',
            'The repeated input is [{"command":"gh run view 19283746501 --log-failed"}]. The loops make [25] calls, and the median run makes [6]. They cost [$0.94] in 4 runs.',
          ],
          proposal:
            'Make [gh run view] say what to change when it does not give the agents what they need. Or add a guard that stops the repeat.',
          examplesLead: 'Runs that looped',
        }),
        proposal:
          'Make gh run view say what to change when it does not give the agents what they need, or add a guard that stops the repeat',
        facts: [
          { label: 'Tool', value: 'Bash' },
          { label: 'Command', value: 'gh run view' },
          {
            label: 'Repeated input',
            value: '{"command":"gh run view 19283746501 --log-failed"}',
          },
          {
            label: 'Loops',
            value:
              '5 of 3 or more calls in a row, in 4 runs on 3 tasks in 14 days',
          },
          {
            label: 'Calls in a row',
            value: '7, 5, 4 and 3, the longest loop of each run',
          },
          {
            label: 'Calls in the loops',
            value: '25 in 4 runs, 6 per run, median',
          },
          { label: 'Cost in the loops', value: '$0.94 over 4 runs' },
          {
            label: 'Tasks',
            value: 'Retry webhook deliveries, Billing export, Settings page',
          },
        ],
        examples: [
          {
            runId: 'run_build_webhooks',
            taskTitle: 'Sign webhook payloads',
            beganAt: hoursAgo(31),
            note: 'Called gh run view 7 times in a row, 10 calls in 2 loops and $0.37',
            output: null,
            failedTests: [],
          },
          {
            runId: 'run_build_billing',
            taskTitle: 'Billing export',
            beganAt: hoursAgo(80),
            note: 'Called gh run view 4 times in a row, 4 calls in 1 loop and $0.18',
            output: null,
            failedTests: [],
          },
        ],
      },
    }),
    corrections: [],
  },
  [REDISCOVERY_PATTERN_ID]: {
    pattern: usagePattern({
      id: REDISCOVERY_PATTERN_ID,
      key: `usage:rediscovery:${BUILD_STATION_ID}`,
      summary:
        'Implementation runs read src/billing/invoices.ts and 2 more before their first change in 77% of the last 30 runs',
      type: 'memory',
      detector: 'rediscovery',
      filesTo: 'memory',
      stationId: BUILD_STATION_ID,
      state: 'surfaced',
      rank: 1,
      seen: 30,
      tasks: 9,
      finding: {
        prose: prose({
          headline:
            'Implementation runs read the same things before they change anything',
          paragraphs: [
            'Runs at @{Implementation} read [src/billing/invoices.ts], [Grep "chargeCustomer"] and [docs/billing.md] before their first change. The most repeated read is in [77%] of the last 30 runs, and [25] of 30 runs make one or more of these reads. The limit is 60% of the runs on 3 tasks.',
            'Before their first change, these runs make [14] calls, median. That costs [$0.21] per run, median.',
          ],
          proposal:
            'Add what these reads find to the team memory, so that the runs know where to start. Check the draft before you approve it.',
          examplesLead: 'Runs that read them first',
        }),
        proposal:
          'Remember where the runs start, and add what these files hold to the memory before you approve it',
        facts: [
          {
            label: 'Read before the first change',
            value:
              'src/billing/invoices.ts in 23 of 30 runs, Grep "chargeCustomer" in 21 of 30 runs and docs/billing.md in 19 of 30 runs',
          },
          {
            label: 'Runs that repeat them',
            value:
              '25 of the last 30 runs make one or more of these reads before they change anything',
          },
          {
            label: 'Calls before the first change',
            value: '14 per run, median',
          },
          {
            label: 'Cost before the first change',
            value: '$0.21 per run, median over 25 runs',
          },
        ],
        examples: [
          {
            runId: 'run_build_billing',
            taskTitle: 'Billing export',
            beganAt: hoursAgo(20),
            note: 'Read src/billing/invoices.ts, Grep "chargeCustomer" and docs/billing.md in 16 calls and $0.24 before its first change',
            output: null,
            failedTests: [],
          },
          {
            runId: 'run_build_webhooks',
            taskTitle: 'Sign webhook payloads',
            beganAt: hoursAgo(52),
            note: 'Read src/billing/invoices.ts and docs/billing.md in 11 calls and $0.17 before its first change',
            output: null,
            failedTests: [],
          },
        ],
      },
    }),
    corrections: [],
  },
  [WASTED_ORDER_PATTERN_ID]: {
    pattern: usagePattern({
      id: WASTED_ORDER_PATTERN_ID,
      key: `usage:wasted-order:${BUILD_STATION_ID}:["search","Grep","chargeCustomer","Read","docs/billing.md"]`,
      summary:
        'Implementation runs search Grep "chargeCustomer" before Read docs/billing.md names it, in 63% of the last 30 runs',
      type: 'station',
      detector: 'wasted-order',
      filesTo: 'search',
      stationId: BUILD_STATION_ID,
      state: 'surfaced',
      rank: 1,
      seen: 30,
      tasks: 8,
      finding: {
        prose: prose({
          headline: 'Implementation runs look up what a later call gives them',
          paragraphs: [
            '[19] of the last 30 runs at @{Implementation} search for [chargeCustomer] with [Grep] first. A later call to [Read docs/billing.md] gives the same thing. That is [63%] of the runs, on [7] tasks. The limit is 50% of the runs.',
            'The median run makes [9] calls between the lookup and the later call. These calls cost [$0.11] in the median run.',
          ],
          proposal:
            'Change the station prompt so that the agents call [Read docs/billing.md] first, before they search for [chargeCustomer] with [Grep].',
          examplesLead: 'Runs that looked up first',
        }),
        proposal:
          'Change the station prompt so that the agents call Read docs/billing.md first, before they search Grep "chargeCustomer"',
        facts: [
          { label: 'Lookup', value: 'Grep "chargeCustomer"' },
          { label: 'Named later by', value: 'Read docs/billing.md' },
          {
            label: 'Runs that show it',
            value: '19 of the last 30 runs, on 7 tasks',
          },
          {
            label: 'Calls between the lookup and the later call',
            value: '9 per run, median, 181 in all',
          },
          {
            label: 'Cost between the lookup and the later call',
            value: '$0.11 per run, median over 19 runs, $2.06 in all',
          },
        ],
        examples: [
          {
            runId: 'run_build_billing',
            taskTitle: 'Billing export',
            beganAt: hoursAgo(20),
            note: 'Searched Grep "chargeCustomer" at step 6, then Read docs/billing.md named it at step 17, after 11 calls and $0.13',
            output: null,
            failedTests: [],
          },
          {
            runId: 'run_build_webhooks',
            taskTitle: 'Sign webhook payloads',
            beganAt: hoursAgo(52),
            note: 'Searched Grep "chargeCustomer" at step 3, then Read docs/billing.md named it at step 10, after 7 calls and $0.08',
            output: null,
            failedTests: [],
          },
        ],
      },
    }),
    corrections: [],
  },
  [MEMORY_PATTERN_ID]: {
    pattern: usagePattern({
      id: MEMORY_PATTERN_ID,
      key: `usage:ineffective-memory:${BUILD_STATION_ID}:memory_billing`,
      summary: 'M-41 does not help runs at Implementation',
      type: 'memory',
      detector: 'ineffective-memory',
      filesTo: 'memory-change',
      stationId: BUILD_STATION_ID,
      state: 'surfaced',
      rank: 2,
      seen: 20,
      tasks: 5,
      finding: {
        prose: prose({
          headline: 'Implementation runs do worse with the memory M-41',
          paragraphs: [
            'The memory [M-41] says “[Leave billing-retries alone while billing is being…]” It briefed [20] of the last 60 runs at @{Implementation}. [4] of these runs were accepted with no correction. That is [20%]. Without the memory, [28] of [37] runs were accepted with no correction. That is [76%]. To help, a memory must raise the accepted share by [10 points] or more.',
            'With 95% confidence, the memory lowers the accepted share by [28.9] points or more. The agents read the memory during [3] of the last 60 runs.',
          ],
          examplesLead: 'Runs briefed with it',
        }),
        proposal: null,
        facts: [
          {
            label: 'Memory',
            value: 'M-41: Leave billing-retries alone while billing is being…',
          },
          {
            label: 'Accepted with no correction when briefed with it',
            value: '4 of 20 runs (20%)',
          },
          {
            label: 'Accepted with no correction without it',
            value: '28 of 37 runs since it was approved (76%)',
          },
          { label: 'Difference', value: '56 points lower' },
          { label: 'At best', value: '28.9 points lower, with 95% confidence' },
          { label: 'Briefed', value: 'In 20 of the last 60 runs' },
          { label: 'Read during the run', value: 'In 3 of the last 60 runs' },
        ],
        examples: [
          {
            runId: 'run_retries_2',
            taskTitle: 'Retry failed jobs',
            beganAt: hoursAgo(2),
            note: 'Not accepted, briefed with it',
            output: null,
            failedTests: [],
          },
          {
            runId: 'run_build_retry',
            taskTitle: 'Retry failed webhooks',
            beganAt: hoursAgo(5),
            note: 'Not accepted, briefed with it',
            output: null,
            failedTests: [],
          },
          {
            runId: 'run_build_docs',
            taskTitle: 'Update the API docs',
            beganAt: hoursAgo(9),
            note: 'Not accepted, briefed with it',
            output: null,
            failedTests: [],
          },
        ],
      },
    }),
    corrections: [],
  },
  [SLOW_SETUP_PATTERN_ID]: {
    pattern: usagePattern({
      id: SLOW_SETUP_PATTERN_ID,
      key: `usage:slow-setup:${BUILD_STATION_ID}`,
      summary:
        'Implementation runs spend 64% of their time in setup, 2m 41s per run over the last 20 runs',
      type: 'codebase',
      detector: 'slow-setup',
      filesTo: 'task',
      stationId: BUILD_STATION_ID,
      state: 'surfaced',
      rank: 64 / 50,
      seen: 20,
      tasks: 7,
      finding: {
        proposal:
          'Make setup faster with a warm image, a cached install or a smaller checkout',
        prose: prose({
          headline:
            'Implementation runs spend more than 50% of their time in setup',
          paragraphs: [
            'Setup takes [2m 41s] of a [4m 12s] run at @{Implementation}, median over the last 20 runs. The limit is [50%] of the run, and [16] of 20 runs reach it. [2] more runs never reached the agent or could not be read, so the median leaves them out.',
            'The slowest setup step is [setup] at [2m 5s], then [restore] at [22s] and [prepare] at [17s].',
          ],
          share: { part: 'Setup', rest: 'Rest of the run', percent: 64 },
          proposal:
            'Make the [setup] step faster with a warm image, a cached install or a smaller checkout.',
          examplesLead: 'Slowest runs',
        }),
        facts: [
          { label: 'Setup time', value: '2m 41s per run, median' },
          {
            label: 'Share of wall time',
            value: '64% per run, median over the last 20 runs',
          },
          { label: 'Wall time', value: '4m 12s per run, median' },
          {
            label: 'Slowest setup steps',
            value: 'setup 2m 5s, restore 22s, prepare 17s',
          },
          {
            label: 'Runs mostly in setup',
            value: '16 of 20 spent 50% or more of their time in setup',
          },
          {
            label: 'Runs not timed',
            value:
              '2 of 22 runs never reached the agent or could not be read, left out',
          },
        ],
        examples: [
          {
            runId: 'run_build_webhooks',
            taskTitle: 'Sign webhook payloads',
            beganAt: hoursAgo(31),
            note: 'Setup took 4m 2s of 5m 10s, 78%',
            output: null,
            failedTests: [],
          },
          {
            runId: 'run_build_billing',
            taskTitle: 'Billing export',
            beganAt: hoursAgo(80),
            note: 'Setup took 3m 48s of 6m 1s, 63%',
            output: null,
            failedTests: [],
          },
          {
            runId: 'run_build_settings',
            taskTitle: 'Settings page',
            beganAt: hoursAgo(102),
            note: 'Setup took 3m 30s of 5m 2s, 70%',
            output: null,
            failedTests: [],
          },
        ],
      },
    }),
    corrections: [],
  },
  [WATCHED_REMOVAL_PATTERN_ID]: {
    pattern: removedSkill({
      id: WATCHED_REMOVAL_PATTERN_ID,
      stationId: BUILD_STATION_ID,
      station: 'Implementation',
      skill: 'deploy-runbook',
      verdictWait: {
        pullRequest: 'https://github.com/acme/delivery-config/pull/384',
        mergedAt: daysAgo(8),
        verdictBy: daysAgo(-20),
        says: "Spotlight cannot count this pattern on each run, so it waits up to 28 days for Insights to measure the station's runs after the change, to catch harm.",
      },
      changeVerdict: null,
    }),
    corrections: [],
  },
  [UNEXERCISED_REMOVAL_PATTERN_ID]: {
    pattern: removedSkill({
      id: UNEXERCISED_REMOVAL_PATTERN_ID,
      stationId: REVIEW_STATION_ID,
      station: 'Code Review',
      skill: 'small-pull-requests',
      verdictWait: null,
      changeVerdict: {
        pullRequest: 'https://github.com/acme/delivery-config/pull/462',
        mergedAt: daysAgo(30),
        endedAt: daysAgo(2),
        outcome: 'not-exercised',
        confidence: 'low',
        counts: 'station-outcome',
        before: null,
        after: null,
        afterDays: 28,
        says: 'Not exercised: no run at the station in the 28 days after the change, so the harm watch checked nothing.',
      },
    }),
    corrections: [],
  },
});

export const patternRecords = perWorld((kind): Record<string, PatternRecord> =>
  kind === 'empty' ? {} : seed(),
);

const MAX_OPEN = 2;

const passingOn = (station: string): string =>
  `${station} can't open pull requests; its fixes reach one only through Code Review.`;

export const lineMaintenanceOf = (
  lineId: string,
  records: readonly PatternRecord[],
): LineMaintenanceResponseDto => {
  const patterns = records
    .map((each) => each.pattern)
    .filter((each) => each.lineId === lineId);

  const needsStation = lineId === INCIDENTS_ID;
  const noRunsBefore = lineId === INCIDENTS_ID;

  return {
    lineId,
    enabled: true,
    automatic: false,
    searches: false,
    maxOpen: MAX_OPEN,
    searchMaxOpen: 1,
    open: patterns.filter((each) => each.state === 'filed').length,
    station: needsStation ? null : 'Implementation',
    needsStation,
    stationDelivers: needsStation ? null : 'passing-on',
    stationWarning: needsStation ? null : passingOn('Implementation'),
    correctionRate: noRunsBefore
      ? { before: null, after: 0.02 }
      : { before: 0.31, after: 0.18 },
    withoutRun: 0,
    measures: {
      filed: patterns.filter((each) => each.route !== null).length,
      dismissed: patterns.filter((each) => each.state === 'dismissed').length,
      merged: patterns.filter((each) => each.state === 'fixing').length,
      closed: 0,
      caught: 3,
      checked: 3,
    },
    patterns,
  };
};

// Whether the person signed in may change what the team learned; a story sets it.
export const patternViewer = perWorld(() => ({ mayChange: true }));

const filingBlockOf = (
  pattern: Pattern,
  records: readonly PatternRecord[],
): PatternDetail['filingBlock'] => {
  if (!patternViewer().mayChange) {
    return 'may-not-file';
  }

  const filesNow =
    pattern.state === 'watching' && pattern.source === 'corrections';

  if (pattern.state !== 'surfaced' && !filesNow) {
    return 'not-waiting';
  }
  if (pattern.type !== 'codebase') {
    return null;
  }

  const line = lineMaintenanceOf(pattern.lineId, records);

  if (line.station === null) {
    return 'no-station';
  }

  return line.open >= line.maxOpen ? 'slots-full' : null;
};

export const patternDetailOf = (
  record: PatternRecord,
  records: readonly PatternRecord[],
): PatternDetail => {
  const filingBlock = filingBlockOf(record.pattern, records);

  return record.pattern.source === 'usage'
    ? {
        source: 'usage',
        pattern: record.pattern,
        filingBlock,
        mayChange: patternViewer().mayChange,
        fixLandedAgain: null,
      }
    : {
        source: 'corrections',
        pattern: record.pattern,
        filingBlock,
        mayChange: patternViewer().mayChange,
        fixLandedAgain: null,
        corrections: record.corrections,
      };
};

const TASK_TITLES: Partial<Record<string, string>> = {
  'checks-after-hand-over': 'Stop handing over work that fails its check',
  'failing-tool-call': 'Stop a tool call that keeps failing',
  'retry-loop': 'Stop a retry loop',
};

const taskTitleOf = (pattern: Pattern): string =>
  pattern.source === 'corrections'
    ? `Stop a repeated correction: ${pattern.summary}`
    : `${TASK_TITLES[pattern.detector] ?? 'Fix a usage pattern'}: ${pattern.summary}`;

export const patternTaskDraftOf = (
  record: PatternRecord,
): PatternTaskDraftResponseDto => ({
  title: taskTitleOf(record.pattern),
  description: [
    record.pattern.source === 'corrections'
      ? `People corrected the agents on this line ${record.pattern.seen} times on ${record.pattern.tasks} tasks for the same thing:`
      : 'The runs on this line show a usage pattern:',
    record.pattern.summary,
    '## What to change',
    'Make the mistake impossible to repeat: a check that fails on it, a change to the code that removes the cause, or documentation in the repository.',
  ].join('\n\n'),
  stationId: BUILD_STATION_ID,
  addressed:
    record.pattern.source === 'corrections' ? record.pattern.addressed : null,
  stations: [
    {
      id: 'station_spec',
      name: 'Spec',
      delivers: 'passing-on',
      note: passingOn('Spec'),
    },
    {
      id: BUILD_STATION_ID,
      name: 'Implementation',
      delivers: 'passing-on',
      note: passingOn('Implementation'),
    },
    {
      id: REVIEW_STATION_ID,
      name: 'Code Review',
      delivers: 'itself',
      note: null,
    },
  ],
});

export const groupingSpendOf = (): GroupingSpendResponseDto => ({
  month: '2026-11',
  spentUsd: 0.42,
  capUsd: 5,
  unpriced: 0,
  estimated: 0,
  lines: 1,
  heldTasks: 0,
  heldUntil: null,
});
