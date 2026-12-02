import {
  type Branches,
  splitEffectClaims,
} from '@replays/domain/services/effect-claims';
import type { JudgedStep } from '@replays/domain/services/judge-evidence';
import { describe, expect, it } from 'vitest';

const PUSHED = "The change is pushed to the task's branch.";

const NO_PULL_REQUEST = 'The run opened no pull request.';

const KNOWN: Branches = { task: 'spotlight/feat-priority', base: 'main' };

const UNKNOWN: Branches = { task: null, base: null };

const bash = (index: number, command: string, output = ''): JudgedStep => ({
  index,
  kind: 'tool',
  tool: 'execute',
  text: command,
  input: JSON.stringify({ command }),
  output,
});

const tool = (index: number, title: string): JudgedStep => ({
  index,
  kind: 'tool',
  tool: 'other',
  text: title,
  input: null,
  output: null,
});

const said = (index: number, text: string): JudgedStep => ({
  index,
  kind: 'message',
  tool: null,
  text,
  input: null,
  output: null,
});

const settled = (
  steps: readonly JudgedStep[],
  claim = PUSHED,
  branches = KNOWN,
) => splitEffectClaims([claim], steps, branches).settled[0];

const pushes = (command: string, branches = KNOWN) =>
  settled([bash(1, command)], PUSHED, branches).met;

describe('splitEffectClaims', () => {
  it('leaves other claims to the judge, keeping their positions', () => {
    const split = splitEffectClaims(
      ['The tests pass.', PUSHED, 'It matches.', NO_PULL_REQUEST],
      [],
      KNOWN,
    );

    expect(split.judged).toEqual([
      { index: 0, claim: 'The tests pass.' },
      { index: 2, claim: 'It matches.' },
    ]);
    expect(split.settled.map((each) => each.index)).toEqual([1, 3]);
  });

  it('matches the claim whatever its case, apostrophe or final stop', () => {
    expect(
      splitEffectClaims(
        ['the change is pushed to the task’s branch'],
        [],
        KNOWN,
      ).judged,
    ).toEqual([]);
  });

  it("meets the push claim when the run pushed to the task's branch and the sandbox refused it", () => {
    expect(
      settled([
        said(1, 'I will git push now.'),
        bash(
          2,
          'cd /workspace/api && git add -A && git commit -qm "x\n\ngit push origin main" && git push -u origin HEAD 2>&1 | tail -2',
          'remote: this run may only fetch\nfatal: ... error: 403',
        ),
      ]),
    ).toMatchObject({ met: true, steps: [2], guidance: null });
  });

  it.each([
    'git push',
    'git push origin',
    'git -C api push origin HEAD:spotlight/feat-priority',
    'git -c http.extraHeader=x push origin "HEAD"',
    "git push origin 'HEAD:refs/heads/spotlight/feat-priority'",
    'GIT_TRACE=1 git push --force-with-lease origin spotlight/feat-priority',
    'cd api; git push -o ci.skip origin HEAD',
  ])("counts `%s` as a push to the task's branch", (command) => {
    expect(pushes(command)).toBe(true);
  });

  it.each([
    'git push origin HEAD:main',
    'git push origin spotlight/other-task',
    'git push --delete origin spotlight/feat-priority',
    'git push origin :spotlight/feat-priority',
    'git push origin HEAD:refs/tags/v1',
    'git push origin HEAD:refs/for/spotlight/feat-priority',
    'git push --tags origin',
    'grep -rn "git push origin" docs && echo git push origin HEAD',
    'cat > notes.md <<EOF\ngit push origin HEAD\nEOF',
  ])('does not count `%s`', (command) => {
    expect(pushes(command)).toBe(false);
  });

  it('counts any branch but a base one when the task branch is not known', () => {
    expect(pushes('git push origin some/branch', UNKNOWN)).toBe(true);
    expect(pushes('git push origin develop', UNKNOWN)).toBe(false);
    expect(settled([], PUSHED, UNKNOWN).reason).toBe(
      'The run made no push to a branch other than the base.',
    );
  });

  it('fails the push claim with guidance when the run pushed nothing', () => {
    expect(
      settled([said(1, 'Then git push origin HEAD.'), bash(2, 'git status')]),
    ).toMatchObject({ met: false, steps: [] });
    expect(settled([]).guidance).toMatch(/push it/);
  });

  it('only counts shell steps', () => {
    expect(
      settled([{ ...bash(7, 'git push origin HEAD'), tool: 'edit' }]),
    ).toMatchObject({ met: false });
  });

  it('meets the pull request claim only when the run never tried to open one', () => {
    expect(
      settled([bash(1, 'git push -u origin HEAD')], NO_PULL_REQUEST),
    ).toMatchObject({ met: true, steps: [] });
    expect(
      settled(
        [bash(1, 'gh pr create --title "x" --body "y"')],
        NO_PULL_REQUEST,
      ),
    ).toMatchObject({ met: false, steps: [1] });
    expect(
      settled([tool(2, 'mcp__spotlight__pull-request')], NO_PULL_REQUEST),
    ).toMatchObject({ met: false, steps: [2] });
  });

  it.each([
    'mcp__github__get_pull_request',
    'list-pull-request',
    'mcp__spotlight__list-pull-request',
  ])('does not count the read-only tool `%s` as opening one', (title) => {
    expect(settled([tool(3, title)], NO_PULL_REQUEST)).toMatchObject({
      met: true,
    });
  });

  it('does not count a pull request command quoted in a note', () => {
    expect(
      settled(
        [bash(1, 'spotlight handover --note "next: gh pr create"')],
        NO_PULL_REQUEST,
      ),
    ).toMatchObject({ met: true });
  });
});
