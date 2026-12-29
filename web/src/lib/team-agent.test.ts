import { describe, expect, it } from 'vitest';

import { teamAgentOf } from '@/lib/agent-response';
import type { AgentPresenceResponseDto } from '@/lib/api';
import {
  busy,
  chatWithAgentPath,
  doingOf,
  needsViewer,
  stateOf,
  waitsForWords,
} from '@/lib/team-agent';
import { teamAgent } from '@/mocks/world/agents';

const presence = (
  over: Partial<AgentPresenceResponseDto>,
): AgentPresenceResponseDto => ({
  agentId: 'juno',
  mainChatId: 'chat_1',
  mood: 'idle',
  doing: null,
  inThread: null,
  waitsFor: null,
  unread: false,
  ...over,
});

const juno = (over: Partial<AgentPresenceResponseDto> = {}) =>
  teamAgentOf(teamAgent('Juno'), presence(over));

describe('stateOf', () => {
  it.each([
    [{ kind: 'you', name: null }, 'Waiting for you'],
    [{ kind: 'person', name: 'Maya' }, 'Waiting for Maya'],
    [{ kind: 'team', name: null }, 'Waiting for the team'],
  ] as const)('names who it waits for', (waitsFor, words) => {
    expect(stateOf(juno({ mood: 'waiting', waitsFor }))).toBe(words);
  });

  it('says that it is queued where the server says that it thinks, and not what about', () => {
    const agent = juno({ mood: 'thinking', doing: 'Reading the builds' });

    expect([stateOf(agent), doingOf(agent)]).toEqual(['Queued', 'Queued']);
    expect(busy(agent.mood)).toBe(false);
    expect(needsViewer(agent)).toBe(false);
  });

  it('gives way to what the agent does', () => {
    const agent = juno({ mood: 'working', doing: 'Reading the builds' });

    expect(doingOf(agent)).toBe('Reading the builds');
  });
});

describe('doingOf', () => {
  it.each([
    [{ kind: 'you', name: null }, 'Working in your thread'],
    [{ kind: 'person', name: 'Maya' }, 'Working in a thread with Maya'],
    [{ kind: 'team', name: null }, 'Working in a thread'],
  ] as const)('says whose thread it works in: %o', (inThread, words) => {
    expect(doingOf(juno({ mood: 'working', inThread }))).toBe(words);
  });

  it('leaves out the ellipsis of a title that was cut', () => {
    expect(doingOf(juno({ mood: 'working', doing: 'Fix the lo…' }))).toBe(
      'Fix the lo',
    );
  });
});

describe('waitsForWords', () => {
  it.each([
    [{ kind: 'you', name: null }, false, 'Waiting for you'],
    [{ kind: 'person', name: 'Maya' }, false, 'Waiting for Maya'],
    [{ kind: 'team', name: null }, false, 'Waiting for the team'],
    [null, false, 'Waiting for the team'],
    [null, true, 'Waiting for you'],
  ] as const)('names whom %o waits for', (waitsFor, isPrivate, words) => {
    expect(waitsForWords(waitsFor, isPrivate)).toBe(words);
  });
});

describe('needsViewer', () => {
  it('is only for the people it waits for', () => {
    const waiting = (kind: 'you' | 'person') =>
      needsViewer(juno({ mood: 'waiting', waitsFor: { kind, name: 'Maya' } }));

    expect(waiting('you')).toBe(true);
    expect(waiting('person')).toBe(false);
  });
});

describe('chatWithAgentPath', () => {
  const at = (
    scope: 'main' | 'thread' | 'private',
    agentId: string | null,
    first?: string,
  ) => chatWithAgentPath('acme', { id: 'chat_1', scope, agentId }, 't', first);

  it('leads to where the chat is on the page of its agent', () => {
    expect(at('main', 'juno')).toBe('/w/acme/team/t/agents/juno');
    expect(at('thread', 'juno')).toBe(
      '/w/acme/team/t/agents/juno?thread=chat_1',
    );
    expect(at('private', 'juno')).toBe(
      '/w/acme/team/t/agents/juno/chats/chat_1',
    );
  });

  it('opens a chat from before agents had names with the first one', () => {
    expect(at('private', null, 'milo')).toBe(
      '/w/acme/team/t/agents/milo/chats/chat_1',
    );
    expect(at('private', null)).toBeNull();
  });
});
