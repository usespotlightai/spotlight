import { RUN_LIFECYCLE } from '@runs/domain/lifecycles/run.lifecycle';
import {
  LEASED_RUN_STATES,
  OPEN_RUN_STATES,
  RUN_STATES,
  TERMINAL_RUN_STATES,
} from '@runs/domain/value-objects/run-state';
import { describe, expect, it } from 'vitest';

describe('RUN_LIFECYCLE', () => {
  it('ends a run in the terminal run states', () => {
    expect(TERMINAL_RUN_STATES).toEqual(RUN_LIFECYCLE.terminal);
  });

  it('keeps every other run state open', () => {
    expect(OPEN_RUN_STATES).toEqual(
      RUN_STATES.filter((state) => !RUN_LIFECYCLE.isTerminal(state)),
    );
  });

  it('leases a run only while it is claimed', () => {
    expect(LEASED_RUN_STATES).toEqual([RUN_LIFECYCLE.transitions.claim.to]);
  });
});
