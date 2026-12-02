import {
  shellLookupsOf,
  SHELL_STARTS_IN,
} from '@maintenance/domain/services/shell-lookups';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

const REPO = '/workspace/qa-tidepool';

const lookupsOf = (command: string, folder: string | null = REPO) =>
  shellLookupsOf(command, folder).lookups;

describe('the files a shell command reads', () => {
  it('reads every file that cat, head, tail, less, nl and wc print, from the folder the shell stands in', () => {
    expect(
      lookupsOf('cat docs/WRITING.md; echo ----; cat docs/glossary/README.md')
        .reads,
    ).toEqual([`${REPO}/docs/WRITING.md`, `${REPO}/docs/glossary/README.md`]);
    expect(lookupsOf('head -n 40 api/src/app.ts api/src/db.ts').reads).toEqual([
      `${REPO}/api/src/app.ts`,
      `${REPO}/api/src/db.ts`,
    ]);
    expect(lookupsOf('head -40 README.md').reads).toEqual([
      `${REPO}/README.md`,
    ]);
    expect(lookupsOf('tail -n +5 SPEC.md').reads).toEqual([`${REPO}/SPEC.md`]);
    expect(lookupsOf('less -N cli/src/main.ts').reads).toEqual([
      `${REPO}/cli/src/main.ts`,
    ]);
    expect(lookupsOf('nl -ba api/src/db.ts').reads).toEqual([
      `${REPO}/api/src/db.ts`,
    ]);
    expect(lookupsOf('wc -l api/src/*.ts api/src/db.ts').reads).toEqual([
      `${REPO}/api/src/db.ts`,
    ]);
  });

  it('reads no file for a lone -, which names the standard input', () => {
    expect(lookupsOf('cat -').reads).toEqual([]);
    expect(lookupsOf('head -n 5 - api/src/app.ts').reads).toEqual([
      `${REPO}/api/src/app.ts`,
    ]);
  });

  it('reads no file that rg --files only lists', () => {
    expect(lookupsOf('rg --files api/src | head')).toEqual({
      reads: [],
      searches: [],
      shownFrom: [REPO],
    });
    expect(lookupsOf('rg --type-list').searches).toEqual([]);
  });

  it('reads the lines that sed -n prints, and nothing sed changes', () => {
    expect(lookupsOf('sed -n 1,80p api/src/app.ts').reads).toEqual([
      `${REPO}/api/src/app.ts`,
    ]);
    expect(
      lookupsOf("sed -n '1,40p;90,120p' api/src/app.ts web/src/App.tsx").reads,
    ).toEqual([`${REPO}/api/src/app.ts`, `${REPO}/web/src/App.tsx`]);
    expect(lookupsOf("sed -n '/^## Setup/,/^## /p' README.md").reads).toEqual([
      `${REPO}/README.md`,
    ]);
    expect(lookupsOf("sed -n -e '10,20p' SPEC.md").reads).toEqual([
      `${REPO}/SPEC.md`,
    ]);

    for (const command of [
      "sed 's/a/b/' api/src/app.ts",
      "sed -i -n '1,5p' api/src/app.ts",
      "sed -ni '1,5p' api/src/app.ts",
      "sed -n 's/a/b/p' api/src/app.ts",
      "sed -n '1,5w out.txt' api/src/app.ts",
    ]) {
      expect({ command, reads: lookupsOf(command).reads }).toEqual({
        command,
        reads: [],
      });
    }
  });

  it('follows cd through the command, and a path that leaves for an unknown folder reads nothing', () => {
    const walked = shellLookupsOf(
      'cd /workspace/qa-tidepool && cat docs/x.md && cd api && head src/app.ts',
      SHELL_STARTS_IN,
    );

    expect(walked.lookups.reads).toEqual([
      `${REPO}/docs/x.md`,
      `${REPO}/api/src/app.ts`,
    ]);
    expect(walked.folder).toBe(`${REPO}/api`);
    expect(shellLookupsOf('cd ~ && cat .bashrc', REPO)).toEqual({
      lookups: { reads: [], searches: [], shownFrom: null },
      folder: null,
    });
    expect(shellLookupsOf('cd "$HOME"; cat notes.md', REPO).folder).toBeNull();
    expect(lookupsOf('cat docs/x.md', null).reads).toEqual([]);
    expect(
      lookupsOf('cat /workspace/qa-tidepool/docs/x.md', null).reads,
    ).toEqual([`${REPO}/docs/x.md`]);
  });

  it('reads only files in the workspace, and no path the shell expands', () => {
    expect(
      lookupsOf(
        'cat /tmp/body.md ~/.gitconfig ../../etc/passwd $FILE `ls` docs/*.md docs/a.md',
      ).reads,
    ).toEqual([`${REPO}/docs/a.md`]);
  });

  it('reads with only the first command of a pipe, and nothing from a heredoc or a redirect', () => {
    expect(lookupsOf('cat api/src/app.ts | head -20').reads).toEqual([
      `${REPO}/api/src/app.ts`,
    ]);
    expect(lookupsOf('grep foo api/src |& cat secret.md').reads).toEqual([]);
    expect(lookupsOf('cat api/src/app.ts 2>&1 | head').reads).toEqual([
      `${REPO}/api/src/app.ts`,
    ]);
    expect(lookupsOf('git diff | tail -n 20 notes.md').reads).toEqual([]);

    for (const command of [
      'cat > /workspace/qa-tidepool/docs/x.md <<EOF\nsee api/src/app.ts\nEOF',
      "cat <<'EOF'\ncat api/src/app.ts\nEOF",
      'cat < api/src/app.ts',
      'echo cat api/src/app.ts',
    ]) {
      expect({ command, reads: lookupsOf(command).reads }).toEqual({
        command,
        reads: [],
      });
    }
  });
});

