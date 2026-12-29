import { createHash } from 'node:crypto';

import {
  KeptServers,
  MAX_KEPT_SERVERS,
} from '@runners/domain/aggregates/kept-servers.aggregate';
import { KeptServersChanged } from '@runners/domain/events/kept-servers-changed.event';
import { InvalidKeptServerError } from '@runners/domain/exceptions/invalid-kept-server.error';
import { KeptServer } from '@runners/domain/value-objects/kept-server.vo';
import { ListeningPort } from '@runners/domain/value-objects/listening-port.vo';
import { SandboxKey } from '@runners/domain/value-objects/sandbox-key.vo';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { SandboxId } from '@shared-kernel/domain/value-objects/sandbox-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const sha256 = (text: string) =>
  createHash('sha256').update(text).digest('hex');

const SANDBOX = SandboxId.of('sandbox_1');

const server = (
  port: number,
  label: string | null = null,
  cwd = '/workspace',
  command = ['node', 'vite'],
  sandboxId = 'sandbox_1',
) =>
  KeptServer.of({
    port,
    address: '127.0.0.1',
    process: 'node',
    command,
    cwd,
    label,
    sandboxId,
  });

const first = (...servers: KeptServer[]) =>
  KeptServers.first({
    workspaceId: WorkspaceId.of('ws_1'),
    key: SandboxKey.of('work/task-task_1'),
    servers,
  });

const portsOf = (kept: KeptServers) => kept.servers.map((each) => each.port);

