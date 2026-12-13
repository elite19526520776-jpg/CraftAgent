# Contributing

Use Node.js 24 LTS or current 22 LTS. Run `npm ci`, `npm run typecheck`, `npm run lint`, `npm test`, and `npm run build` before opening a pull request. If a change affects game operations, run the Vanilla harness on the affected version and include actual output or the reason the test could not run.

Keep tool schemas strict, action effects bounded, Mineflayer calls outside the MCP layer, and results verifiable against current game state. Add a regression test for timing, safety, or inventory fixes. A new tool needs parameters, result documentation and a deadline.

## Publish a release

1. Verify the version in `package.json`, the lockfile, MCP metadata, changelog and installation examples. Run `npm run release:local`. Inspect the npm package contents and verify `release/SHA256SUMS.txt`.
2. In the authorized GitHub repository, commit the source, package lock and CI configuration. Run the checks workflow and optionally run Vanilla integration for both versions.
3. Tag the reviewed commit `v0.2.0`. Create a GitHub Release for that tag, copy the relevant changelog and attach the three files in `release/`. Keep Vanilla JARs, temporary worlds and credentials local.

With GitHub CLI and an authorized remote after committing and pushing the reviewed source:

```sh
gh release create v0.2.0 --target <REVIEWED_COMMIT> --title "CraftAgent v0.2.0" --notes-file CHANGELOG.md --draft release/craftagent-0.2.0.tgz release/craftagent-skill-v0.2.0.zip release/SHA256SUMS.txt
```

Review the draft before publishing.
