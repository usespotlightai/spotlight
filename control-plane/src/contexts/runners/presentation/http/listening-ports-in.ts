import type {
  ReportedPort,
  ReportedServer,
} from '@runners/application/services/sandbox-servers.service';

const isText = (value: unknown): value is string => typeof value === 'string';

const isTextList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((each: unknown) => isText(each));

const listOf = (value: unknown): readonly unknown[] | null =>
  Array.isArray(value) ? value : null;

const portOf = (each: unknown): ReportedPort | null =>
  typeof each === 'object' &&
  each !== null &&
  'port' in each &&
  typeof each.port === 'number' &&
  'address' in each &&
  isText(each.address) &&
  'process' in each &&
  isText(each.process) &&
  'command' in each &&
  isTextList(each.command) &&
  'cwd' in each &&
  isText(each.cwd)
    ? {
        port: each.port,
        address: each.address,
        process: each.process,
        command: each.command,
        cwd: each.cwd,
        title: 'title' in each && isText(each.title) ? each.title : null,
      }
    : null;

const labelOf = (each: unknown): string | null | undefined => {
  if (typeof each !== 'object' || each === null || !('label' in each)) {
    return null;
  }

  return isText(each.label) || each.label === null ? each.label : undefined;
};

const everyOf = <T>(
  listed: readonly unknown[] | null,
  read: (each: unknown) => T | null,
): readonly T[] | null => {
  if (!listed) {
    return null;
  }

  const found: T[] = [];

  for (const each of listed) {
    const one = read(each);

    if (one === null) {
      return null;
    }
    found.push(one);
  }

  return found;
};

export const portsIn = (body: unknown): readonly ReportedPort[] | null =>
  everyOf(
    listOf(
      typeof body === 'object' && body !== null && 'ports' in body
        ? body.ports
        : null,
    ),
    portOf,
  );

export const serversIn = (body: unknown): readonly ReportedServer[] | null =>
  everyOf(
    listOf(
      typeof body === 'object' && body !== null && 'servers' in body
        ? body.servers
        : null,
    ),
    (each) => {
      const port = portOf(each);
      const label = labelOf(each);

      return port && label !== undefined ? { ...port, label } : null;
    },
  );
