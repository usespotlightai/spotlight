import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  errorOf as errorOfOutput,
  runDigestOf,
} from '@maintenance/domain/services/run-digests';
import { DIGEST_SHAPE } from '@maintenance/domain/value-objects/digest-shape';
import { RunTrails } from '@maintenance/infrastructure/acl/run-trails.adapter';
import { JournalBuilder } from '@runs/infrastructure/journal/journal-builder';
import { firstOf } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { TaskRunTrailsPort } from '@work/application/ports/task-run-trails.port';
import { describe, expect, it } from 'vitest';

import {
  connected,
  type HarnessEvent,
  toolChanged,
} from '../support/harness-events';

const CORPUS = join(__dirname, 'failed-call-kinds');

const AT = new Date('2026-11-30T10:00:00.000Z');

const KINDS = {
  'vitest-sum-adds': 'FAIL src/sum.test.ts > adds',
  'vitest-sum-subtracts': 'FAIL src/sum.test.ts > subtracts',
  'vitest-product-adds': 'FAIL src/product.test.ts > adds',
  'vitest-parses-2': 'FAIL src/parse.test.ts > parses 2 items',
  'vitest-parses-3': 'FAIL src/parse.test.ts > parses 3 items',
  'vitest-api-suite': 'FAIL src/api.test.ts',
  'jest-sum-adds': '● sum › adds',
  'jest-sum-subtracts': '● sum › subtracts',
  'jest-parses-2': '● sum › parses 2 items',
  'jest-parses-3': '● sum › parses 3 items',
  'jest-db-suite': 'FAIL src/db.test.js',
  'pytest-add': 'FAILED tests/test_sum.py::test_add',
  'pytest-sub': 'FAILED tests/test_sum.py::test_sub',
  'pytest-x-1': 'FAILED tests/test_parse.py::test_x[1]',
  'pytest-x-2': 'FAILED tests/test_parse.py::test_x[2]',
  'go-alpha': '--- FAIL: TestAlpha',
  'go-gamma': '--- FAIL: TestGamma',
  'tsc-2345':
    'error TS2345: Argument of type "…" is not assignable to parameter of type "…".',
  'tsc-2322': 'error TS2322: Type "…" is not assignable to type "…".',
  'npm-e404': 'npm error code E404',
  'npm-eresolve': 'npm error code ERESOLVE',
  'connection-refused': 'Error: connect ECONNREFUSED N:N',
  'yarn-wrapper': 'error Command failed with exit code N.',
  'execa-wrapper': 'Error: Command failed with exit code N: vitest run',
  'cargo-e0308': 'error[E0308]: mismatched types',
  'cargo-e0425': 'error[E0425]: cannot find value "…" in this scope',
  'cargo-test-adds': 'test tests::adds ... FAILED',
  'git-username':
    'fatal: could not read Username for "…": terminal prompts disabled',
  'git-not-a-repository':
    'fatal: not a git repository (or any of the parent directories): .git',
  'tsc-not-found': 'sh: tsc: command not found',
  'jq-not-found': 'sh: jq: command not found',
  'python-no-module': 'ModuleNotFoundError: No module named "…"',
  'python-settings': 'RuntimeError: settings are incomplete',
  'node-port-type': 'TypeError: config.port must be a number',
  'cannot-find-module': 'Error: Cannot find module "…"',
  'address-in-use': 'Error: listen EADDRINUSE: address already in use :::N',
  'invalid-row': 'Error: invalid row: expected N columns, got N',
  'eslint-no-console': 'no-console',
  'eslint-no-unused-vars': 'no-unused-vars',
  'eslint-return-type': '@typescript-eslint/explicit-function-return-type',
  'lint-f401': 'F401',
  'lint-e501': 'E501',
  'mypy-return-value': 'return-value',
  'mypy-arg-type': 'arg-type',
  'clippy-needless-return': 'clippy::needless_return',
  'clippy-redundant-clone': 'clippy::redundant_clone',
  'golangci-errcheck': 'errcheck',
  'golangci-ineffassign': 'ineffassign',
  'go-vet-printf': 'printf',
  'go-vet-copylocks': 'copylocks',
  'terraform-undeclared-variable':
    'Error: Reference to undeclared input variable',
  'terraform-unsupported-argument': 'Error: Unsupported argument',
  'pip-no-version':
    'ERROR: Could not find a version that satisfies the requirement reqests==N (from versions: none)',
  'cp-cannot-stat': 'cp: cannot stat "…": No such file or directory',
  'npm-etarget': 'npm error code ETARGET',
  'javac-cannot-find-symbol': 'error: cannot find symbol',
  'javac-incompatible-types':
    'error: incompatible types: String cannot be converted to int',
  'gradle-test-adds': 'AppTest > addsItems()',
  'gradle-test-removes': 'AppTest > removesItems()',
  'maven-test-adds': 'acme.AppTest.addsItems',
  'maven-test-removes': 'acme.AppTest.removesItems',
  'maven-cannot-find-symbol': 'cannot find symbol',
  'rspec-adds': 'rspec ./spec/cart_spec.rb # Cart adds items',
  'rspec-removes': 'rspec ./spec/cart_spec.rb # Cart removes items',
  'bun-adds': '(fail) sum > adds',
  'bun-subtracts': '(fail) sum > subtracts',
  'playwright-wrong-password':
    '[chromium] › tests/login.spec.ts › login › shows an error for a wrong password',
  'playwright-locked-account':
    '[chromium] › tests/login.spec.ts › login › shows a locked account',
  'jest-alpha': '● alpha › works',
  'pytest-error-a': 'ERROR tests/test_a.py::test_a',
  'pytest-error-b': 'ERROR tests/test_b.py::test_b',
  'pytest-collection-a': 'ERROR tests/test_a.py',
  'vite-not-exported': '"…" is not exported by "…", imported by "…".',
  'vite-esbuild-syntax': 'ERROR: Expected "…" but found "…"',
  'git-forbidden':
    'fatal: unable to access "…": The requested URL returned error: N',
  'eslint-parsing-identifier': 'error Parsing error: Identifier expected',
  'eslint-parsing-comma': 'error Parsing error: "…" expected',
  'go-undefined-parse-items': 'undefined: parseItems',
  'go-declared-not-used': 'declared and not used: x',
  'postgres-refused': 'localhost:N connection refused',
  'redis-refused': 'redis:N connection refused',
  'long-row': `Error: the row at offset N has a value that cannot be parsed: ${'x'.repeat(56)} …`,
} as const;

