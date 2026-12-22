import { replayDenial } from '@integrations/domain/services/replay-hooks';
import { ActsAs } from '@integrations/domain/value-objects/acts-as.vo';
import { HookStepName } from '@integrations/domain/value-objects/hook-step-name.vo';
import type { HookStep } from '@integrations/domain/value-objects/hook.vo';
import { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';
import { ProvidedTool } from '@integrations/domain/value-objects/provided-tool.vo';
import { ToolBacking } from '@integrations/domain/value-objects/tool-backing.vo';
import { ToolName } from '@integrations/domain/value-objects/tool-name.vo';
import { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import { describe, expect, it } from 'vitest';

const call = (name: string, tool: string): HookStep => ({
  name: HookStepName.of(name),
  kind: 'call',
  tool: ToolName.of(tool),
});

const request: HookStep = {
  name: HookStepName.of('notify'),
  kind: 'request',
  url: new URL('https://hooks.example.com'),
  headers: [],
  fromNetwork: false,
  placement: RunnerPlacement.anywhere(),
};

const provided = (readOnly: boolean): ProvidedTool =>
  ProvidedTool.of({
    integration: IntegrationKey.of('clairic'),
    name: 'extract',
    description: 'Extracts the failing test from a CI log',
    backing: ToolBacking.action('extract'),
    readOnly,
  });

const offered = (readOnly: boolean, actsAs = ActsAs.team()) => ({
  provided: provided(readOnly),
  actsAs,
});

describe('replayDenial', () => {
  it('lets a hook run in a replay when every step calls a read-only tool', () => {
    expect(
      replayDenial([
        { step: call('extract', 'clairic.extract'), offered: offered(true) },
      ]),
    ).toBeNull();
  });

  it('names the first step that is not read-only', () => {
    expect(
      replayDenial([
        { step: call('extract', 'clairic.extract'), offered: offered(true) },
        { step: call('file', 'clairic.extract'), offered: offered(false) },
      ]),
    ).toBe('Step file calls clairic.extract, which is not read-only.');
  });

  it('skips a hook that sends a request or names a tool no integration offers', () => {
    expect(replayDenial([{ step: request, offered: null }])).toBe(
      'Step notify sends a request, and a replay sends none.',
    );
    expect(
      replayDenial([{ step: call('extract', 'gone.extract'), offered: null }]),
    ).toBe(
      'Step extract names gone.extract, which no integration of the team offers.',
    );
  });

  it('skips a hook whose tool acts as the person who started a task', () => {
    expect(
      replayDenial([
        {
          step: call('extract', 'clairic.extract'),
          offered: offered(true, ActsAs.requester()),
        },
      ]),
    ).toBe(
      'Step extract names clairic.extract, which acts as the person who started a task. A replay acts as nobody.',
    );
  });
});
