import type {
  CeilingRaiseRequest,
  StationSourceEditRequest,
  StationSourceEditsPort,
} from '@configuration/application/ports/station-source-edits.port';
import { CeilingRaise } from '@replays/domain/value-objects/ceiling-raise.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { StationBlock } from '@replays/domain/value-objects/station-block.vo';
import { ConfigurationStationSourceEditor } from '@replays/infrastructure/acl/configuration-station-source.editor';
import { SEARCHABLE_FIELDS } from '@shared-kernel/domain/value-objects/searchable-field';
import { describe, expect, it } from 'vitest';

const edit = {
  file: { path: 'main.tf', content: '' },
  teamId: 'team-core',
  teamKey: 'core',
  lineKey: 'delivery',
  stationKey: 'build',
  seed: StationBlock.of({ key: 'build', model: 'sonnet' }),
  candidate: StationBlock.of({ key: 'build', model: 'opus' }),
  configFiles: [{ path: 'prompts/build.md', content: 'Build it.\n' }],
  repositoryPaths: null,
  madeFiles: ['prompts/build-2.md'],
};

describe('ConfigurationStationSourceEditor', () => {
  it('asks Configuration to change only the fields a search may change', async () => {
    const asked: StationSourceEditRequest[] = [];
    const edits: StationSourceEditsPort = {
      raised: async () => {
        throw new Error('unused');
      },
      edited: async (request) => {
        asked.push(request);
        return {
          ok: true,
          files: [],
          unchecked: [],
          drifted: [],
          cautions: [],
          leftFiles: [],
          movedComments: [],
        };
      },
    };

    await new ConfigurationStationSourceEditor(edits).edited(edit);

    expect(asked[0]?.fields).toEqual([...SEARCHABLE_FIELDS]);
    expect(asked[0]?.candidate).toEqual({ key: 'build', model: 'opus' });
  });

  it('names a failure in the config pull request’s own terms', async () => {
    const edits: StationSourceEditsPort = {
      raised: async () => {
        throw new Error('unused');
      },
      edited: async () => ({
        ok: false,
        failure: {
          code: 'unparsable',
          message: 'The file does not parse.',
          attribute: null,
          expression: null,
          wanted: null,
        },
      }),
    };

    const answer = await new ConfigurationStationSourceEditor(edits).edited(
      edit,
    );

    expect(!answer.ok && answer.reason.code).toBe('file-unparsable');
  });

  it('raises the line’s monthly_ceiling in its search block, from what it writes or from unwritten when sized (R11-P2-86)', async () => {
    const asked: CeilingRaiseRequest[] = [];
    const edits: StationSourceEditsPort = {
      raised: async (request) => {
        asked.push(request);
        return {
          ok: true,
          files: [],
          unchecked: [],
          drifted: [],
          cautions: [],
          leftFiles: [],
          movedComments: [],
        };
      },
      edited: async () => {
        throw new Error('unused');
      },
    };
    const editor = new ConfigurationStationSourceEditor(edits);
    const raiseFrom = (written: number | null) =>
      CeilingRaise.ofMonth({
        written: written === null ? null : Money.of(written, 'USD'),
        needed: Money.of(55.62, 'USD'),
      });
    const raised = async (written: number | null) => {
      const raise = raiseFrom(written);

      if (!raise) {
        throw new Error('no raise');
      }
      await editor.raised({
        file: edit.file,
        teamId: 'team-core',
        teamKey: 'core',
        lineKey: 'delivery',
        stationKey: null,
        raise,
        configFiles: [],
        repositoryPaths: null,
      });
    };

    await raised(40);
    await raised(null);

    expect(asked).toMatchObject([
      { block: 'search', attribute: 'monthlyCeiling', from: 40, to: 56 },
      { block: 'search', attribute: 'monthlyCeiling', from: null, to: 56 },
    ]);
  });
});
