// The pull request that undoes a merged pick of Spotlight's that made the station worse.
export const ConfigRevertBody = {
  titleOf(candidate: string, stationKey: string): string {
    return `Revert ${candidate} at the ${stationKey} station`;
  },

  of(reverted: string, stationKey: string): string {
    return `Spotlight's change in ${reverted} made the ${stationKey} station worse, so merging this brings back the config from before it.\n\n🤖 Proposed by Spotlight.`;
  },
};
