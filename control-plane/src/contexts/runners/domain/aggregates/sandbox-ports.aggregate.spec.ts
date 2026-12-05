import { SandboxPorts } from '@runners/domain/aggregates/sandbox-ports.aggregate';
import { ListeningPort } from '@runners/domain/value-objects/listening-port.vo';
import { SandboxId } from '@shared-kernel/domain/value-objects/sandbox-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const port = (number: number, process = 'node', title?: string) =>
  ListeningPort.of({
    port: number,
    address: '127.0.0.1',
    process,
    command: [process, 'serve'],
    cwd: '/workspace',
    title,
  });

const first = (ports: readonly ListeningPort[]) =>
  SandboxPorts.firstReport({
    sandboxId: SandboxId.of('sbx_1'),
    workspaceId: WorkspaceId.of('ws_1'),
    ports,
  });

const kinds = (ports: SandboxPorts) =>
  ports.pullEvents().map((each) => each.kind);

describe('SandboxPorts', () => {
  it('says the ports changed when the first report names a port', () => {
    expect(kinds(first([port(5173)]))).toEqual(['sandbox.ports-changed']);
  });

  it('says nothing when the first report names no port', () => {
    expect(kinds(first([]))).toEqual([]);
  });

  it('keeps the ports in port order', () => {
    expect(
      first([port(6006), port(3000)]).ports.map((each) => each.port),
    ).toEqual([3000, 6006]);
  });

  it('says nothing when a report repeats the same ports in another order', () => {
    const ports = first([port(3000), port(6006)]);
    ports.pullEvents();

    expect(ports.changesWith([port(6006), port(3000)])).toBe(false);
    ports.report([port(6006), port(3000)]);

    expect(kinds(ports)).toEqual([]);
  });

  it('says the ports changed when a port closes or its process changes', () => {
    const ports = first([port(3000), port(6006)]);
    ports.pullEvents();

    expect(ports.changesWith([port(3000)])).toBe(true);
    ports.report([port(3000)]);
    expect(kinds(ports)).toEqual(['sandbox.ports-changed']);

    ports.report([port(3000, 'python')]);
    expect(kinds(ports)).toEqual(['sandbox.ports-changed']);
  });

  it('says the ports changed when the page title of a port changes', () => {
    const ports = first([port(3000, 'node', 'Sign in')]);
    ports.pullEvents();

    expect(ports.changesWith([port(3000, 'node', 'Sign in')])).toBe(false);
    expect(ports.changesWith([port(3000, 'node', 'Dashboard')])).toBe(true);
    expect(ports.changesWith([port(3000)])).toBe(true);
  });

  it('keeps no title that is empty, and refuses one over 120 characters', () => {
    expect(port(3000, 'node', '  ').title).toBeNull();
    expect(port(3000, 'node', '页'.repeat(120)).title).toHaveLength(120);
    expect(() => port(3000, 'node', 'a'.repeat(121))).toThrow(
      'longer than 120 characters',
    );
  });

  it('refuses a report that names a port twice', () => {
    expect(() => first([port(3000), port(3000)])).toThrow('names a port twice');
  });

  it('refuses a port outside 1 to 65535', () => {
    expect(() => port(0)).toThrow('from 1 to 65535');
    expect(() => port(65_536)).toThrow('from 1 to 65535');
  });
});
