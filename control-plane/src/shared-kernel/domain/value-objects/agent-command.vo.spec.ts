import { InvalidAgentCommandError } from '@shared-kernel/domain/exceptions/invalid-agent-command.error';
import { AgentCommand } from '@shared-kernel/domain/value-objects/agent-command.vo';
import { describe, expect, it } from 'vitest';

describe('AgentCommand', () => {
  it('takes a command by its words', () => {
    expect(AgentCommand.of('maintenance check').value).toBe(
      'maintenance check',
    );
    expect(AgentCommand.of('handover').value).toBe('handover');
  });

  it.each([
    '',
    ' maintenance check',
    'rm -rf /',
    'Maintenance',
    'maintenance  check',
  ])('refuses %j', (raw) => {
    expect(AgentCommand.isWellFormed(raw)).toBe(false);
    expect(() => AgentCommand.of(raw)).toThrow(InvalidAgentCommandError);
  });

  it('is the same command as one with the same words', () => {
    expect(
      AgentCommand.of('maintenance check').equals(
        AgentCommand.of('maintenance check'),
      ),
    ).toBe(true);
    expect(
      AgentCommand.of('maintenance check').equals(AgentCommand.of('handover')),
    ).toBe(false);
  });
});
