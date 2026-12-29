import type {
  CeilingRaiseRequest,
  StationSourceEdited as EditsOutcome,
  StationSourceEditFailureCode,
  StationSourceEditsPort,
  StationSourceField,
} from '@configuration/application/ports/station-source-edits.port';
import type {
  CeilingRaiseEdit,
  StationSourceEdit,
  StationSourceEdited,
  StationSourceEditorPort,
} from '@replays/application/ports/station-source-editor.port';
import type { RaisedCeiling } from '@replays/domain/value-objects/ceiling-raise.vo';
import { ConfigPullRequestReason } from '@replays/domain/value-objects/config-pull-request-reason.vo';
import type { ConfigPullRequestError } from '@replays/domain/value-objects/config-pull-request-state';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import {
  SEARCHABLE_FIELDS,
  type SearchableField,
} from '@shared-kernel/domain/value-objects/searchable-field';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';

const SOURCE_FIELDS: Readonly<Record<SearchableField, StationSourceField>> = {
  prompt: 'prompt',
  harness: 'harness',
  model: 'model',
  effort: 'effort',
  profile: 'profile',
  skills: 'skills',
  tools: 'tools',
  decisions: 'decisions',
  memories: 'memories',
  description: 'description',
};

// The block and attribute a raised ceiling is written in.
const WHERE_RAISED: Readonly<
  Record<RaisedCeiling, Pick<CeilingRaiseRequest, 'block' | 'attribute'>>
> = {
  search: { block: 'search', attribute: 'ceiling' },
  replay_check: { block: 'replay_check', attribute: 'ceiling' },
  search_month: { block: 'search', attribute: 'monthlyCeiling' },
};

const ERRORS: Readonly<
  Record<StationSourceEditFailureCode, ConfigPullRequestError>
> = {
  unparsable: 'file-unparsable',
  'block-not-found': 'block-not-found',
  'blocks-ambiguous': 'blocks-ambiguous',
  'computed-attribute': 'computed-attribute',
  'base-changed': 'base-changed',
  'file-missing': 'file-missing',
  'edit-failed': 'edit-failed',
};

export class ConfigurationStationSourceEditor implements StationSourceEditorPort {
  constructor(private readonly edits: StationSourceEditsPort) {}

  async edited(edit: StationSourceEdit): Promise<StationSourceEdited> {
    const edited = await this.edits.edited({
      file: edit.file,
      teamId: edit.teamId,
      teamKey: edit.teamKey,
      lineKey: LineKey.of(edit.lineKey),
      stationKey: StationKey.of(edit.stationKey),
      seed: edit.seed.value,
      candidate: edit.candidate.value,
      fields: SEARCHABLE_FIELDS.map((each) => SOURCE_FIELDS[each]),
      configFiles: edit.configFiles,
      repositoryPaths: edit.repositoryPaths,
      madeFiles: edit.madeFiles,
    });

    return outcomeOf(edited);
  }

  async raised(edit: CeilingRaiseEdit): Promise<StationSourceEdited> {
    const { raise } = edit;

    return outcomeOf(
      await this.edits.raised({
        file: edit.file,
        teamId: edit.teamId,
        teamKey: edit.teamKey,
        lineKey: LineKey.of(edit.lineKey),
        stationKey:
          edit.stationKey === null ? null : StationKey.of(edit.stationKey),
        ...WHERE_RAISED[raise.ceiling],
        from: raise.from?.amount ?? null,
        to: raise.to.amount,
        configFiles: edit.configFiles,
        repositoryPaths: edit.repositoryPaths,
      }),
    );
  }
}

const outcomeOf = (edited: EditsOutcome): StationSourceEdited =>
  edited.ok
    ? {
        ok: true,
        files: edited.files,
        unchecked: edited.unchecked,
        drifted: edited.drifted,
        cautions: edited.cautions,
        leftFiles: edited.leftFiles,
        movedComments: edited.movedComments,
      }
    : {
        ok: false,
        reason: ConfigPullRequestReason.of({
          code: ERRORS[edited.failure.code],
          message: edited.failure.message,
          attribute: edited.failure.attribute,
          expression: edited.failure.expression,
          wanted: edited.failure.wanted,
        }),
      };
