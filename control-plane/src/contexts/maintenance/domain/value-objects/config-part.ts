export interface ConfigPart {
  readonly kind: 'skill' | 'tool';
  readonly name: string;
}

const TOOL_SUBJECT = 'tool:';

export const subjectOfPart = (part: ConfigPart): string =>
  part.kind === 'tool' ? `${TOOL_SUBJECT}${part.name}` : part.name;

export const partOfSubject = (subject: string): ConfigPart =>
  subject.startsWith(TOOL_SUBJECT)
    ? { kind: 'tool', name: subject.slice(TOOL_SUBJECT.length) }
    : { kind: 'skill', name: subject };
