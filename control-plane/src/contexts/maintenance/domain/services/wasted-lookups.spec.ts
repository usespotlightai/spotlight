import {
  DIGEST_LIMITS,
  RunDigest,
} from '@maintenance/domain/aggregates/run-digest.aggregate';
import {
  MIN_LOOKUP_KEY_LENGTH,
  namesLookup,
  wastedLookupsOf,
} from '@maintenance/domain/services/wasted-lookups';
import { DIGEST_SHAPE } from '@maintenance/domain/value-objects/digest-shape';
import type {
  CallOutput,
  TrailAttempt,
  TrailCall,
  TrailSpend,
} from '@maintenance/domain/value-objects/run-trail';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-11-30T12:00:00.000Z');

const at = (seconds: number): Date => new Date(NOW.getTime() + seconds * 1000);

const output = (head: string, more: Partial<CallOutput> = {}): CallOutput => ({
  head,
  omittedLines: 0,
  tail: '',
  failureLines: [],
  ...more,
});

const call = (change: Partial<TrailCall> = {}): TrailCall => ({
  step: 0,
  journalStep: 0,
  subagentId: null,
  server: null,
  tool: 'Read',
  kind: 'read',
  title: 'Read',
  paths: [],
  input: null,
  inputCut: false,
  output: null,
  failed: false,
  startedAt: at(0),
  ...change,
});

const read = (path: string, step: number, shown = ''): TrailCall =>
  call({
    paths: [path],
    journalStep: step,
    startedAt: at(step),
    output: shown === '' ? null : output(shown),
  });

const search = (pattern: string, step: number, shown = ''): TrailCall =>
  call({
    tool: 'Grep',
    kind: 'search',
    title: 'Grep',
    input: JSON.stringify({ pattern, path: '/workspace/repo' }),
    journalStep: step,
    startedAt: at(step),
    output: shown === '' ? null : output(shown),
  });

const shell = (command: string, step: number, shown = ''): TrailCall =>
  call({
    tool: 'Bash',
    kind: 'execute',
    title: command,
    input: JSON.stringify({ command }),
    journalStep: step,
    startedAt: at(step),
    output: shown === '' ? null : output(shown),
  });

const skill = (name: string, step: number, shown: string): TrailCall =>
  call({
    tool: 'Skill',
    kind: 'other',
    title: name,
    input: JSON.stringify({ skill: name }),
    journalStep: step,
    startedAt: at(step),
    output: output(shown),
  });

const spent = (
  seconds: number,
  amount: number,
  session = 'root',
): TrailSpend => ({
  at: at(seconds),
  session,
  subagentId: session === 'root' ? null : session,
  cost: { amount, currency: 'USD' },
});

const attempt = (
  calls: readonly TrailCall[],
  spending: readonly TrailSpend[] = [],
): TrailAttempt => ({ steps: calls.length, calls, spending, timing: null });

const path = (target: string) => ({ kind: 'read' as const, target });

const query = (target: string) => ({ kind: 'search' as const, target });

describe('what names a path that was read', () => {
  it('names a path at a path boundary, whatever the workspace or task folder before it', () => {
    for (const text of [
      'see repo/src/app-config.ts for the routes',
      'see /workspace/repo/src/app-config.ts',
      'see /workspace/task-abc123/repo/src/app-config.ts',
      'see ./repo/src/app-config.ts',
      '`repo/src/app-config.ts`',
      '"repo/src/app-config.ts"',
      'repo/src/app-config.ts:12: export const routes',
      'It is in repo/src/app-config.ts.',
    ]) {
      expect({
        text,
        names: namesLookup(text, path('repo/src/app-config.ts')),
      }).toEqual({ text, names: true });
    }
  });

  it('does not name a longer path, another folder or another case', () => {
    for (const text of [
      'repo/src/app-config.tsx',
      'repo/src/app-config.ts.bak',
      'other/repo/src/app-config.ts',
      'repo/src/app-config.ts/index.ts',
      'myrepo/src/app-config.ts',
      'REPO/src/app-config.ts',
    ]) {
      expect({
        text,
        names: namesLookup(text, path('repo/src/app-config.ts')),
      }).toEqual({ text, names: false });
    }
  });
});

