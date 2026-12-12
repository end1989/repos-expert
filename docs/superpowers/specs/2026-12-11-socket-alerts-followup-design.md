# Socket alerts on 0.2.1: what could be fixed, and why shipping a shrinkwrap was dropped

## What the alerts are

Socket's page for 0.2.1 (read 2026-12-11) shows a 78 supply-chain score and "9 high
alerts" on dependencies:

- **8 of the 9** are "Socket optimized override available" on small helper packages
  (`safer-buffer`, `function-bind`, `gopd`, `has-symbols`, `es-define-property`,
  `side-channel`, `hasown`, `object-assign`). They are the lowest supply-chain scores in
  the tree. They all come through express, which `@modelcontextprotocol/sdk` 1.x
  depends on.
- **The 9th**, "obfuscated code" in `object-inspect@1.14.0` `stringWidthRanges.js`, is a
  false positive. The file is a generated table of Unicode character widths, with an
  `npm run generate:string-width` header. The only fix is reporting it to Socket.
- **The two AI-flagged "security risk" alerts** are on code repos-expert never runs:
  - `@anthropic-ai/sdk`'s `bin/cli`, a migration helper that runs `npx` on a GitHub
    release only when someone types `anthropic-ai-sdk migrate`.
  - An example server inside the MCP SDK's own package.

Express cannot be removed from our side. `@anthropic-ai/claude-agent-sdk` (through 0.3.341)
requires `@modelcontextprotocol/sdk` ^1.29.0 as a peer, and npm installs required peers
automatically. Moving our server to MCP's v2 package, which drops express, would add a
second MCP SDK rather than remove the first.

## What this change does

- Refreshes `package-lock.json` with `npm update --before <today − 7 days>`, the same
  7-day cooldown Dependabot uses. Users resolve dependencies fresh, because npm ignores a
  published lockfile. Dependabot's version PRs move direct dependencies only, so between
  refreshes CI tests older indirect dependencies than users get.
- Adds that refresh to the release routine in AGENTS.md.
- Says in the README that the Agent SDK is not open source. Its `LICENSE.md` makes use
  subject to Anthropic's legal agreements. Its `license` field, "SEE LICENSE IN
  README.md", is what Socket's two licence alerts are about.

## Rejected: ship the lockfile as npm-shrinkwrap.json

The aim was for npm installs to get exactly the tested tree. It was built, then dropped
after an end-to-end check:

- A global install of the packed tarball, with the shrinkwrap inside, resolved
  `@anthropic-ai/sdk` 1.20.0. A control install without it did the same. The locked
  version was 1.17.0.
- npm's arborist honours a dependency's shrinkwrap only when the registry's metadata sets
  `_hasShrinkwrap` (`@npmcli/arborist/lib/node.js:173`, npm 11.16). We could not confirm
  that the public registry ever sets it. Twenty popular CLIs checked on 2026-12-11 all
  report `false`. The files of 19 of them could be listed, and none of those ships a
  shrinkwrap.
- npm 12 removed shrinkwrap support altogether
  ([npm/cli#9262](https://github.com/npm/cli/pull/9262), merged 2026-04-21). npm's
  `latest` is 12.2.3.
- npm's suggested replacement, `bundleDependencies`, would bake in the release runner's
  platform. Linux binaries of the Agent SDK would ship to Windows and macOS users, and the
  tarball would grow by hundreds of MB.

Committing `npm-shrinkwrap.json` in place of `package-lock.json` would also have risked
Dependabot coverage. GitHub's dependency graph documents only `package-lock.json` for npm.

Also rejected: replacing `commander` with `node:util` `parseArgs`. It would remove one
dependency and one shell-access alert at the cost of rewriting a 544-line CLI's parsing.
