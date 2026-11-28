import type {
  CallAttempt,
  ToolOutput,
} from '@integrations/application/ports/integration-runtime.port';
import type {
  LookupAttempt,
  LookupCalling,
  LookupCallsPort,
} from '@integrations/application/ports/lookup-calls.port';

interface CalledTool {
  readonly tool: string;
  readonly written: unknown;
}

interface Answering {
  readonly calling: LookupCalling;
  readonly called: CalledTool[];
}

export const answeringWith = (attempt: LookupAttempt): Answering => {
  const called: CalledTool[] = [];

  return {
    called,
    calling: {
      call: async (tool, written) => {
        called.push({ tool: tool.value, written });
        return attempt;
      },
      request: () => true,
      unwritten: () => undefined,
    },
  };
};

export const answering = (output: ToolOutput): Answering =>
  answeringWith({ kind: 'answered', output, usage: null });

const callsNoTool = async (): Promise<CallAttempt> => {
  throw new Error('This test calls no tool.');
};

export const callingNothing: LookupCalling = {
  call: callsNoTool,
  request: () => true,
  unwritten: () => undefined,
};

export const noLookups: LookupCallsPort = { forRead: () => callingNothing };
