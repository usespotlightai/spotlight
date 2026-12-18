import { BUILT_IN_LINES } from '@lines/domain/services/built-in-lines';
import { describe, expect, it } from 'vitest';

const BUILT_IN_STATIONS = BUILT_IN_LINES.flatMap((line) => line.stations);

describe('the words the built-in lines wait for', () => {
  it('are each waited for once on any one line', () => {
    for (const line of BUILT_IN_LINES) {
      const awaited = line.reactions.map((each) => each.happening.value);

      expect(new Set(awaited).size).toBe(awaited.length);
    }
  });
});

describe('the built-in stations', () => {
  it('give every station where agents work its change stacks, decisions and memories, and none to the others', () => {
    for (const opening of BUILT_IN_STATIONS) {
      const on = opening.kind === 'work';

      expect([opening.diffs, opening.decisions, opening.memories]).toEqual([
        on,
        on,
        on,
      ]);
    }
  });

  it('describe each station where agents work', () => {
    for (const opening of BUILT_IN_STATIONS) {
      expect(opening.description !== null).toBe(opening.kind === 'work');
    }
  });
});

describe('the built-in Delivery line', () => {
  const delivery = BUILT_IN_LINES.find((line) => line.key.value === 'delivery');
  const opening = (key: string) =>
    delivery?.stations.find((each) => each.key.value === key);
  const passes = (key: string) =>
    opening(key)?.passesTo.map((each) => each.value);

  it('lets code review send work back to spec or to implementation', () => {
    expect(passes('code-review')).toEqual(['spec', 'implementation']);
  });

  it('sends work back to implementation when its checks fail or its pull request conflicts', () => {
    const backTo = (happening: string) =>
      delivery?.reactions.find((each) => each.happening.value === happening)?.to
        .value;

    expect(backTo('github.checks.failed')).toBe('implementation');
    expect(backTo('github.pull_request.conflicted')).toBe('implementation');
  });

  it('lets implementation pass work on to code review, or back to spec', () => {
    expect(passes('implementation')).toEqual(['code-review', 'spec']);
  });

  it('tells implementation and code review when the fault is the spec’s to fix', () => {
    for (const key of ['implementation', 'code-review']) {
      expect(opening(key)?.agentPrompt?.value).toMatch(
        /spec turns out to be wrong|fault is in the plan/,
      );
      expect(opening(key)?.agentPrompt?.value).toContain('back to Spec');
    }
  });

  it('tells spec to revise its plan against the note work comes back with', () => {
    expect(opening('spec')?.agentPrompt?.value).toContain(
      'comes back from Implementation or Code Review',
    );
  });

  it('parks a task in the backlog when its pull request is closed without a merge', () => {
    const reaction = delivery?.reactions.find(
      (each) => each.happening.value === 'github.pull_request.closed-unmerged',
    );

    expect(reaction?.to.value).toBe('backlog');
  });

  it('tells code review to answer a question on the pull request instead of changing code', () => {
    const prompt = opening('code-review')?.agentPrompt?.value;

    expect(prompt).toMatch(/A\s+question is a question/);
    expect(prompt).toContain('you do not edit');
  });

  it('tells code review to send a conflict back to implementation rather than to a person', () => {
    const prompt = opening('code-review')?.agentPrompt?.value;

    expect(prompt).toContain('Do not rebase the branch yourself');
    expect(prompt).toMatch(/do not\s+ask a person to rebase it/);
    expect(prompt).toMatch(/name each\s+conflicting file/);
    expect(prompt).toContain('spotlight handover --next implementation');
  });

  it('tells code review to check the merge against the base branch, not the fork point, which never conflicts (R11-P1-99)', () => {
    const prompt = opening('code-review')?.agentPrompt?.value;

    expect(prompt).toContain(
      'git merge-tree --write-tree HEAD refs/spotlight/base-branch',
    );
    expect(prompt).toMatch(
      /not refs\/spotlight\/base: that is where the\s+branch forked, and a merge with it never conflicts/,
    );
  });

  it('tells implementation to push a rebased branch with a lease, which its harness lets through', () => {
    const prompt = opening('implementation')?.agentPrompt?.value;

    expect(prompt).toContain('git push --force-with-lease origin HEAD');
    expect(prompt).toMatch(/never with `--force` or `-f`/);
  });

  it('tells implementation to leave the pull request to code review', () => {
    expect(opening('implementation')?.agentPrompt?.value).toContain(
      'Do not open a pull request: Code Review opens it.',
    );
  });
});

describe('the claims of the built-in judges', () => {
  const claims = BUILT_IN_STATIONS.flatMap((each) => each.judge?.claims ?? []);

  it('can each be met or failed by every run, so the judge gives a run the same verdict each time', () => {
    for (const claim of claims) {
      expect(claim).not.toMatch(/^(When|If|Where|Each finding of)\b/);
    }
  });
});
