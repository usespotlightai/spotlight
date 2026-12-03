import {
  shellCommandsOf,
  shellStatementsOf,
} from '@shared-kernel/domain/services/shell-commands';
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

  it('says which commands hand their status to a pipe or to `||`', () => {
    expect(
      shellStatementsOf('npm test 2>&1 | tail -8 || true; a |& b && c'),
    ).toEqual([
      { words: ['npm', 'test'], link: 'pipe' },
      { words: ['tail', '-8'], link: 'or' },
      { words: ['true'], link: null },
      { words: ['a'], link: 'pipe' },
      { words: ['b'], link: null },
      { words: ['c'], link: null },
    ]);
  });
});
