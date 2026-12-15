# Contributing

1. Set up as in the README (`export YARN_NODE_LINKER=node-modules`, `yarn install`).
2. Make the change on a branch. Keep commits small and about one thing; the message body says why.
3. Before pushing:
   ```sh
   yarn test             # lint, typecheck, unit suites
   yarn test:browser     # needs Chrome; CI runs it too
   yarn check:netlify    # the Netlify (Yarn PnP) build of HEAD
   ```
   `yarn lint` fails on warnings. Fix what Biome reports; when a rule must give way, suppress that
   one line with `// biome-ignore <rule>: <reason>`.
4. Open a pull request against `main`. CI runs the same three checks.

Conventions:

- Comments and commit messages in English, present tense, short: what the code does not say.
- `localStorage` only through `src/utils/storage.ts`; format unknown errors with `errorText`.
- An ignored error carries a comment saying why it is safe to ignore.
- A new `scripts/test-*.mjs` goes into the list in `scripts/run-tests.mjs`; the runner fails otherwise.
- Do not edit `*.gen.ts`, `public/firmware/` or the tutorial's `#fw-data` and `#theme-tokens`
  blocks by hand: they come from the firmware repo (see the README). `src/theme.gen.ts` comes from
  `yarn gen:theme`.
