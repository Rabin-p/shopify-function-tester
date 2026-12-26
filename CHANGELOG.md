# Changelog

## 0.1.2

- Releases are now published to npm from GitHub Actions, with provenance.

## 0.1.1

- Fixed matcher types for `@jest/globals` in Yarn Plug'n'Play. Install `expect` alongside Jest to use them.
- Added install commands for bun, pnpm and Yarn to the README.

## 0.1.0

First release.

- `shopify-function-tester check` finds input queries that Shopify would reject, and Wasm files that are too large.
- `setupFunction()` builds a function and runs it with Shopify's function-runner.
- Matchers for Vitest and Jest: `toBeDeployable`, `toSucceed`, `toBeWithinLimits` and `toUseLessThan`.
- `loadFixtures()` and `withCartLines()`.