describe('KeptServers', () => {
  it('puts the latest servers first and names each port once', () => {
    const kept = first(server(5173), server(8000));

    expect(kept.keep(SANDBOX, [server(8000, null, '/workspace/api')])).toBe(
      true,
    );

    expect(portsOf(kept)).toEqual([8000, 5173]);
    expect(kept.serverOn(8000)?.server.cwd).toBe('/workspace/api');
  });

  it('keeps the label of a server kept again with none', () => {
    const kept = first(server(5173, 'Web app'));

    expect(kept.keep(SANDBOX, [server(5173)])).toBe(false);
    expect(kept.serverOn(5173)?.label).toBe('Web app');
  });

  describe('once another sandbox took over a server whose command was too long to keep', () => {
    const LATER = SandboxId.of('sandbox_2');
    const reported = (
      command: string[],
      sandboxId: string,
      {
        label = null,
        cwd = '/workspace',
      }: { label?: string | null; cwd?: string } = {},
    ) =>
      KeptServer.reported(
        {
          port: 6006,
          address: '127.0.0.1',
          process: 'node',
          command,
          cwd,
          label,
          sandboxId,
        },
        sha256,
      );
    const LONG = ['node', '-e', 'x'.repeat(100_000)];
    const takenOver = (cwd?: string) => {
      const kept = first(reported(LONG, 'sandbox_1', { label: 'Docs' }));

      kept.keep(LATER, [reported([], 'sandbox_2', { label: 'Docs', cwd })]);

      return kept;
    };

    it('knows the server again when it starts with that command', () => {
      const kept = takenOver();

      expect(kept.labelOf(reported(LONG, 'sandbox_2').server)).toBe('Docs');

      kept.keep(LATER, [reported(LONG, 'sandbox_2')]);

      expect(kept.serverOn(6006)?.label).toBe('Docs');
      expect(kept.serverOn(6006)?.keptIn(LATER)).toBe(true);
    });

    it('changes nothing when it is reported with no command again', () => {
      expect(
        takenOver().keep(LATER, [reported([], 'sandbox_2', { label: 'Docs' })]),
      ).toBe(false);
    });

    it('gives neither its command nor its label to another process without a command', () => {
      const kept = takenOver();

      kept.keep(LATER, [
        KeptServer.reported(
          {
            port: 6006,
            address: '127.0.0.1',
            process: 'other',
            command: [],
            cwd: '/workspace',
            sandboxId: 'sandbox_2',
          },
          sha256,
        ),
      ]);

      expect(kept.serverOn(6006)?.label).toBeNull();
      expect(kept.serverOn(6006)?.server.command.digest).toBeNull();
    });

    it('does not take a server with another command or in another folder for it', () => {
      expect(
        takenOver().labelOf(reported(['node', 'vite'], 'sandbox_2').server),
      ).toBeNull();
      expect(
        takenOver('/elsewhere').labelOf(
          reported(LONG, 'sandbox_2', { cwd: '/elsewhere' }).server,
        ),
      ).toBeNull();
    });
  });

  it('gives no label to another server on the same port', () => {
    const kept = first(server(5173, 'Web app'));

    kept.keep(SANDBOX, [
      server(5173, null, '/workspace', ['node', 'storybook']),
    ]);

    expect(kept.serverOn(5173)?.label).toBeNull();
  });

  it('labels a listening port only while it runs the command it kept', () => {
    const kept = first(server(5173, 'Web app'));
    const listening = (command: string[]) =>
      ListeningPort.of({
        port: 5173,
        address: '127.0.0.1',
        process: 'node',
        command,
        cwd: '/workspace',
      });

    expect(kept.labelOf(listening(['node', 'vite']))).toBe('Web app');
    expect(kept.labelOf(listening(['node', 'storybook']))).toBeNull();
  });

  it('labels a listening port with a very long command only while it runs that command', () => {
    const facts = (script: string) => ({
      port: 5173,
      address: '127.0.0.1',
      process: 'node',
      command: ['node', '-e', `${'x'.repeat(100_000)}${script}`],
      cwd: '/workspace',
    });
    const kept = first(
      KeptServer.reported(
        { ...facts('a'), label: 'Web app', sandboxId: 'sandbox_1' },
        sha256,
      ),
    );

    expect(kept.labelOf(ListeningPort.reported(facts('a'), sha256))).toBe(
      'Web app',
    );
    expect(kept.labelOf(ListeningPort.reported(facts('b'), sha256))).toBeNull();
  });

  it('says the servers changed when it keeps, changes or forgets them', () => {
    const kept = first(server(5173));
    expect(kept.pullEvents()).toEqual([expect.any(KeptServersChanged)]);

    expect(kept.keep(SANDBOX, [server(5173)])).toBe(false);
    expect(kept.pullEvents()).toEqual([]);

    kept.forget();
    expect(kept.pullEvents()).toEqual([expect.any(KeptServersChanged)]);
  });

  it('says nothing changed when it starts with no servers', () => {
    expect(first().pullEvents()).toEqual([]);
  });

  it('keeps at most sixteen servers and drops the oldest', () => {
    const kept = first();

    for (let port = 3000; port < 3000 + MAX_KEPT_SERVERS + 2; port++) {
      kept.keep(SANDBOX, [server(port)]);
    }

    expect(kept.servers).toHaveLength(MAX_KEPT_SERVERS);
    expect(kept.serverOn(3000)).toBeNull();
    expect(portsOf(kept)[0]).toBe(3000 + MAX_KEPT_SERVERS + 1);
  });

  it('takes a report of exactly sixteen servers', () => {
    const kept = first();

    kept.keep(
      SANDBOX,
      Array.from({ length: MAX_KEPT_SERVERS }, (_, at) => server(3000 + at)),
    );

    expect(kept.servers).toHaveLength(MAX_KEPT_SERVERS);
  });

  it('refuses a report of more than sixteen servers and a label that is too long', () => {
    expect(() =>
      first().keep(
        SANDBOX,
        Array.from({ length: MAX_KEPT_SERVERS + 1 }, (_, at) =>
          server(3000 + at),
        ),
      ),
    ).toThrow(InvalidKeptServerError);
    expect(() => server(5173, 'a'.repeat(61))).toThrow(InvalidKeptServerError);
    expect(server(5173, '  ').label).toBeNull();
  });

  it('replaces the servers another sandbox of the key kept with the report of the new one', () => {
    const kept = first(server(5173, 'Web app'), server(8000));
    const next = SandboxId.of('sandbox_2');

    expect(
      kept.keep(next, [
        server(5173, null, '/workspace', ['node', 'vite'], 'sandbox_2'),
      ]),
    ).toBe(true);
    expect(portsOf(kept)).toEqual([5173]);
    expect(kept.serverOn(5173)?.label).toBeNull();
    expect(() => kept.keep(next, [server(6006)])).toThrow(
      InvalidKeptServerError,
    );
  });

  it('refuses a stored list that names a port twice', () => {
    expect(() =>
      KeptServers.rehydrate({
        workspaceId: WorkspaceId.of('ws_1'),
        key: SandboxKey.of('work/task-task_1'),
        servers: [server(5173), server(5173)],
        version: 0,
      }),
    ).toThrow(InconsistentStateError);
  });
});
