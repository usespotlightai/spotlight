// The request schema of workingCopies, for the definitions of pull pools and trusts.
export const WORKING_COPIES_SCHEMA = {
  type: 'object' as const,
  nullable: true,
  required: ['store'],
  description:
    'Where the hosts keep the working copies of runs. Left out, Spotlight keeps them as archives in its own storage. Each host runs a working copy hook, the program that its working-copy-hook setting names, which opens each sandbox’s workspace from the store and saves each archive as a snapshot. A line’s runs go only to a pool or trust that keeps working copies in the store the line names, or in the workspace’s store when the line names none. Where neither names a store, they go only to a pool or trust that names none',
  properties: {
    store: {
      type: 'string' as const,
      example: 's3://team-a',
      description:
        'The name of the store, which Spotlight does not read: any host whose pool or trust names the same store restores its working copies',
    },
    base: {
      type: 'string' as const,
      nullable: true,
      example: 'base-v1',
      description:
        'The snapshot a new working copy starts from. A run that starts no session of its own also starts from it when the last working copy descends from another base',
    },
  },
};
