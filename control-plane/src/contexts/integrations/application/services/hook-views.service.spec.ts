import type { TeamDirectoryPort } from '@identity/application/ports/team-directory.port';
import { HookViews } from '@integrations/application/services/hook-views.service';
import { hookToSave } from '@integrations/application/services/hooks-to-save';
import { HookCompiler } from '@integrations/infrastructure/hooks/hook-compiler';
import { writtenHookDocumentOf } from '@integrations/infrastructure/hooks/written-hook-document';
import { CelExpressionEngine } from '@platform/expressions/cel-expression.engine';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { describe, expect, it } from 'vitest';

const compiler = new HookCompiler(new CelExpressionEngine());

const guarding = (path: string) => ({
  key: 'dba',
  on: 'pull-request.opening',
  match: { paths: [path] },
  steps: [{ name: 'review', request: { url: 'https://acme.com/' } }],
  signing: { secretVersion: 1 },
});

const viewOf = (definition: Readonly<Record<string, unknown>>) =>
  new HookViews(partial<TeamDirectoryPort>({}), compiler).onTeam(
    {
      id: 'hook_1',
      teamId: TeamId.of('team_1'),
      key: 'dba',
      version: 1,
      definition,
      written: writtenHookDocumentOf('dba', definition),
    },
    'core',
  );

describe('HookViews', () => {
  it('warns of what a stored hook cannot be saved with again', () => {
    const [warning, ...others] = viewOf(guarding('db//')).warnings;

    expect(others).toEqual([]);
    expect(warning.isWarning).toBe(true);
    expect(warning.field.rendered).toBe('match.paths[0]');
    expect(warning.reason).toBe(
      'has two / in a row, which no changed file has. Write one, as in db/. This hook stays as it is, but it cannot be saved again like this',
    );
    expect(compiler.compile(guarding('db//'))).toMatchObject({ ok: true });
    expect(hookToSave(compiler, guarding('db//'))).toMatchObject({ ok: false });
  });

  it('says what is wrong with a stored hook that does not compile any more', () => {
    const { warnings } = viewOf({ ...guarding('db/'), when: 'event.nobody' });

    expect(warnings.map((each) => each.field.rendered)).toEqual(['when']);
  });

  it('warns of nothing in a hook that can be saved', () => {
    expect(viewOf(guarding('db/')).warnings).toEqual([]);
    expect(hookToSave(compiler, guarding('db/'))).toMatchObject({ ok: true });
  });
});
