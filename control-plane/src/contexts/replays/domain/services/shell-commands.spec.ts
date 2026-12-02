import { shellCommandsOf } from '@replays/domain/services/shell-commands';
import { describe, expect, it } from 'vitest';

describe('shellCommandsOf', () => {
  it('splits on separators and removes quotes', () => {
    expect(
      shellCommandsOf(
        `cd api && git commit -m "a; b" || echo 'no'; git push | tail -2`,
      ),
    ).toEqual([
      ['cd', 'api'],
      ['git', 'commit', '-m', 'a; b'],
      ['echo', 'no'],
      ['git', 'push'],
      ['tail', '-2'],
    ]);
  });

  it('drops redirections and their targets', () => {
    expect(shellCommandsOf('git push origin HEAD 2>&1 >out.log')).toEqual([
      ['git', 'push', 'origin', 'HEAD'],
    ]);
  });

  it('skips heredoc bodies and comments', () => {
    expect(
      shellCommandsOf(
        "cat > a.md <<'EOF'\ngit push origin HEAD\nEOF\n# git push\nls",
      ),
    ).toEqual([['cat'], ['ls']]);
  });
});
