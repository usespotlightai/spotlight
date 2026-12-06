import {
  builtInToolsForChat,
  OPEN_PULL_REQUEST,
  PROPOSE_TASK,
} from '@work/domain/value-objects/built-in-tools';
import { describe, expect, it } from 'vitest';

const offered = () =>
  builtInToolsForChat().map((each) => each.declared.tool.value);

describe('the tools Spotlight enables for a chat', () => {
  it('let a chat propose a task and open a pull request', () => {
    expect(offered()).toEqual(
      expect.arrayContaining([PROPOSE_TASK.value, OPEN_PULL_REQUEST.value]),
    );
  });
});

describe('the inputs of propose-task, as a command line hands them over', () => {
  const proposeTask = builtInToolsForChat().find(
    (each) => each.declared.tool.value === PROPOSE_TASK.value,
  )?.declared;

  const accepted = (blockedBy: unknown) =>
    proposeTask
      ?.accept({
        line: 'delivery',
        station: 'implementation',
        title: 'Retry',
        'blocked-by': blockedBy,
      })
      .texts('blocked-by');

  it('takes one proposal number for blocked-by as a list of one', () => {
    expect(accepted('1')).toEqual(['1']);
  });

  it('takes a JSON list of numbers or of text for blocked-by', () => {
    expect(accepted('[1, 2]')).toEqual(['1', '2']);
    expect(accepted('["1"]')).toEqual(['1']);
  });

  it('takes the flag repeated for blocked-by', () => {
    expect(accepted(['1', '2'])).toEqual(['1', '2']);
  });
});
