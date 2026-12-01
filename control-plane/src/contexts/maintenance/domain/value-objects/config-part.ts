/** A skill or a tool that a station config gives its runs. */
export interface ConfigPart {
  readonly kind: 'skill' | 'tool';
  readonly name: string;
}

const TOOL_SUBJECT = 'tool:';

/** A skill keeps its bare name as the subject, so the keys of patterns about skills stay as they were. */
export const subjectOfPart = (part: ConfigPart): string =>
  part.kind === 'tool' ? `${TOOL_SUBJECT}${part.name}` : part.name;

export const partOfSubject = (subject: string): ConfigPart =>
  subject.startsWith(TOOL_SUBJECT)
    ? { kind: 'tool', name: subject.slice(TOOL_SUBJECT.length) }
    : { kind: 'skill', name: subject };
