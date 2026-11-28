import {
  personlessCallDenial,
  unofferedTool,
} from '@integrations/domain/services/personless-calls';
import { ActsAs } from '@integrations/domain/value-objects/acts-as.vo';
import { ApprovalNeeded } from '@integrations/domain/value-objects/approval-needed.vo';
import { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';
import { ProvidedTool } from '@integrations/domain/value-objects/provided-tool.vo';
import { ToolBacking } from '@integrations/domain/value-objects/tool-backing.vo';
import { ToolName } from '@integrations/domain/value-objects/tool-name.vo';
import { describe, expect, it } from 'vitest';

const tool = (
  readOnly: boolean,
  approval: ApprovalNeeded | null = null,
): ProvidedTool =>
  ProvidedTool.of({
    integration: IntegrationKey.of('clairic'),
    name: 'extract',
    description: 'Extracts the failing test from a CI log',
    backing: ToolBacking.action('extract'),
    readOnly,
    approval,
  });

const approved = ApprovalNeeded.of({ because: 'it costs money' }, 'extract');

describe('personlessCallDenial', () => {
  it('lets every caller call a read-only tool that acts as the team', () => {
    for (const caller of ['lookup', 'hook', 'replay'] as const) {
      expect(
        personlessCallDenial(caller, tool(true), ActsAs.team()),
      ).toBeNull();
    }
  });

  it('lets only a hook call a tool that is not read-only', () => {
    expect(personlessCallDenial('hook', tool(false), ActsAs.team())).toBeNull();
    expect(personlessCallDenial('lookup', tool(false), ActsAs.team())).toBe(
      'calls clairic.extract, which is not read-only. A lookup calls its tool on every event it reads',
    );
    expect(personlessCallDenial('replay', tool(false), ActsAs.team())).toBe(
      'calls clairic.extract, which is not read-only',
    );
  });

  it('names the caller that cannot approve a call', () => {
    expect(
      personlessCallDenial('replay', tool(true, approved), ActsAs.team()),
    ).toBe(
      "calls clairic.extract, which needs a person's approval before each call. A replay cannot approve the call",
    );
  });

  it('names the caller that acts as nobody', () => {
    expect(personlessCallDenial('lookup', tool(true), ActsAs.requester())).toBe(
      'names clairic.extract, which acts as the person who started a task. A lookup acts as nobody',
    );
  });

  it('names a tool no integration offers', () => {
    expect(unofferedTool(ToolName.of('gone.extract'))).toBe(
      'names gone.extract, which no integration of the team offers',
    );
  });
});
