import type { LineMap } from '@work/domain/value-objects/line-map.vo';

export const TeamLines = {
  listed(lines: readonly LineMap[]): string {
    return lines
      .map((line) =>
        [
          `### ${line.name.value} (\`${line.key.value}\`)`,
          line.stations
            .map((station) =>
              [
                `- \`${station.key.value}\` — ${station.name.value}`,
                station.description?.trim(),
              ]
                .filter(Boolean)
                .join(': '),
            )
            .join('\n'),
        ].join('\n\n'),
      )
      .join('\n\n');
  },
};