describe('what names a search', () => {
  it('names the searched text as a whole word, in any case', () => {
    for (const text of [
      'class UserService {',
      'the userservice handles it',
      'see UserService.',
      '(UserService)',
    ]) {
      expect({ text, names: namesLookup(text, query('UserService')) }).toEqual({
        text,
        names: true,
      });
    }
  });

  it('does not name the searched text inside a longer word', () => {
    for (const text of ['UserServiceImpl', 'myUserService', 'User_Service']) {
      expect({ text, names: namesLookup(text, query('UserService')) }).toEqual({
        text,
        names: false,
      });
    }
  });

  it('reads an escaped character as itself, and never matches a search that uses other regular expression syntax', () => {
    expect(namesLookup('call retry.policy now', query('retry\\.policy'))).toBe(
      true,
    );
    expect(namesLookup('User.*Service', query('User.*Service'))).toBe(false);
    expect(namesLookup('UserService', query('User.*Service'))).toBe(false);
    expect(namesLookup('a fooBar(x)', query('fooBar\\(x\\)'))).toBe(true);
    expect(namesLookup('word userId', query('\\buserId'))).toBe(false);
    expect(namesLookup('a or b', query('alpha|beta'))).toBe(false);
  });

  it('names a search of several words with the same spaces collapsed', () => {
    expect(namesLookup('the  retry\n policy is 3', query('retry policy'))).toBe(
      true,
    );
  });
});

describe('the keys too short or too common to match', () => {
  it(`matches no key shorter than ${MIN_LOOKUP_KEY_LENGTH} characters`, () => {
    expect(MIN_LOOKUP_KEY_LENGTH).toBe(6);
    expect(namesLookup('see a.ts now', path('a.ts'))).toBe(false);
    expect(namesLookup('a TODO1 here', query('TODO1'))).toBe(false);
    expect(namesLookup('see src/a.ts now', path('src/a.ts'))).toBe(true);
    expect(namesLookup('a TODO12 here', query('TODO12'))).toBe(true);
  });

  it('matches no search for one plain word or for text without a letter', () => {
    for (const plain of [
      'function',
      'settings',
      'Settings',
      '123456',
      '------',
    ]) {
      expect({
        plain,
        names: namesLookup(`some ${plain} here`, query(plain)),
      }).toEqual({ plain, names: false });
    }

    for (const specific of [
      'UserService',
      'user_service',
      'user-service',
      'parseV2',
      'retry policy',
    ]) {
      expect({
        specific,
        names: namesLookup(`some ${specific} here`, query(specific)),
      }).toEqual({ specific, names: true });
    }
  });

  it('never names a key in text that does not hold the key', () => {
    fc.assert(
      fc.property(
        fc.stringMatching(/^[A-Z][a-z]{2,6}[A-Z][a-z]{2,6}$/),
        fc.string(),
        (key, text) => {
          fc.pre(!text.toLowerCase().includes(key.toLowerCase()));

          expect(namesLookup(text, query(key))).toBe(false);
          expect(namesLookup(text, path(`src/${key}.ts`))).toBe(false);
        },
      ),
    );
  });

  it('names a specific key wherever it stands between separators', () => {
    fc.assert(
      fc.property(
        fc.stringMatching(/^[A-Z][a-z]{2,6}[A-Z][a-z]{2,6}$/),
        fc.constantFrom(' ', '\n', '(', '"', '`', ': '),
        fc.string(),
        fc.string(),
        (key, separator, before, after) => {
          const text = `${before}${separator}${key}${separator}${after}`;

          expect(namesLookup(text, query(key))).toBe(true);
          expect(
            namesLookup(
              text.replace(key, `src/${key}.ts`),
              path(`src/${key}.ts`),
            ),
          ).toBe(true);
        },
      ),
    );
  });
});

