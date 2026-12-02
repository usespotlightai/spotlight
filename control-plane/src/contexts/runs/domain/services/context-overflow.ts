// A harness turn that failed because the conversation no longer fit the model's context window. The run's last context reading is from before the read that overflowed it, so that reading understates how full the context was.

// Claude Code relays the API's "Prompt is too long" (with or without the token counts after it), or "input length and `max_tokens` exceed context limit". Codex says "Codex ran out of room in the model's context window" or relays the OpenAI API's "context_length_exceeded" / "This model's maximum context length is N tokens".
const CONTEXT_OVERFLOWED =
  /\bprompt is too long\b|\bexceed(?:s|ed)? (?:the )?context (?:limit|window)\b|\bran out of room in the model'?s context window\b|\bcontext_length_exceeded\b|\bmaximum context length is \d+ tokens\b|\binput exceeds the context window\b/i;

// A harness error is one short line. Longer text, or text on more than one line, is not one: it may be the agent's own words quoting the error.
const LONGEST_HARNESS_ERROR = 400;

export const overflowedContext = (error: string): boolean =>
  error.length <= LONGEST_HARNESS_ERROR &&
  !error.includes('\n') &&
  CONTEXT_OVERFLOWED.test(error);
