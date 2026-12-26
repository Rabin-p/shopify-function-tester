import { describe, expect, test } from "vitest";

import { checkFunctions, problemCount } from "../src/check.js";
import { setupFunction } from "../src/index.js";
import { fixturePath, TARGET } from "./helpers.js";

describe("check", () => {
  const checks = checkFunctions(fixturePath("app"));
  const find = (handle: string) => checks.find((check) => check.handle === handle);

  test("finds every function in an app", () => {
    expect(checks.map(({ handle }) => handle).sort()).toEqual(["bad", "good"]);
  });

  test("reports what Shopify would reject", () => {
    expect(problemCount([find("good")!])).toBe(0);
    expect(find("bad")?.targets[0]?.problems).toEqual([
      "Directives are not allowed in input queries: @include (line 3)",
      "Query has complexity of 31, which exceeds max complexity of 30",
    ]);
  });
});

describe("setupFunction", () => {
  const good = fixturePath("app/extensions/good");

  test("reads targets and queries without Shopify CLI", async () => {
    const fn = await setupFunction(good, { build: false });
    expect(fn).toMatchObject({ handle: "good", apiVersion: "2026-10", targets: [TARGET] });
    expect(fn.query().cost).toBe(8);
    expect(() => fn.query("nope")).toThrow(`It has: ${TARGET}`);
  });

  test("refuses input the function would never receive", async () => {
    const fn = await setupFunction(good, { build: false });
    await expect(fn.run(TARGET, { cart: {} })).rejects.toThrow(/cart\.lines: missing/);
  });

  test("says how to build a function that isn't built", async () => {
    const fn = await setupFunction(good, { build: false });
    await expect(fn.run(TARGET, {}, { validateInput: false })).rejects.toThrow(/function build/);
  });

  test("explains a folder that isn't a function", async () => {
    await expect(setupFunction(fixturePath("runs"))).rejects.toThrow(/No shopify\.extension\.toml/);
  });
});