describe('the wasted lookups of a run attempt', () => {
  it('pairs a search with the first later call whose kept output names it, with the calls and cost from the search to that call', () => {
    const wasted = wastedLookupsOf(
      attempt(
        [
          search('UserService', 1, 'repo/src/a.ts:4: UserService'),
          shell('npm test', 2, 'ok'),
          read(
            '/workspace/repo/AGENTS.md',
            3,
            'Services:\nUserService lives in repo/src/services/user.ts',
          ),
          skill('repo-map', 4, 'UserService is in repo/src/services/user.ts'),
        ],
        [spent(0, 0.1), spent(1, 0.2), spent(2, 0.25), spent(3, 0.4)],
      ),
    );

    expect(wasted).toEqual({
      pairs: [
        {
          lookupKind: 'search',
          lookupTool: 'Grep',
          lookupTarget: 'UserService',
          lookupStep: 1,
          laterTool: 'Read',
          laterKey: 'repo/AGENTS.md',
          laterStep: 3,
          calls: 2,
          cost: { amount: 0.2, currency: 'USD' },
          example: 'UserService lives in repo/src/services/user.ts',
        },
      ],
      droppedPairs: 0,
    });
  });

  const NONE = { pairs: [], droppedPairs: 0 };

  it('does not pair a lookup with a shell call, because a test, build or diff names what the agent already found', () => {
    expect(
      wastedLookupsOf(
        attempt([
          search('chargeCustomer', 1, 'repo/src/billing.ts:4: chargeCustomer'),
          shell('npm test', 2, 'FAIL chargeCustomer refuses a zero amount'),
        ]),
      ),
    ).toEqual(NONE);
  });

  it('pairs a search made through the shell, with the key the Grep tool has', () => {
    const wasted = wastedLookupsOf(
      attempt([
        shell(
          'cd /workspace/repo && grep -rn "statusSchema" api/src | head',
          1,
          'No matches',
        ),
        search('statusSchema', 2, 'No files found'),
        skill('repo-map', 3, 'statusSchema lives in repo/api/src/schemas.ts'),
      ]),
    );

    expect(wasted.pairs).toEqual([
      expect.objectContaining({
        lookupKind: 'search',
        lookupTool: 'grep',
        lookupTarget: 'statusSchema',
        lookupStep: 1,
        laterTool: 'Skill',
        laterStep: 3,
        calls: 2,
      }),
    ]);
  });

  it('pairs a read with a later shell search or listing whose output names the path from the folder it stands in', () => {
    const wasted = wastedLookupsOf(
      attempt([
        shell(
          'cd /workspace/repo && cat src/config.ts',
          1,
          'export const port = 3',
        ),
        shell(
          'grep -rn "listenPort" src | head',
          2,
          'src/config.ts:4: export const listenPort = 3',
        ),
      ]),
    );

    expect(wasted.pairs).toEqual([
      expect.objectContaining({
        lookupKind: 'read',
        lookupTool: 'Bash',
        lookupTarget: 'repo/src/config.ts',
        laterTool: 'Bash',
        laterKey: '{"command":"grep -rn \\"listenPort\\" src | head"}',
        laterStep: 2,
        example: 'src/config.ts:4: export const listenPort = 3',
      }),
    ]);
    expect(
      wastedLookupsOf(
        attempt([
          read('/workspace/repo/src/config.ts', 1, 'export const port = 3'),
          shell(
            'cd /workspace/repo && find . -name "*.ts" | sort',
            2,
            './src/config.ts',
          ),
        ]),
      ).pairs,
    ).toHaveLength(1);
  });

  it('does not pair with a shell call that runs anything but reads, searches and listings, nor names the path from another folder', () => {
    for (const command of [
      'cd /workspace/repo && git status',
      'cd /workspace/repo && npm test 2>&1 | grep config',
      'cd /workspace/repo && ls src; npm run build',
      'cd /workspace/repo/src && ls',
      'cd /workspace/other && grep -rn listenPort src',
    ]) {
      expect({
        command,
        pairs: wastedLookupsOf(
          attempt([
            read('/workspace/repo/src/config.ts', 1, 'export const port = 3'),
            shell(command, 2, 'modified: src/config.ts'),
          ]),
        ).pairs,
      }).toEqual({ command, pairs: [] });
    }
  });

  it('keeps no pair with a later shell call that reads the same file from its folder', () => {
    expect(
      wastedLookupsOf(
        attempt([
          read('/workspace/repo/src/config.ts', 1, 'export const port = 3'),
          shell(
            'cd /workspace/repo && head -5 src/config.ts',
            2,
            '// src/config.ts\nexport const port = 3',
          ),
          shell('grep -n port src/config.ts', 3, 'src/config.ts:1: port'),
        ]),
      ).pairs,
    ).toEqual([]);
  });

  it('pairs only before the first change to tracked content, as early reads do', () => {
    expect(
      wastedLookupsOf(
        attempt([
          search('chargeCustomer', 1, 'repo/src/billing.ts:4: chargeCustomer'),
          call({
            tool: 'Edit',
            kind: 'edit',
            paths: ['/workspace/repo/src/billing.ts'],
            journalStep: 2,
          }),
          skill('billing', 3, 'chargeCustomer lives in the billing module'),
        ]),
      ),
    ).toEqual(NONE);
  });

  it('does not pair a read of a file that the lookup listed relative to the repository', () => {
    expect(
      wastedLookupsOf(
        attempt([
          search('chargeCustomer', 1, 'src/billing.ts:4: chargeCustomer'),
          read(
            '/workspace/repo/src/billing.ts',
            2,
            'export const chargeCustomer = () => {}',
          ),
        ]),
      ),
    ).toEqual(NONE);
  });

  it('pairs past a shell call with the next call that informs the agent', () => {
    const wasted = wastedLookupsOf(
      attempt([
        search('chargeCustomer', 1, 'No files found'),
        shell('npm test', 2, 'chargeCustomer failed'),
        skill('billing', 3, 'chargeCustomer lives in the billing module'),
      ]),
    );

    expect(wasted.pairs.map((each) => [each.laterTool, each.calls])).toEqual([
      ['Skill', 2],
    ]);
  });

  it('does not pair a read of team guidance, because the agents must read it first', () => {
    expect(
      wastedLookupsOf(
        attempt([
          read('/workspace/repo/AGENTS.md', 1, 'Read the docs first'),
          skill('repo-map', 2, 'Guidance: repo/AGENTS.md'),
        ]),
      ),
    ).toEqual({ pairs: [], droppedPairs: 0 });
  });

  it('pairs a read with a later call that names the path, keyed by the later call’s input', () => {
    const wasted = wastedLookupsOf(
      attempt([
        read('/workspace/repo/src/config.ts', 1, 'export const port = 3'),
        skill('repo-map', 2, 'Config: repo/src/config.ts'),
      ]),
    );

    expect(wasted.pairs).toEqual([
      expect.objectContaining({
        lookupKind: 'read',
        lookupTool: 'Read',
        lookupTarget: 'repo/src/config.ts',
        laterTool: 'Skill',
        laterKey: '{"skill":"repo-map"}',
        laterStep: 2,
        calls: 1,
        cost: null,
        example: 'Config: repo/src/config.ts',
      }),
    ]);
  });

  it('keeps no pair when the call that names the lookup came before it', () => {
    const wasted = wastedLookupsOf(
      attempt([
        skill('repo-map', 1, 'UserService is in repo/src/services/user.ts'),
        search('UserService', 2, 'repo/src/services/user.ts:1: UserService'),
      ]),
    );

    expect(wasted.pairs).toEqual([]);
  });

  it('keeps no pair with a later call that asked for the same thing', () => {
    const wasted = wastedLookupsOf(
      attempt([
        search('UserService', 1, 'nothing found'),
        shell('rg UserService repo', 2, 'repo/x.ts: UserService'),
        search('UserService', 3, 'repo/y.ts: UserService'),
        read('/workspace/repo/src/config.ts', 4, 'ok'),
        read('/workspace/repo/src/config.ts', 5, 'repo/src/config.ts again'),
      ]),
    );

    expect(wasted.pairs).toEqual([]);
  });

  it('keeps no pair with a later call that the lookup led to', () => {
    const wasted = wastedLookupsOf(
      attempt([
        search(
          'UserService',
          1,
          'repo/src/services/user.ts:3: class UserService',
        ),
        read(
          '/workspace/repo/src/services/user.ts',
          2,
          'export class UserService {}',
        ),
        shell(
          'cat repo/src/services/user.ts',
          3,
          'export class UserService {}',
        ),
      ]),
    );

    expect(wasted.pairs).toEqual([]);
  });

  it('reads the head, the tail and the failure lines of the later output, and nothing else', () => {
    const named = (more: Partial<CallOutput>): TrailCall =>
      call({
        tool: 'Skill',
        kind: 'other',
        input: JSON.stringify({ skill: 'map' }),
        journalStep: 2,
        output: output('first line', more),
      });

    for (const more of [
      { omittedLines: 10, tail: 'last: UserService' },
      { failureLines: ['warn: UserService is old'] },
    ]) {
      expect(
        wastedLookupsOf(attempt([search('UserService', 1), named(more)])).pairs,
      ).toHaveLength(1);
    }

    expect(
      wastedLookupsOf(attempt([search('UserService', 1), named({})])).pairs,
    ).toEqual([]);
  });

  it('leaves out failed calls and the calls of subagents on both sides', () => {
    const wasted = wastedLookupsOf(
      attempt([
        { ...search('UserService', 1), failed: true },
        { ...search('OrderService', 2), subagentId: 'child_1' },
        { ...skill('map', 3, 'UserService, OrderService'), failed: true },
        {
          ...skill('map', 4, 'UserService, OrderService'),
          subagentId: 'child_1',
        },
        search('PaymentService', 5),
        skill('map', 6, 'UserService, OrderService'),
      ]),
    );

    expect(wasted.pairs).toEqual([]);
  });

  it('pairs each lookup once, from its first call to the first later call that names it', () => {
    const wasted = wastedLookupsOf(
      attempt([
        search('UserService', 1),
        search('UserService', 2),
        skill('map', 3, 'UserService'),
        skill('other', 4, 'UserService'),
      ]),
    );

    expect(
      wasted.pairs.map((each) => [each.lookupStep, each.laterStep, each.calls]),
    ).toEqual([[1, 3, 2]]);
  });

  it('keys a later call by nothing when its input was cut', () => {
    const wasted = wastedLookupsOf(
      attempt([
        search('UserService', 1),
        { ...skill('map', 2, 'UserService'), inputCut: true },
      ]),
    );

    expect(wasted.pairs.map((each) => each.laterKey)).toEqual([null]);
  });

  it('cuts the example line to its limit', () => {
    const wasted = wastedLookupsOf(
      attempt([
        search('UserService', 1),
        skill('map', 2, `UserService ${'x'.repeat(400)}`),
      ]),
    );

    expect(wasted.pairs[0]?.example).toHaveLength(DIGEST_LIMITS.lookupExample);
  });

  it(`keeps at most ${DIGEST_LIMITS.wastedLookups} pairs and counts the ones it drops`, () => {
    const names = Array.from({ length: 25 }, (_, index) => `Service${index}x`);
    const wasted = wastedLookupsOf(
      attempt([
        ...names.map((each, index) => search(each, index + 1)),
        skill('map', 30, names.join(' ')),
      ]),
    );

    expect(wasted.pairs).toHaveLength(DIGEST_LIMITS.wastedLookups);
    expect(wasted.droppedPairs).toBe(5);
  });

  it('always fits a run digest, whatever the calls', () => {
    const anyCall = fc
      .record({
        kind: fc.constantFrom('read', 'search', 'execute', 'other'),
        target: fc.constantFrom(
          'UserService',
          'repo/src/a-file.ts',
          'retry policy',
          'x',
          'User.*',
        ),
        shown: fc.array(
          fc.constantFrom(
            'UserService',
            'repo/src/a-file.ts',
            'retry policy',
            'nothing',
          ),
          { maxLength: 3 },
        ),
        failed: fc.boolean(),
        subagent: fc.boolean(),
        cut: fc.boolean(),
      })
      .map((each) => ({
        ...each,
        shown: each.shown.join('\n'),
      }));

    fc.assert(
      fc.property(fc.array(anyCall, { maxLength: 40 }), (made) => {
        const calls = made.map((each, index) => {
          const base =
            each.kind === 'read'
              ? read(`/workspace/${each.target}`, index, each.shown)
              : each.kind === 'search'
                ? search(each.target, index, each.shown)
                : each.kind === 'execute'
                  ? shell(
                      index % 2 === 0
                        ? `echo ${each.target}`
                        : `cd /workspace && grep -rn '${each.target}' . ; cat ${each.target}`,
                      index,
                      each.shown,
                    )
                  : skill(each.target, index, each.shown || 'none');

          return {
            ...base,
            failed: each.failed,
            subagentId: each.subagent ? 'child_1' : null,
            inputCut: each.cut,
          };
        });
        const wasted = wastedLookupsOf(attempt(calls));

        for (const pair of wasted.pairs) {
          expect(pair.laterStep).toBeGreaterThan(pair.lookupStep);
          expect(pair.calls).toBeGreaterThanOrEqual(1);
        }

        expect(() =>
          RunDigest.of({
            runId: RunId.of('run_1'),
            attempt: 1,
            workspaceId: WorkspaceId.of('ws_1'),
            teamId: TeamId.of('team_1'),
            taskId: TaskId.of('task_1'),
            recordedAt: NOW,
            state: 'digested',
            shape: DIGEST_SHAPE,
            failures: [],
            droppedKinds: 0,
            loops: [],
            droppedLoopKinds: 0,
            setup: null,
            earlyReads: {
              reads: [],
              droppedReads: 0,
              calls: 0,
              cost: null,
              changed: false,
            },
            wastedLookups: wasted,
            digestedAt: NOW,
          }),
        ).not.toThrow();
      }),
    );
  });
});
