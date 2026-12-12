# Spotlight

## Context map

The control plane's bounded contexts, the concepts each one owns and who may consume them are in `control-plane/src/context-map.ts`. It is the single source for `npm run arch` (dependency-cruiser rules, owned names, raw SQL) and for `control-plane/docs/context-map.md`.

- A new concept, or a change to an owned concept (its rule, what it publishes, its consumers), updates `context-map.ts` in the same pull request; then run `npm run arch:write`.
- No context re-derives a concept it does not own. It consumes the owner's published port, contract or integration event. A known re-derivation stays listed under the concept's `rederivedIn`, with its finding, until it is fixed.
- Audits check both: a PR that answers an owned question again, or changes one without updating the map, does not pass.
