# Release checklist

1. Confirm the GitHub Actions **Test** workflow is green for the intended commit on `main`. Keep the version in `package.json` and `package-lock.json` aligned.
2. Run `npm ci --offline --ignore-scripts`, `npm run playground` and `git diff --exit-code -- docs/index.html`. Open the demo and check phone and desktop layouts.
3. Run `npm run release:check`. The package test checks the file allowlist, the gzip and tarball budgets, an offline installation, both module loaders and all JavaScript examples in the README. The final npm command is a dry run.
4. Review the output of `npm run benchmark` and any changed transport behavior. Before claiming live interoperability, check test channels with the application's own credentials and permission. The included delivery tests use mocks.
5. On release day, confirm the npm account, registry and package name. Run `npm whoami --registry=https://registry.npmjs.org/`. The npm version and monthly download badges have no registry data before first publication.
6. When publication is authorized, publish the verified archive using `npm publish ./artifacts/chat-markdown-splitter-0.2.0.tgz --access public --registry=https://registry.npmjs.org/`. Adjust the filename for later versions. Supply two-factor authentication through npm when prompted.
7. Verify the public tarball integrity and install it by exact version in a clean consumer. Check the README, links and badges on GitHub and npm. Tag only the released commit.

The test workflow has read-only repository permissions and never publishes to npm.
