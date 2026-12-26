# shopify-function-tester

[![CI](https://github.com/Rabin-p/shopify-function-tester/actions/workflows/ci.yml/badge.svg)](https://github.com/Rabin-p/shopify-function-tester/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/shopify-function-tester)](https://www.npmjs.com/package/shopify-function-tester)
[![npm downloads](https://img.shields.io/npm/dm/shopify-function-tester)](https://www.npmjs.com/package/shopify-function-tester)
[![jsDelivr hits](https://img.shields.io/jsdelivr/npm/hm/shopify-function-tester)](https://www.jsdelivr.com/package/npm/shopify-function-tester)
[![Release](https://img.shields.io/github/v/release/Rabin-p/shopify-function-tester)](https://github.com/Rabin-p/shopify-function-tester/releases)
[![Node](https://img.shields.io/badge/node-%3E%3D22-339933?logo=node.js&logoColor=white)](https://nodejs.org)
[![Vitest](https://img.shields.io/badge/Vitest-%E2%89%A53.2-6E9F18?logo=vitest&logoColor=white)](https://vitest.dev)
[![Jest](https://img.shields.io/badge/Jest-%E2%89%A529-C21325?logo=jest&logoColor=white)](https://jestjs.io)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

Catch the Shopify Function failures your tests miss.

A function can pass every local test and still fail in production. Shopify's local runner reports success even when a run goes over the instruction limit, and an input query can be valid GraphQL and still be refused at deploy. This package turns both into failing tests, in Vitest or Jest.

```
Shopify would stop this run. It used:
  - 13,717,382 of 11,000,000 instructions (124.7%)
```

> This is an unofficial community package. It isn't made or endorsed by Shopify.

## Check your app now

No setup, and no tests needed. From your app's folder:

```bash
npx shopify-function-tester check        # npm
bunx shopify-function-tester check       # bun
pnpm dlx shopify-function-tester check   # pnpm
yarn dlx shopify-function-tester check   # Yarn 2 or later
```

```
bad extensions/bad · 2026-10
  ✗ cart.lines.discounts.generate.run  cost 31/30, 632/3,000 bytes
      Directives are not allowed in input queries: @include (line 3)
      Query has complexity of 31, which exceeds max complexity of 30
      Most expensive fields:
        3  cart.lines.merchandise.a
        ...
```

It finds every function in the folder and checks:

- query cost and size
- directives, which Shopify refuses in input queries
- fields that aren't in your schema, or aren't allowed for that target
- the size of the Wasm file, if you've built it

It exits with 1 when it finds a problem, so it works as a CI step. Add `--json` for machine-readable output.

## Test your function

```bash
npm install --save-dev shopify-function-tester   # npm
bun add --dev shopify-function-tester            # bun
pnpm add --save-dev shopify-function-tester      # pnpm
yarn add --dev shopify-function-tester           # Yarn
```

You need Node 22 or later and [Shopify CLI](https://shopify.dev/docs/api/shopify-cli), which builds the function and provides the runner. Functions in any language work, because the tests run the compiled Wasm.

### Vitest

```ts
import { expect, test } from "vitest";
import { loadFixtures, setupFunction, withCartLines } from "shopify-function-tester";
import "shopify-function-tester/vitest";

const fn = await setupFunction("extensions/my-discount");
const fixtures = loadFixtures("extensions/my-discount/tests/fixtures");

test.each(fn.targets)("%s has a deployable query", (target) => {
  expect(fn.query(target)).toBeDeployable();
});

test.each(fixtures)("$name", async ({ target, input, expectedOutput }) => {
  const run = await fn.run(target, input);
  expect(run).toSucceed();
  expect(run.output).toEqual(expectedOutput);
});

test("a 50-line cart stays within Shopify's limits", async () => {
  const { target, input } = fixtures[0]!;
  const run = await fn.run(target, withCartLines(input, 50));
  expect(run).toBeWithinLimits();
  expect(run).toUseLessThan("80%");
});
```

### Jest

Jest doesn't support top-level `await` by default, so set up in `beforeAll`:

```js
const { loadFixtures, setupFunction } = require("shopify-function-tester");
require("shopify-function-tester/jest");

const fixtures = loadFixtures("extensions/my-discount/tests/fixtures");
let fn;

beforeAll(async () => {
  fn = await setupFunction("extensions/my-discount");
}, 60_000);

test.each(fixtures)("$name", async ({ target, input, expectedOutput }) => {
  const run = await fn.run(target, input);
  expect(run).toBeWithinLimits();
  expect(run.output).toEqual(expectedOutput);
});
```

You can also list `shopify-function-tester/jest` in `setupFilesAfterEnv`.

### Bun's test runner

```ts
import { expect } from "bun:test";
import { matchers } from "shopify-function-tester";

expect.extend(matchers);
```

### Yarn

- Yarn 4 refuses packages published in the last 24 hours by default, so a new release may take a day to install.
- With Plug'n'Play, TypeScript and `@jest/globals`, also run `yarn add --dev expect` to get the matcher types.
- Vitest 5 needs `vite`, which Yarn doesn't add for you: `yarn add --dev vite`.

## Matchers

| Matcher | Use it on | Fails when |
|---|---|---|
| `toBeDeployable()` | `fn.query(target)` | Shopify would reject the input query |
| `toSucceed()` | `await fn.run(...)` | the function crashed, or its output doesn't fit the target's result type |
| `toBeWithinLimits()` | `await fn.run(...)` | the run crashed or went over any limit below |
| `toUseLessThan("80%")` | `await fn.run(...)` | the run used that share of the instruction limit or more. Also takes a number of instructions |

## API

**`setupFunction(directory, options?)`** builds the function in an extension folder and returns an object to test it with.

- `build: false` skips the build and uses the existing Wasm file.
- `handle` chooses a function when the extension declares several.
- `runnerPath` points to a specific `function-runner`.

**`fn.run(target, input, options?)`** runs the function. The result has `success`, `output`, `logs`, `usage`, `limits`, `scaleFactor` and `outputErrors`.

Input must have exactly the fields your query selects, aliases included. If it doesn't, `run` throws and lists the differences, because the test would be using data your function never receives. Pass `{ validateInput: false }` to skip this.

**`fn.query(target)`** returns the query's `cost`, `bytes`, `issues`, and the cost of each field.

**`loadFixtures(directory)`** reads fixtures in the format Shopify's function templates create.

**`withCartLines(input, count)`** repeats the cart's lines until there are `count` of them. Use it to measure cost. Cart totals don't change, so don't use it to test what the function decides.

**`analyzeQuery(query, schema, { target }?)`** checks a query without a function folder. Both arguments are GraphQL source text.

## Limits it knows

| | Limit |
|---|---|
| Instructions | 11 million \* |
| Input | 128 kB \* |
| Output | 40 kB \* |
| Linear memory | 10 MiB |
| Wasm file | 256 KiB |
| Query cost | 30 |
| Query size, without comments | 3,000 bytes |
| List arguments | 100 items |

\* Rises in proportion for carts over 200 lines, up to 10 times.

These come from [Shopify's docs](https://shopify.dev/docs/api/functions/2026-10) and were last checked on 26 December 2026. They're the same for API versions 2026-01 to 2027-01.

## What it can't tell you

- **Passing isn't a guarantee.** Shopify may reject a query for a reason this package doesn't know about. Please open an issue if you find one.
- **Query variables aren't resolved.** You write the input as it looks after Shopify has run your query, so a wrong `input_variables` setting won't show up here.
- **Shopify CLI may show a lower output limit.** The current runner prints 20 kB, while the docs say 40 kB. This package follows the docs.

## Shopify's own helper

Shopify publishes [`@shopify/shopify-function-test-helpers`](https://github.com/Shopify/shopify-function-test-helpers), which its templates use. It builds and runs functions and validates fixtures, and returns the instruction count without checking it. This package adds the limit and query checks, matchers, and support for Jest's CommonJS mode. Both read the same fixtures, so you can use them side by side.

## Contributing

Issues and pull requests are welcome. Fork the repo, create a branch, and run the checks before you open a pull request. You need [Bun](https://bun.sh) to install the dependencies.

```bash
bun install
npm run verify
```

To also test against a real function, set `FUNCTION_DIR` to a built extension that has fixtures and run `npx vitest run test/e2e.test.ts`.

## License

MIT
