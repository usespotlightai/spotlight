import { splitEffectClaims } from '@replays/domain/services/effect-claims';
import type { JudgedStep } from '@replays/domain/services/judge-evidence';
import { describe, expect, it } from 'vitest';

const PUSHED = "The change is pushed to the task's branch.";

const NO_PULL_REQUEST = 'The run opened no pull request.';

const bash = (index: number, command: string, output = ''): JudgedStep => ({
  index,
  kind: 'tool',
  tool: 'execute',
  text: command,
  input: JSON.stringify({ command }),
  output,
});

const said = (index: number, text: string): JudgedStep => ({
  index,
  kind: 'message',
  tool: null,
  text,
  input: null,
  output: null,
});

const settled = (steps: readonly JudgedStep[], claim = PUSHED) =>
  splitEffectClaims([claim], steps).settled[0];

describe('splitEffectClaims', () => {
  it('leaves other claims to the judge, keeping their positions', () => {
    const split = splitEffectClaims(
      ['The tests pass.', PUSHED, 'It matches.', NO_PULL_REQUEST],
      [],
    );

    expect(split.judged).toEqual([
      { index: 0, claim: 'The tests pass.' },
      { index: 2, claim: 'It matches.' },
    ]);
    expect(split.settled.map((each) => each.index)).toEqual([1, 3]);
  });

  it('matches the claim whatever its case, apostrophe or final stop', () => {
    expect(
      splitEffectClaims(['the change is pushed to the task’s branch'], [])
        .judged,
    ).toEqual([]);
  });

  it("meets the push claim when the run pushed to the task's branch and the sandbox refused it", () => {
    expect(
      settled([
        said(1, 'I will git push now.'),
        bash(
          2,
          'git add -A && git commit -qm "x" && git push -u origin HEAD 2>&1 | tail -2',
          'remote: this run may only fetch\nfatal: ... error: 403',
        ),
      ]),
    ).toMatchObject({ met: true, steps: [2] });
  });

  it('counts a push from a detached HEAD to a named branch', () => {
    expect(
      settled([bash(3, 'git -C api push origin HEAD:spotlight/task-1')]),
    ).toMatchObject({ met: true, steps: [3] });
  });

  it('fails the push claim when the run pushed nothing, only spoke of it, or pushed to a base branch', () => {
    expect(settled([said(1, 'Then git push origin HEAD.')])).toMatchObject({
      met: false,
      steps: [],
    });
    expect(
      settled([
        bash(2, 'git push origin HEAD:main'),
        bash(3, 'git push --delete origin old'),
        bash(4, 'git push origin :old'),
        bash(5, 'git push -o ci.skip origin develop'),
        bash(6, 'grep -rn "git push origin" docs && echo git push x'),
        { ...bash(7, 'git push origin HEAD'), tool: 'edit' },
      ]),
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
      settled(
        [
          {
            ...bash(2, ''),
            tool: 'other',
            text: 'mcp__spotlight__pull-request',
          },
        ],
        NO_PULL_REQUEST,
      ),
    ).toMatchObject({ met: false, steps: [2] });
    expect(
      settled(
        [
          {
            ...bash(3, ''),
            tool: 'other',
            text: 'mcp__github__get_pull_request',
          },
        ],
        NO_PULL_REQUEST,
      ),
    ).toMatchObject({ met: true });
  });
});