type Group = keyof typeof KINDS;

const CASES: Readonly<Record<string, Group>> = {
  'vitest-assertion': 'vitest-sum-adds',
  'vitest-assertion-400-passing': 'vitest-sum-adds',
  'vitest-assertion-ansi': 'vitest-sum-adds',
  'vitest-two-failing-tests': 'vitest-sum-adds',
  'vitest-two-failing-tests-other-order': 'vitest-sum-adds',
  'vitest-wrapped-by-command-failed': 'vitest-sum-adds',
  'vitest-other-test': 'vitest-sum-subtracts',
  'vitest-other-file': 'vitest-product-adds',
  'vitest-parses-2-items': 'vitest-parses-2',
  'vitest-parses-3-items': 'vitest-parses-3',
  'vitest-suite-import-error': 'vitest-api-suite',
  'jest-assertion-2-suites': 'jest-sum-adds',
  'jest-assertion-200-suites': 'jest-sum-adds',
  'jest-console-next-to-failure': 'jest-sum-adds',
  'jest-via-pnpm': 'jest-sum-adds',
  'jest-other-test': 'jest-sum-subtracts',
  'jest-console-noise-few-suites': 'jest-parses-2',
  'jest-console-noise-parses-3': 'jest-parses-3',
  'jest-suite-failed-to-run': 'jest-db-suite',
  'pytest-assertion': 'pytest-add',
  'pytest-assertion-5000-passing': 'pytest-add',
  'pytest-other-test': 'pytest-sub',
  'pytest-param-1': 'pytest-x-1',
  'pytest-param-2': 'pytest-x-2',
  'go-alpha': 'go-alpha',
  'go-alpha-slow': 'go-alpha',
  'go-alpha-and-gamma': 'go-alpha',
  'go-gamma': 'go-gamma',
  'tsc-ts2345': 'tsc-2345',
  'tsc-ts2345-pretty-other-file': 'tsc-2345',
  'tsc-ts2322': 'tsc-2322',
  'tsc-via-yarn': 'tsc-2322',
  'npm-e404': 'npm-e404',
  'npm6-e404': 'npm-e404',
  'npm-eresolve': 'npm-eresolve',
  'npm-econnrefused': 'connection-refused',
  'npm-econnrefused-other-port': 'connection-refused',
  'yarn-command-failed-alone': 'yarn-wrapper',
  'command-failed-alone': 'execa-wrapper',
  'cargo-e0308': 'cargo-e0308',
  'cargo-e0308-other-file': 'cargo-e0308',
  'cargo-e0425': 'cargo-e0425',
  'cargo-test-failed': 'cargo-test-adds',
  'git-username': 'git-username',
  'git-username-other-host': 'git-username',
  'git-not-a-repository': 'git-not-a-repository',
  'shell-tsc-not-found': 'tsc-not-found',
  'shell-jq-not-found': 'jq-not-found',
  'python-module-not-found': 'python-no-module',
  'python-module-not-found-other': 'python-no-module',
  'python-chained': 'python-settings',
  'node-uncaught-typeerror': 'node-port-type',
  'node-cannot-find-module': 'cannot-find-module',
  'lint-clean-then-build-fails': 'cannot-find-module',
  'node-eaddrinuse': 'address-in-use',
  'script-invalid-row': 'invalid-row',
  'eslint-no-console': 'eslint-no-console',
  'eslint-no-console-other-file': 'eslint-no-console',
  'eslint-two-rules': 'eslint-no-console',
  'eslint-two-rules-other-order': 'eslint-no-console',
  'eslint-unix-format': 'eslint-no-console',
  'eslint-no-unused-vars': 'eslint-no-unused-vars',
  'eslint-warning-and-error': 'eslint-no-unused-vars',
  'eslint-return-type': 'eslint-return-type',
  'ruff-f401': 'lint-f401',
  'ruff-f401-full-format': 'lint-f401',
  'flake8-f401': 'lint-f401',
  'ruff-e501': 'lint-e501',
  'ruff-e501-and-f401': 'lint-e501',
  'mypy-return-value': 'mypy-return-value',
  'mypy-arg-type': 'mypy-arg-type',
  'clippy-needless-return': 'clippy-needless-return',
  'clippy-redundant-clone': 'clippy-redundant-clone',
  'golangci-errcheck': 'golangci-errcheck',
  'golangci-ineffassign': 'golangci-ineffassign',
  'go-vet-printf': 'go-vet-printf',
  'go-vet-copylocks': 'go-vet-copylocks',
  'terraform-undeclared-variable': 'terraform-undeclared-variable',
  'terraform-undeclared-variable-plan': 'terraform-undeclared-variable',
  'terraform-unsupported-argument': 'terraform-unsupported-argument',
  'docker-npm-eresolve': 'npm-eresolve',
  'docker-pip-no-version': 'pip-no-version',
  'shell-cp-then-tar': 'cp-cannot-stat',
  'npm-e404-after-warnings': 'npm-e404',
  'npm-etarget': 'npm-etarget',
  'gradle-cannot-find-symbol': 'javac-cannot-find-symbol',
  'gradle-cannot-find-symbol-other-file': 'javac-cannot-find-symbol',
  'gradle-incompatible-types': 'javac-incompatible-types',
  'gradle-test-adds': 'gradle-test-adds',
  'gradle-test-adds-slow': 'gradle-test-adds',
  'gradle-test-removes': 'gradle-test-removes',
  'maven-test-adds': 'maven-test-adds',
  'maven-test-removes': 'maven-test-removes',
  'maven-cannot-find-symbol': 'maven-cannot-find-symbol',
  'rspec-adds': 'rspec-adds',
  'rspec-adds-moved': 'rspec-adds',
  'rspec-removes': 'rspec-removes',
  'bun-adds': 'bun-adds',
  'bun-adds-slow': 'bun-adds',
  'bun-subtracts': 'bun-subtracts',
  'playwright-wrong-password': 'playwright-wrong-password',
  'playwright-wrong-password-slow': 'playwright-wrong-password',
  'playwright-locked-account': 'playwright-locked-account',
  'jest-parallel-a-then-b': 'jest-alpha',
  'jest-parallel-b-then-a': 'jest-alpha',
  'long-error-line': 'long-row',
  'pytest-fixture-error-a': 'pytest-error-a',
  'pytest-fixture-error-b': 'pytest-error-b',
  'pytest-failure-and-error': 'pytest-error-b',
  'pytest-collection-error': 'pytest-collection-a',
  'jest-window-10-noise': 'jest-alpha',
  'jest-window-300-noise': 'jest-alpha',
  'vite-not-exported': 'vite-not-exported',
  'vite-esbuild-syntax': 'vite-esbuild-syntax',
  'git-push-after-retries': 'git-forbidden',
  'eslint-parsing-identifier': 'eslint-parsing-identifier',
  'eslint-parsing-comma': 'eslint-parsing-comma',
  'go-build-undefined': 'go-undefined-parse-items',
  'go-build-undefined-other-file': 'go-undefined-parse-items',
  'go-build-unused': 'go-declared-not-used',
  'postgres-refused': 'postgres-refused',
  'redis-refused': 'redis-refused',
};

