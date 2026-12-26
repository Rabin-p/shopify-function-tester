import { describe, expect, test } from "vitest";

import { analyzeQuery } from "../src/index.js";
import "../src/vitest.js";
import { makeRun, schemaSource } from "./helpers.js";

describe("toBeWithinLimits", () => {
  test("passes at a limit and fails above it", () => {
    expect(makeRun({ instructions: 11_000_000 })).toBeWithinLimits();
    expect(() =>
      expect(makeRun({ instructions: 14_748_114 })).toBeWithinLimits(),
    ).toThrow("14,748,114 of 11,000,000 instructions (134.1%)");
  });

  test.each([
    ["inputBytes", 128_001],
    ["outputBytes", 40_001],
    ["memoryKiB", 10_241],
    ["moduleBytes", 262_145],
  ])("covers %s", (key, value) => {
    expect(makeRun({ [key]: value })).not.toBeWithinLimits();
    expect(makeRun({ [key]: value - 1 })).toBeWithinLimits();
  });

  test("fails for a crash, however cheap it was", () => {
    const run = makeRun({}, { success: false, logs: "unreachable" });
    expect(() => expect(run).toBeWithinLimits()).toThrow(/crashed:\s+unreachable/);
  });
});

describe("toUseLessThan", () => {
  const run = makeRun({ instructions: 5_500_000 });

  test("takes a share of the limit or a number of instructions", () => {
    expect(run).toUseLessThan("50.1%");
    expect(run).not.toUseLessThan("50%");
    expect(run).toUseLessThan(5_500_001);
    expect(run).not.toUseLessThan(5_500_000);
  });

  test("rejects a budget it can't read", () => {
    expect(() => expect(run).toUseLessThan("80" as any)).toThrow(/percentage/);
    expect(() => expect(run).toUseLessThan(0)).toThrow(/percentage/);
  });
});

test("toSucceed fails for a crash or an invalid result", () => {
  expect(makeRun()).toSucceed();
  expect(makeRun({}, { success: false })).not.toSucceed();
  expect(() =>
    expect(makeRun({}, { outputErrors: ["output.operations: bad"] })).toSucceed(),
  ).toThrow("output.operations: bad");
});

test("toBeDeployable lists the reasons and the expensive fields", () => {
  const metafields = Array.from({ length: 11 }, (_, i) => `m${i}: metafield(key: "k") { value }`);
  const report = analyzeQuery(`{ discount { ${metafields.join(" ")} } }`, schemaSource);
  expect(() => expect(report).toBeDeployable()).toThrow(
    /complexity of 33[\s\S]*3 {2}discount\.m0/,
  );
  expect(analyzeQuery("{ cart { lines { id } } }", schemaSource)).toBeDeployable();
});

test("a matcher on the wrong value explains itself", () => {
  expect(() => expect(Promise.resolve(makeRun())).toBeWithinLimits()).toThrow(/await is missing/);
  expect(() => expect(makeRun()).toBeDeployable()).toThrow(/fn\.query/);
});
