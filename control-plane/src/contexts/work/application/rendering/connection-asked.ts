import type { ConnectionMissingDto } from '@work/application/ports/integration-tool-calls.port';
import type { DeclaredTool } from '@work/domain/value-objects/declared-tool.vo';

const hostOf = (missing: ConnectionMissingDto): string =>
  missing.host ?? 'another host';

const unmet = (missing: ConnectionMissingDto): string => {
  switch (missing.because) {
    case 'refresh-failed':
      return `${missing.integrationName} could not refresh your connection, so it has to be made again`;
    case 'new-host':
      return `${missing.integrationName} was changed and now also uses ${hostOf(missing)}, which you have not agreed to`;
    case 'no-requester':
    case 'not-a-member':
    case 'not-connected':
      return `you haven’t connected ${missing.integrationName} yet`;
  }
};

const next = (missing: ConnectionMissingDto): string =>
  missing.because === 'new-host'
    ? `Connect ${missing.integrationName} again to allow it and I will carry on. Nothing has been sent there.`
    : `Connect ${missing.integrationName} and I will carry on. Nothing has been sent yet.`;

export const ConnectionAsked = {
  body(declared: DeclaredTool, missing: ConnectionMissingDto): string {
    return [
      `I need to use \`${declared.tool.value}\`, which acts as you in ${missing.integrationName}, and ${unmet(missing)}.`,
      next(missing),
    ].join('\n\n');
  },

  busy(missing: ConnectionMissingDto): string {
    return `this task is already waiting on someone, so nobody can be asked to connect ${missing.integrationName} until they answer`;
  },

  denial(missing: ConnectionMissingDto): string {
    switch (missing.because) {
      case 'no-requester':
        return `nobody started this task, so there is nobody whose ${missing.integrationName} connection it could act with`;
      case 'not-a-member':
        return `the person who started this task is no longer on the team, so it cannot act with their ${missing.integrationName} connection`;
      case 'refresh-failed':
        return `${missing.integrationName} could not refresh the connection of the person who started this task`;
      case 'new-host':
        return `${missing.integrationName} now also uses ${hostOf(missing)}. The person who started this task has not agreed to that host, so nothing was sent there. Its other hosts still work`;
      case 'not-connected':
        return `the person who started this task hasn’t connected ${missing.integrationName}`;
    }
  },
};