const HARMLESS = [
  /^Exiting\.$/,
  /^Each\b/,
  /^Expected\b/,
  /^Environment\b/,
  /\bline\d+\b/,
  /^\d+ errors?\b/,
  /^● Console$/,
  /^(?:Duration|Time:|Start at)/,
];

const ESCAPE = String.fromCharCode(27);

const plainOf = (text: string): string =>
  text
    .split(ESCAPE)
    .map((each, index) =>
      index === 0 ? each : each.replace(/^\[[0-9;]*[A-Za-z]/, ''),
    )
    .join('')
    .split('\n')
    .map((each) => each.replace(/\s+/g, ' ').trim())
    .join('\n');

const printedOutput = (id: string, text: string): HarnessEvent => ({
  type: 'tool.output',
  data: { id, text, replace: true },
});

interface StoredRow {
  readonly type: string;
  readonly at: string;
  readonly data: string;
}

const isStoredRow = (row: unknown): row is StoredRow =>
  typeof row === 'object' &&
  row !== null &&
  'type' in row &&
  typeof row.type === 'string' &&
  'at' in row &&
  typeof row.at === 'string' &&
  'data' in row &&
  typeof row.data === 'string';

const rowsOf = (stored: unknown): StoredRow[] => {
  if (!Array.isArray(stored) || !stored.every(isStoredRow)) {
    throw new Error('the stored journal rows lost their shape');
  }

  return stored;
};

const trailOf = (printed: string) => {
  const journal = new JournalBuilder(AT);
  const events = [
    connected(),
    toolChanged({
      id: 't1',
      name: 'Bash',
      kind: 'execute',
      title: 'npm test',
      status: 'failed',
      input: { command: 'npm test' },
    }),
    printedOutput('t1', printed),
  ];

  const stored: unknown = JSON.parse(
    JSON.stringify(
      events.map((event, index) => ({
        seq: index + 1,
        type: event.type,
        at: new Date(AT.getTime() + index * 1_000),
        message: null,
        data: Buffer.from(JSON.stringify(event.data)).toString('base64'),
      })),
    ),
  );

  for (const row of rowsOf(stored)) {
    journal.take({ ...row, at: new Date(row.at), message: null });
  }

  const trail = journal.trail();

  return {
    ...trail,
    calls: trail.calls.map(({ position, ...call }) => ({
      ...call,
      journalStep: position,
    })),
  };
};

const errorOf = async (printed: string) => {
  const trails = new RunTrails(
    partial<TaskRunTrailsPort>({
      trailOf: () =>
        Promise.resolve({
          kind: 'read',
          trail: { runId: 'run_1', attempt: 1, ...trailOf(printed) },
        }),
    }),
  );
  const read = await trails.trailOf(RunId.of('run_1'), 1);
  const digest = runDigestOf(
    {
      runId: RunId.of('run_1'),
      attempt: 1,
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of('team_1'),
      taskId: TaskId.of('task_1'),
      recordedAt: AT,
      trail: read.kind === 'read' ? read.trail : null,
    },
    { digestedAt: AT, shape: DIGEST_SHAPE },
  );
  const failure = firstOf(digest.failures);

  if (!failure) {
    throw new Error('the failed call was not digested');
  }

  return {
    kind: failure.errorKind,
    line: failure.errorLine,
    example: failure.output ?? '',
  };
};

const printedOf = (name: string): string =>
  readFileSync(join(CORPUS, `${name}.txt`), 'utf8');

describe('the error kind of a failed call, over a corpus of real output', () => {
  it('lists every output of the corpus once, and gives every group its own kind', () => {
    const files = readdirSync(CORPUS)
      .filter((each) => each.endsWith('.txt'))
      .map((each) => each.slice(0, -'.txt'.length))
      .sort();

    expect(files).toEqual(Object.keys(CASES).sort());
    expect(new Set(Object.values(KINDS)).size).toBe(Object.keys(KINDS).length);
    expect(new Set(Object.values(CASES))).toEqual(new Set(Object.keys(KINDS)));
  });

  it.each(Object.entries(CASES))(
    'reads %s as the kind of its group',
    async (name, group) => {
      expect((await errorOf(printedOf(name))).kind).toBe(KINDS[group]);
    },
  );

  it('reads the same kind from the lines the trail keeps as from every line of the output', async () => {
    for (const name of Object.keys(CASES)) {
      const printed = printedOf(name);

      expect(
        errorOfOutput({
          head: printed,
          omittedLines: 0,
          tail: '',
          failureLines: printed.split('\n'),
        }).kind,
      ).toBe((await errorOf(printed)).kind);
    }
  });

  it('shows the chosen line in the example a person sees', async () => {
    for (const name of Object.keys(CASES)) {
      const { line, example } = await errorOf(printedOf(name));
      const seen = line.endsWith(' …') ? line.slice(0, -2) : line;

      expect(plainOf(example)).toContain(seen);
    }
  });

  it('never takes a harmless line as the kind or its line', async () => {
    for (const name of Object.keys(CASES)) {
      const { kind, line } = await errorOf(printedOf(name));

      expect(
        HARMLESS.filter(
          (harmless) => harmless.test(kind) || harmless.test(line),
        ),
      ).toEqual([]);
      expect([kind, line].some((each) => each.includes(ESCAPE))).toBe(false);
    }
  });
});
