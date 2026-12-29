import { expect, it } from 'vitest';

import { OF_SEVERAL_PARTS } from './values-of-several-parts';
import { valuesNotReadBack } from './values-read-back';

// Read back, but not made of one text, so not tried. Some hold texts too, and this test says nothing of those. Add one to OF_SEVERAL_PARTS to have it tried.
const NOT_TRIED = [
  'BaseBuild',
  'BaseTimings',
  'CallSecretsClaim',
  'CandidateName',
  'CausalChain',
  'CeilingRaise',
  'ChangeChecks',
  'DecisionMerge',
  'DecisionStatus',
  'DeliveryFailure',
  'DraftingJob',
  'EntryPairing',
  'FailureCause',
  'FollowedPullRequest',
  'HealthSampleGroup',
  'HeldOutSplit',
  'MemorySetPlace',
  'MergeabilityDue',
  'ModelUsage',
  'PendingJob',
  'PrincipalRef',
  'Provisioning',
  'PushEndpoint',
  'RequeueCount',
  'ReviewAuthor',
  'RunnerClaim',
  'SearchGate',
  'SearchIteration',
  'SearchReplay',
  'SigningSecret',
  'SpecFetchResult',
  'TimeSpent',
];

it('reads every value back as it was kept', async () => {
  const { judged, unjudged, violations } = await valuesNotReadBack();

  expect(violations).toEqual([]);
  expect(judged).toEqual(expect.arrayContaining(Object.keys(OF_SEVERAL_PARTS)));
  expect(judged.length).toBeGreaterThan(180);
  expect(unjudged).toEqual(NOT_TRIED);
}, 120_000);