describe('the text a shell command searches for', () => {
  it('keeps the literal pattern of grep, rg and git grep as the search', () => {
    expect(
      shellLookupsOf(
        'cd /workspace/qa-tidepool && grep -rn "statusSchema" api/src | head',
        SHELL_STARTS_IN,
      ).lookups.searches,
    ).toEqual([{ tool: 'grep', pattern: 'statusSchema' }]);
    expect(lookupsOf("rg -n 'create incident' api").searches).toEqual([
      { tool: 'rg', pattern: 'create incident' },
    ]);
    expect(lookupsOf('git grep -n webhookSecret -- api').searches).toEqual([
      { tool: 'git grep', pattern: 'webhookSecret' },
    ]);
    expect(lookupsOf('grep -rn -e statusSchema api').searches).toEqual([
      { tool: 'grep', pattern: 'statusSchema' },
    ]);
    expect(lookupsOf('grep -rnF "a.b(c)" api').searches).toEqual([
      { tool: 'grep', pattern: 'a.b(c)' },
    ]);
    expect(
      lookupsOf('grep -rn --include="*.ts" -A3 statusSchema api').searches,
    ).toEqual([{ tool: 'grep', pattern: 'statusSchema' }]);
  });

  it('keeps no search for a regular expression, several patterns, a pattern file, or text piped in', () => {
    for (const command of [
      'grep -rn "status\\|state" api',
      'grep -rnE "status(Schema)?" api',
      'rg "^export" api',
      'grep -rn -e status -e state api',
      'grep -rn -f patterns.txt api',
      'git status | grep modified',
      'npm test 2>&1 | grep -E "Tests|FAIL"',
      'grep statusSchema',
    ]) {
      expect({ command, searches: lookupsOf(command).searches }).toEqual({
        command,
        searches: [],
      });
    }
  });
});

describe('what a shell command shows', () => {
  it('shows its output from the folder it stands in when it only reads, searches and lists', () => {
    expect(lookupsOf('ls api/src').shownFrom).toEqual([
      REPO,
      `${REPO}/api/src`,
    ]);
    expect(
      lookupsOf('find . -name "*.ts" | sort | head -50').shownFrom,
    ).toEqual([REPO]);
    expect(lookupsOf('git ls-files | grep test').shownFrom).toEqual([REPO]);
    expect(
      lookupsOf('grep -rn "x.y" api; echo ---; cat a.md').shownFrom,
    ).toEqual([REPO]);
    expect(lookupsOf('ls -R api').shownFrom).toEqual([REPO]);
  });

  it('shows nothing it can vouch for when it runs any other program or writes a file', () => {
    for (const command of [
      'git status',
      'git status --short | head; ls',
      'npm test',
      'echo done',
      'cat > notes.md <<EOF\nhello\nEOF',
      'cat a.md > b.md',
      'find . -name "*.orig" -delete',
      'ls | xargs rm',
      'cd /workspace/qa-tidepool && for i in 1 2 3 4; do out=$(bash scripts/docs-lint.sh 2>&1); done',
      "python3 - <<'E'\nprint(open('a.md').read())\nE",
    ]) {
      expect({ command, shownFrom: lookupsOf(command).shownFrom }).toEqual({
        command,
        shownFrom: null,
      });
    }
  });

  it('keeps a discarded error output from stopping a listing', () => {
    expect(lookupsOf('ls api 2>/dev/null').shownFrom).toEqual([
      REPO,
      `${REPO}/api`,
    ]);
    expect(lookupsOf('grep -rn statusSchema api 2>&1 | head').searches).toEqual(
      [{ tool: 'grep', pattern: 'statusSchema' }],
    );
  });
});

describe('the lookups of the false positives an agent runs', () => {
  it('finds no read and no search in a status, a test, an echo or a heredoc', () => {
    for (const command of [
      'git status',
      'npm test',
      'echo "cat api/src/app.ts"',
      'cat > file <<EOF\ngrep -rn statusSchema api\nEOF',
      'cd /workspace/qa-tidepool && for i in 1 2 3 4; do out=$(bash scripts/docs-lint.sh 2>&1); done',
      'spotlight handover --next done --note "cat api/src/app.ts"',
    ]) {
      const { reads, searches } = lookupsOf(command);

      expect({ command, reads, searches }).toEqual({
        command,
        reads: [],
        searches: [],
      });
    }
  });

  it('never reads outside the workspace, nor a path it did not resolve, whatever the command', () => {
    const word = fc.constantFrom(
      'cat',
      'head',
      'sed',
      '-n',
      '1,5p',
      'grep',
      '-rn',
      'cd',
      '..',
      '/',
      '/tmp',
      '/workspace',
      'docs/a.md',
      '../b.md',
      '~',
      '$X',
      '&&',
      ';',
      '|',
      '>',
      'echo',
      "'",
      '"',
      '<<EOF',
      '\n',
      'EOF',
    );

    fc.assert(
      fc.property(
        fc.array(word, { maxLength: 30 }),
        fc.constantFrom(REPO, SHELL_STARTS_IN, null),
        (words, folder) => {
          const walked = shellLookupsOf(words.join(' '), folder);

          for (const read of walked.lookups.reads) {
            expect(read).toMatch(/^\/workspace\/[^\s$~*]+$/);
            expect(read.split('/')).not.toContain('..');
          }

          for (const search of walked.lookups.searches) {
            expect(search.pattern.trim()).not.toBe('');
          }
        },
      ),
    );
  });
});
