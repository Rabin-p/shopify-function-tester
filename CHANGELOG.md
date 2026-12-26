# Changelog

## 0.1.0

First release.

- `shopify-function-tester check` finds input queries that Shopify would reject, and Wasm files that are too large.
- `setupFunction()` builds a function and runs it with Shopify's function-runner.
- Matchers for Vitest and Jest: `toBeDeployable`, `toSucceed`, `toBeWithinLimits` and `toUseLessThan`.
- `loadFixtures()` and `withCartLines()`.
