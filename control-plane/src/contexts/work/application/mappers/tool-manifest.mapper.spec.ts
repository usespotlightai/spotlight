import { InputSchema } from '@shared-kernel/domain/value-objects/input-schema.vo';
import { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import {
  toolManifestOf,
  trialToolManifestOf,
} from '@work/application/mappers/tool-manifest.mapper';
import { ApprovalNeeded } from '@work/domain/value-objects/approval-needed.vo';
import {
  builtInTool,
  PULL_REQUEST,
} from '@work/domain/value-objects/built-in-tools';
import { DeclaredTool } from '@work/domain/value-objects/declared-tool.vo';
import { describe, expect, it } from 'vitest';

const BODY = {
  name: 'body',
  schema: InputSchema.ofType('string'),
  description: null,
  required: true,
  defaulted: false,
  stdin: false,
};

const tool = (
  approval: ApprovalNeeded | null,
  providedBy: string | null = null,
) =>
  DeclaredTool.of({
    readOnly: false,
    tool: Tool.of('linear.comment'),
    description: 'Comment on the issue.',
    inputs: [BODY],
    approval,
    providedBy,
  });

describe('toolManifestOf', () => {
  it('tells the agent to say what it wants to do, where a person approves the call', () => {
    const manifest = toolManifestOf(
      tool(ApprovalNeeded.of('linear.comment', 'It posts publicly.')),
    );

    expect(manifest.inputs.map((each) => each.name)).toEqual([
      'body',
      'intent',
    ]);
    expect(manifest.inputs[1]?.required).toBe(false);
    expect(manifest.description).toContain('--intent');
    expect(
      manifest.inputs.find((each) => each.name === 'intent')?.description,
    ).toContain('at most 500 characters');
  });

  it('says why a person approves the call, apart from what the tool does', () => {
    const manifest = toolManifestOf(
      tool(ApprovalNeeded.of('linear.comment', 'It posts publicly.')),
    );

    expect(manifest.approval).toEqual({ because: 'It posts publicly.' });
    expect(manifest.description).toContain('It posts publicly.');
  });

  it('says what the tool answered before', () => {
    const inferredOutput = { type: 'string' };
    const inferred = DeclaredTool.of({
      readOnly: false,
      tool: Tool.of('linear.comment'),
      description: 'Comment on the issue.',
      inferredOutput,
    });

    expect(toolManifestOf(inferred).output).toEqual(inferredOutput);
    expect(toolManifestOf(tool(null))).not.toHaveProperty('output');
  });

  it('names the integration the tool comes from', () => {
    expect(toolManifestOf(tool(null, 'Linear')).integration).toBe('Linear');
    expect(toolManifestOf(tool(null))).not.toHaveProperty('integration');
  });

  it('requires nothing more of a tool nobody approves', () => {
    const manifest = toolManifestOf(tool(null));

    expect(manifest.inputs.map((each) => each.name)).toEqual(['body']);
    expect(manifest.description).toBe('Comment on the issue.');
    expect(manifest.approval).toBeNull();
  });
});

describe('trialToolManifestOf (R11-P1-90)', () => {
  it('marks the pull-request tool for the runner to stand in for, and no other', () => {
    const pullRequest = builtInTool(PULL_REQUEST)?.declared;

    expect(pullRequest && trialToolManifestOf(pullRequest)).toMatchObject({
      name: 'pull-request',
      standIn: true,
    });
    expect(trialToolManifestOf(tool(null, 'linear'))).not.toHaveProperty(
      'standIn',
    );
    expect(pullRequest && toolManifestOf(pullRequest)).not.toHaveProperty(
      'standIn',
    );
  });
});
