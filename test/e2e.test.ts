// Needs Shopify CLI: FUNCTION_DIR=path/to/my-function npx vitest run test/e2e.test.ts
import { join } from "node:path";
import { describe, expect, test } from "vitest";

import { loadFixtures, setupFunction, withCartLines } from "../src/index.js";
import "../src/vitest.js";

const directory = process.env.FUNCTION_DIR;

describe.skipIf(directory === undefined)("a real function", () => {
  test("runs its fixtures, and larger carts cost more", { timeout: 60_000 }, async () => {
    const fn = await setupFunction(directory!, { build: false });
    const fixtures = loadFixtures(join(directory!, "tests/fixtures"));
    for (const { target, input, expectedOutput } of fixtures) {
      expect(fn.query(target)).toBeDeployable();
      const run = await fn.run(target, input);
      expect(run).toSucceed();
      expect(run).toBeWithinLimits();
      expect(run.output).toEqual(expectedOutput);
    }

    const { target, input } = fixtures[0]!;
    const small = await fn.run(target, withCartLines(input, 1));
    const large = await fn.run(target, withCartLines(input, 300));
    expect(large.usage.instructions).toBeGreaterThan(small.usage.instructions);
    expect(large.scaleFactor).toBeCloseTo(1.5);
  });

  test("reports a crash as a result", { timeout: 60_000 }, async () => {
    const fn = await setupFunction(directory!, { build: false });
    const run = await fn.run(fn.targets[0]!, {}, { validateInput: false });
    expect(run.success).toBe(false);
    expect(run).not.toSucceed();
  });
});
