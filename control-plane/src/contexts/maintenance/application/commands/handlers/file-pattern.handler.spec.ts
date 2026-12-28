import {
  FilePatternCommand,
  type FiledTaskEdit,
} from '@maintenance/application/commands/file-pattern.command';
import { FilePatternHandler } from '@maintenance/application/commands/handlers/file-pattern.handler';
import type {
  PatternFiling,
  TaskEdit,
} from '@maintenance/application/services/pattern-filing.service';
import type { TeamPatterns } from '@maintenance/application/services/team-patterns.service';
import { aSurfacedPattern } from '@maintenance/domain/aggregates/pattern.fake-spec';
import { PatternNotRoutableError } from '@maintenance/domain/exceptions/pattern-not-routable.error';
import { PatternVersionConflictError } from '@maintenance/domain/exceptions/pattern-version-conflict.error';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { describe, expect, it } from 'vitest';

const PATTERN = aSurfacedPattern('pattern_1', new Date('2026-12-04T12:00:00Z'));

const filingWith = (refusal: Error | null = null) => {
  const asked: unknown[] = [];
  const tries: string[] = [];
  const seen: unknown[] = [];
  const handler = new FilePatternHandler(
    partial<TeamPatterns>({
      toChange: async ({ teamId, patternId, viewerId }, action) => {
        seen.push([teamId, patternId, viewerId, action]);

        return {
          viewer: partial<Awaited<ReturnType<TeamPatterns['seen']>>['viewer']>({
            by: UserId.of('user_1'),
          }),
          pattern: PATTERN,
        };
      },
    }),
    partial<PatternFiling>({
      file: async (id, by, edit?: TaskEdit) => {
        tries.push(id.value);

        if (refusal) {
          throw refusal;
        }
        asked.push([
          id.value,
          by?.value,
          edit && { ...edit, stationId: edit.stationId?.value ?? null },
        ]);

        return PATTERN;
      },
    }),
  );

  return { handler, asked, seen, tries };
};

const command = (task?: FiledTaskEdit) =>
  new FilePatternCommand('team_1', 'pattern_1', 'user_1', task);

describe('filing a pattern a person chose', () => {
  it('files it in that person’s name, with the title, text and station they chose', async () => {
    const { handler, asked, seen } = filingWith();
    const edit = {
      title: 'Check settings for null',
      description: 'Add the check to the settings reader.',
      stationId: 'station_review',
    };

    await handler.execute(command(edit));

    expect(seen).toEqual([['team_1', 'pattern_1', 'user_1', 'file']]);
    expect(asked).toEqual([['pattern_1', 'user_1', edit]]);
  });

  it('files it as Spotlight drafted it when they changed nothing', async () => {
    const { handler, asked } = filingWith();

    await handler.execute(command());

    expect(asked).toEqual([
      [
        'pattern_1',
        'user_1',
        { title: null, description: null, stationId: null },
      ],
    ]);
  });

  it('tells the person why it cannot be filed', async () => {
    const { handler } = filingWith(
      new PatternNotRoutableError('its cause is in the station config'),
    );

    await expect(handler.execute(command())).rejects.toMatchObject({
      name: 'TranslatedDomainError',
      message:
        'The pattern cannot be filed: its cause is in the station config.',
    });
  });

  it('files it once, whatever comes in between: a second try could file a second task or ask for a second search', async () => {
    const { handler, tries } = filingWith(new PatternVersionConflictError());

    await expect(handler.execute(command())).rejects.toMatchObject({
      kind: 'conflict',
    });
    expect(tries).toEqual(['pattern_1']);
  });
});
