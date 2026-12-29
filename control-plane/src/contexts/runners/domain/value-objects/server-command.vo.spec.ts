import { createHash } from 'node:crypto';

import {
  MAX_COMMAND,
  ServerCommand,
} from '@runners/domain/value-objects/server-command.vo';
import { describe, expect, it } from 'vitest';

const sha256 = (text: string) =>
  createHash('sha256').update(text).digest('hex');

const reported = (...args: string[]) => ServerCommand.reported(args, sha256);

const LONGEST = 'x'.repeat(MAX_COMMAND - 'node'.length - 2);

describe('ServerCommand', () => {
  it('keeps every argument of a command up to the limit', () => {
    const command = reported('node', LONGEST);

    expect(command.args).toEqual(['node', LONGEST]);
    expect(command.digest).toBeNull();
  });

  it('keeps only the digest of a longer command, never part of it', () => {
    const command = reported('node', `${LONGEST}x`);

    expect(command.args).toEqual([]);
    expect(command.digest).toMatch(/^[0-9a-f]{64}$/);
  });

  it('counts the arguments too, so that many short ones are also too long', () => {
    expect(
      reported(...Array.from({ length: MAX_COMMAND }, () => 'x')).args,
    ).toEqual([]);
  });

  it('tells two long commands apart by their last character or where an argument ends', () => {
    const long = reported('node', `${LONGEST}ab`);

    expect(long.equals(reported('node', `${LONGEST}ab`))).toBe(true);
    expect(long.equals(reported('node', `${LONGEST}ac`))).toBe(false);
    expect(long.equals(reported('node', `${LONGEST}a`, 'b'))).toBe(false);
  });

  it('does not take a long command for one with no arguments', () => {
    expect(reported('node', `${LONGEST}x`).equals(reported())).toBe(false);
  });

  it('reads back what it kept', () => {
    for (const command of [
      reported('node', 'vite'),
      reported('node', `${LONGEST}x`),
    ]) {
      expect(
        ServerCommand.of(command.args, command.digest).equals(command),
      ).toBe(true);
    }
  });

  it('keeps the spaces and line breaks around an argument, which a script may need', () => {
    const script = '    a=1\n    b=2\n';

    expect(reported('python', '-c', script).args[2]).toBe(script);
    expect(ServerCommand.of(['python', '-c', script], null).args[2]).toBe(
      script,
    );
  });

  it('reads back a longer command that was stored before there was a limit in total', () => {
    const args = Array.from({ length: 64 }, () => 'x'.repeat(512));

    expect(ServerCommand.of(args, null).args).toEqual(args);
  });

  it('refuses a stored command that has both arguments and a digest', () => {
    expect(() => ServerCommand.of(['node'], sha256('node'))).toThrow(
      'both arguments and a digest',
    );
  });

  it.each(['', 'abc', 'A'.repeat(64)])(
    'refuses the stored digest “%s”, which no command has',
    (digest) => {
      expect(() => ServerCommand.of([], digest)).toThrow('not a SHA-256 one');
    },
  );
});
