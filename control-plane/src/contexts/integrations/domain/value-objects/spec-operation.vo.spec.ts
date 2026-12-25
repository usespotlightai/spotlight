import {
  type OperationCall,
  SpecOperation,
} from '@integrations/domain/value-objects/spec-operation.vo';
import { InputSchema } from '@shared-kernel/domain/value-objects/input-schema.vo';
import { describe, expect, it } from 'vitest';

const CALL: OperationCall = {
  kind: 'http',
  method: 'GET',
  server: 'https://pets.example',
  path: '/pet/{petId}',
  params: [{ name: 'petId', in: 'path', style: 'simple', explode: false }],
  body: null,
};

const operation = (
  over: Partial<Parameters<typeof SpecOperation.of>[0]> = {},
) =>
  SpecOperation.of({
    name: 'get-pet',
    upstream: 'getPet',
    description: 'Find a pet.',
    inputs: [
      {
        name: 'petId',
        schema: InputSchema.ofType('integer'),
        required: true,
        description: null,
      },
    ],
    writes: false,
    call: CALL,
    ...over,
  });

describe('SpecOperation', () => {
  it('keeps what an operation takes and how it is called', () => {
    expect(operation().takes('petId')).toBe(true);
    expect(operation().call).toEqual(CALL);
  });

  it('is named in lowercase words joined by dashes', () => {
    expect(() => operation({ name: 'getPet' })).toThrow(
      /is not valid\. Use lowercase letters and digits, with single dashes between words, such as create-issue/,
    );
  });

  it('has a name of its own of at most 1024 characters', () => {
    expect(operation({ upstream: 'x'.repeat(1024) }).name).toBe('get-pet');
    expect(() => operation({ upstream: 'x'.repeat(1025) })).toThrow(
      /has a name of 1025 characters\. Spotlight takes names of at most 1024 characters/,
    );
  });

  it('says what is wrong with a name before anything else is read', () => {
    expect(SpecOperation.problemWithName('x'.repeat(1024))).toBeNull();
    expect(SpecOperation.problemWithName('x'.repeat(1025))).toMatch(
      /^has a name of 1025 characters/,
    );
  });

  it('is still read once stored, however long its name', () => {
    const upstream = 'x'.repeat(1025);

    expect(
      SpecOperation.rehydrate({
        name: 'get-pet',
        upstream,
        description: 'Find a pet.',
        inputs: [],
        writes: false,
        call: { kind: 'mcp', tool: upstream },
      }).upstream,
    ).toBe(upstream);
  });

  it('says what it does', () => {
    expect(() => operation({ description: ' ' })).toThrow(/says nothing/);
  });

  it('takes nothing a tool cannot, nor anything twice', () => {
    const named = (name: string) => ({
      name,
      schema: InputSchema.of({}),
      required: false,
      description: null,
    });

    expect(() =>
      operation({ inputs: [named('petId'), named('$select')] }),
    ).toThrow(/takes "\$select"/);
    expect(() =>
      operation({ inputs: [named('petId'), named('json')] }),
    ).toThrow(/takes "json"/);
    expect(() =>
      operation({ inputs: [named('petId'), named('petId')] }),
    ).toThrow(/twice/);
  });

  it('sends only what it takes', () => {
    expect(() => operation({ inputs: [] })).toThrow(/does not take/);
    expect(() =>
      operation({
        call: {
          kind: 'graphql',
          endpoint: 'https://api.linear.app/graphql',
          operation: 'query',
          field: 'issue',
          document: 'query issue($id: String!) { issue(id: $id) { id } }',
          variables: ['id'],
        },
      }),
    ).toThrow(/variable it does not take/);
  });
});
