export const RenewalBriefing = {
  // Its answer becomes the summary. Nobody reads it as a message.
  request: [
    'Spotlight continues this conversation in a new session after this. There, you see only your notebook, the summary that you write now, and the latest messages of people.',
    'First correct your notebook with `spotlight tools call update-notebook --revision <number> < notes.md` if something in it is missing or wrong. Do no other work.',
    'Then answer with the summary only. Use these headings:',
    [
      '## Open requests',
      '## Decisions',
      '## Limits people set',
      '## Names and numbers',
      '## Search terms',
    ].join('\n'),
    'Say who asked for what and who decided what. Copy names, ids, links and numbers exactly. Under “Search terms”, list words that find what you leave out: you can search the older messages later. Leave a heading empty when there is nothing under it.',
  ].join('\n\n'),
};
