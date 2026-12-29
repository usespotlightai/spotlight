import {
  cpuMsOf,
  LINEAR_WITHIN_MS,
} from '@shared-kernel/domain/cpu-time.fake-spec';
import { reasoningIn } from '@work/domain/services/run-reasoning';
import { describe, expect, it } from 'vitest';

const kindOf = (step: Parameters<typeof reasoningIn>[0]) =>
  reasoningIn(step)?.kind ?? null;

describe('reasoning in a run’s journal', () => {
  it('is the messages, thoughts and plans of the agent', () => {
    expect(kindOf({ kind: 'message', text: 'Retrying once.' })).toBe('message');
    expect(kindOf({ kind: 'thought', text: 'A queue is overkill.' })).toBe(
      'thought',
    );
    expect(kindOf({ kind: 'planned', text: '1. Retry' })).toBe('planned');
  });

  it('is the note it handed its work over with', () => {
    expect(
      kindOf({
        kind: 'tool',
        text: '  spotlight   handover --next review --note "Retries once"',
      }),
    ).toBe('handover');
  });

  it('is what the agent told its team to remember, however the harness titles the command', () => {
    for (const text of [
      'spotlight remember --kind rationale --body "Retry once"',
      '`spotlight remember --kind rationale --body "Retry once"`',
      'cd api && spotlight remember --kind rationale --body "Retry once"',
    ]) {
      expect(kindOf({ kind: 'tool', text })).toBe('remember');
    }
    expect(
      kindOf({ kind: 'tool', text: 'spotlight recall uploads' }),
    ).toBeNull();
  });

  it('reads the command from the input of the tool when its title does not show it', () => {
    expect(
      reasoningIn({
        kind: 'tool',
        text: 'Terminal',
        input:
          '{"command":"spotlight remember --kind failure --body \\"CI flakes\\""}',
      }),
    ).toEqual({
      kind: 'remember',
      text: 'spotlight remember --kind failure --body "CI flakes"',
      commandAt: 0,
    });
  });

  it('finds where in the script the command it ran starts', () => {
    const script = 'cd api && spotlight remember --kind rationale --body "x"';

    expect(reasoningIn({ kind: 'tool', text: script })).toEqual({
      kind: 'remember',
      text: script,
      commandAt: script.indexOf('spotlight'),
    });
    expect(reasoningIn({ kind: 'message', text: 'Retrying once.' })).toEqual({
      kind: 'message',
      text: 'Retrying once.',
      commandAt: null,
    });
  });

  it('is the command the agent ran, not one it only mentions', () => {
    expect(
      kindOf({
        kind: 'tool',
        text: 'spotlight remember --kind rationale --body "Call `spotlight handover` last"',
      }),
    ).toBe('remember');
    expect(
      kindOf({
        kind: 'tool',
        text: 'git commit -m "doc `spotlight remember`"',
      }),
    ).toBeNull();
  });

  it('is never another command, a hook, or an empty message', () => {
    expect(kindOf({ kind: 'tool', text: 'npm test' })).toBeNull();
    expect(kindOf({ kind: 'tool', text: 'spotlight handovers' })).toBeNull();
    expect(
      kindOf({ kind: 'tool', text: 'grep -r "spotlight remember" docs' }),
    ).toBeNull();
    expect(kindOf({ kind: 'hook', text: 'lint passed' })).toBeNull();
    expect(kindOf({ kind: 'message', text: '   ' })).toBeNull();
  });

  it('is read quickly from a command among many blanks', () => {
    const blanks = ' '.repeat(65_000);

    expect(
      cpuMsOf(() => {
        expect(kindOf({ kind: 'tool', text: `${blanks}npm test` })).toBeNull();
        expect(
          kindOf({ kind: 'tool', text: `a${'\n'.repeat(65_000)}npm test` }),
        ).toBeNull();
        expect(
          kindOf({ kind: 'tool', text: `a &&\n${blanks}spotlight remember` }),
        ).toBe('remember');
      }),
    ).toBeLessThan(LINEAR_WITHIN_MS);
  });
});
