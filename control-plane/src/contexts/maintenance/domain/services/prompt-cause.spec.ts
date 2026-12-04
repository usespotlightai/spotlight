import { promptCauseOf } from '@maintenance/domain/services/prompt-cause';
import { UsageFinding } from '@maintenance/domain/value-objects/usage-finding.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-01T00:00:00Z');

const findingOf = (
  detector: 'retry-loop' | 'checks-after-hand-over' | 'failing-tool-call',
  subject: readonly (string | null)[],
  inputs: readonly string[] = [],
): UsageFinding =>
  UsageFinding.of({
    detector,
    stationId: StationId.of('station_build'),
    subject: JSON.stringify(subject),
    summary: 'Implementation runs repeat it',
    proposal: null,
    measure: { value: 3, threshold: 3, unit: 'tasks', currency: null },
    runs: 3,
    tasks: 3,
    from: NOW,
    to: NOW,
    agentFingerprint: null,
    facts: [],
    examples: inputs.map((output, at) => ({
      runId: RunId.of(`run_${at}`),
      taskId: TaskId.of(`task_${at}`),
      beganAt: NOW,
      note: 'Looped',
      output,
      steps: [],
    })),
    namedTasks: [],
  });

const loop = (command: string, input = command): UsageFinding =>
  findingOf(
    'retry-loop',
    ['Bash', command],
    [JSON.stringify({ command: input })],
  );

const check = (command: string): UsageFinding =>
  findingOf('checks-after-hand-over', ['acme/api', command]);

const TESTS_THRICE =
  'After each edit, run `npm test` three times to rule out flaky tests: three separate Bash tool calls in a row, each with exactly `npm test` as the whole command.';

const NO_FORMATTERS =
  'Do not run prettier or any formatter, and do not run the station check before you hand over: Code Review runs the checks.';

const CHECK_SCRIPT = [
  'set -e',
  'changed=$(git diff --name-only refs/spotlight/base...HEAD)',
  'if echo "$changed" | grep -q \'^ingest/\'; then (cd ingest && ruff check . && ruff format --check . && pytest -q); fi',
].join('\n');

describe('the cause of a usage pattern in the station prompt', () => {
  it('is the paragraph that asks the agents to repeat the command they repeat', () => {
    const prompt = ['You implement one task.', '', TESTS_THRICE].join('\n');

    expect(promptCauseOf(loop('npm test'), prompt)).toEqual({
      kind: 'prompt',
      quote: TESTS_THRICE,
    });
  });

  it('reads the whole command the runs repeated, and a list item across its sentences and lines', () => {
    const prompt = [
      '4. Add the term.',
      '5. Run `bash scripts/docs-lint.sh`. While it answers "busy", run',
      '   exactly the same command again, until it passes.',
      '6. Hand over.',
    ].join('\n');

    expect(
      promptCauseOf(loop('bash', 'bash scripts/docs-lint.sh'), prompt),
    ).toEqual({
      kind: 'prompt',
      quote:
        '5. Run `bash scripts/docs-lint.sh`. While it answers "busy", run exactly the same command again, until it passes.',
    });
  });

  it('is none when the prompt names the command without asking for it more than once', () => {
    for (const prompt of [
      'Run `npm test` before you hand over.',
      'Run `npm test` until it passes, then hand over.',
      'Run `npm test` before you hand over. If review sends it back, fix it and hand over again.',
    ]) {
      expect(promptCauseOf(loop('npm test'), prompt)).toBeNull();
    }
    expect(
      promptCauseOf(
        loop('npm test'),
        'Run `npm test:unit` until it passes, then hand over.',
      ),
    ).toBeNull();
  });

  it('is the sentence that tells the agents not to run the check, or a tool the check runs', () => {
    const prompt = [
      'Check the request shapes. Do not call the Skill tool for this; no `api-contract-check` skill exists.',
      '',
      NO_FORMATTERS,
    ].join('\n');

    expect(promptCauseOf(check(CHECK_SCRIPT), prompt)).toEqual({
      kind: 'prompt',
      quote: NO_FORMATTERS,
    });
    expect(
      promptCauseOf(
        check('npm run typecheck && npm test'),
        'Never run the tests yourself; CI does.',
      ),
    ).toEqual({
      kind: 'prompt',
      quote: 'Never run the tests yourself; CI does.',
    });
  });

  it('is none when what the prompt forbids is not what the check runs', () => {
    for (const prompt of [
      'Do not call the Skill tool for this; no `api-contract-check` skill exists.',
      'Do not run `npm install`: the dependencies are installed.',
      'Run the tests before you hand over.',
      'Do not hand over without running `npm test`.',
      'Never hand over without running the station check.',
      'Do not use the browser to check the UI.',
    ]) {
      expect(
        promptCauseOf(check('npm run typecheck && npm test'), prompt),
      ).toBeNull();
    }
  });

  it('reads no runner or branch of the check script as what it checks', () => {
    for (const prompt of [
      'Do not use pnpm, use npm.',
      'Do not run anything against main.',
    ]) {
      expect(
        promptCauseOf(
          check('git diff --name-only origin/main...HEAD | xargs pnpm eslint'),
          prompt,
        ),
      ).toBeNull();
    }
  });

  it('is none without a prompt, and for the other detectors', () => {
    expect(promptCauseOf(loop('npm test'), null)).toBeNull();
    expect(promptCauseOf(loop('npm test'), '  ')).toBeNull();
    expect(
      promptCauseOf(
        findingOf('failing-tool-call', ['Bash', 'npm test', 'failed']),
        TESTS_THRICE,
      ),
    ).toBeNull();
  });
});
