import { parse } from "graphql";
import { describe, expect, test } from "vitest";

import { codecOf, encodedBytes } from "../src/encoding.js";
import { loadFixtures, withCartLines } from "../src/index.js";
import { inputProblems, outputProblems } from "../src/input.js";
import { scaleFactor } from "../src/scale.js";
import { fixturePath, schema, TARGET } from "./helpers.js";

describe("scaleFactor", () => {
  const query = parse("{ cart { lines { id } } }");
  const cart = (lines: number) => ({
    cart: { lines: Array.from({ length: lines }, () => ({ id: "1" })) },
  });

  test.each([[0, 1], [200, 1], [201, 1.005], [300, 1.5], [5000, 10]])(
    "%i lines scale the limits by %d",
    (lines, factor) => {
      expect(scaleFactor(schema, query, cart(lines))).toBeCloseTo(factor);
    },
  );

  test("lines are added up across delivery groups", () => {
    const grouped = parse("{ cart { deliveryGroups { cartLines { id } } } }");
    const group = { cartLines: cart(150).cart.lines };
    expect(
      scaleFactor(schema, grouped, { cart: { deliveryGroups: [group, group] } }),
    ).toBeCloseTo(1.5);
  });
});

describe("encodedBytes", () => {
  test.each<[unknown, number]>([
    [null, 1],
    [127, 1], [128, 2], [256, 3], [65_536, 5], [2 ** 32, 9],
    [-32, 1], [-33, 2], [-129, 3], [-32_769, 5],
    [1.5, 9],
    ["a".repeat(31), 32], ["a".repeat(32), 34], ["a".repeat(256), 259],
    [Array(15).fill(0), 16], [Array(16).fill(0), 19],
    [{ a: 1 }, 4],
  ])("MessagePack: %j", (value, bytes) => {
    expect(encodedBytes(value, "messagepack", "input")).toBe(bytes);
  });

  test("Shopify escapes slashes in JSON input, but not in output", () => {
    expect(encodedBytes("a/b", "json", "input")).toBe(6);
    expect(encodedBytes("a/b", "json", "output")).toBe(5);
  });

  test("the module's imports decide the format", () => {
    const codec = (name: string) => codecOf(Buffer.from(`\0asm${name}`));
    expect(codec("shopify_function_v2")).toBe("messagepack");
    expect(codec("shopify_functions_javy_v3")).toBe("messagepack");
    expect(codec("shopify_functions_javy_v1")).toBe("json");
    expect(codec("wasi_snapshot_preview1")).toBe("json");
  });
});

describe("inputProblems", () => {
  const query = parse(`{
    cart {
      buyerIdentity { customer { vip: hasAnyTag(tags: ["VIP"]) } }
      lines {
        quantity
        cost { amount currencyCode }
        merchandise { __typename ... on ProductVariant { sku } ... on CustomProduct { title } }
      }
    }
  }`);
  const line = {
    quantity: 1,
    cost: { amount: "10.0", currencyCode: "USD" },
    merchandise: { __typename: "ProductVariant", sku: null },
  };
  const problems = (change: object, cart: object = {}) =>
    inputProblems(schema, query, {
      cart: { buyerIdentity: null, lines: [{ ...line, ...change }], ...cart },
    });

  test("accepts what the query would return", () => {
    expect(problems({})).toEqual([]);
    expect(problems({ merchandise: { __typename: "CustomProduct", title: "x" } })).toEqual([]);
    expect(problems({}, { buyerIdentity: { customer: { vip: true } } })).toEqual([]);
  });

  test.each<[string, object, RegExp]>([
    ["a missing field", { quantity: undefined }, /^cart\.lines\[0\]\.quantity: missing/],
    ["an extra field", { id: "1" }, /^cart\.lines\[0\]\.id: not selected/],
    ["null for a required field", { quantity: null }, /can't be null/],
    ["a number for a Decimal", { cost: { amount: 10, currencyCode: "USD" } }, /decimals as strings/],
    ["an unknown enum value", { cost: { amount: "1", currencyCode: "XXX" } }, /isn't a CurrencyCode/],
    ["a field from the other union member", { merchandise: { __typename: "CustomProduct", title: "x", sku: "y" } }, /sku: not selected/],
    ["an unknown union member", { merchandise: { __typename: "Nope" } }, /no type "Nope"/],
  ])("rejects %s", (_name, change, message) => {
    const found = problems(change);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatch(message);
  });

  test("an alias is needed, and the original name isn't accepted", () => {
    expect(problems({}, { buyerIdentity: { customer: { hasAnyTag: true } } })).toEqual([
      "cart.buyerIdentity.customer.vip: missing, but the query selects it",
      "cart.buyerIdentity.customer.hasAnyTag: not selected by the query, so the function never receives it",
    ]);
  });
});

describe("outputProblems", () => {
  const problems = (operations: unknown) =>
    outputProblems(schema, TARGET, { operations });

  test("accepts a valid result", () => {
    expect(problems([{ addDiscount: { percentage: 10 } }])).toEqual([]);
  });

  test("rejects missing, unknown and conflicting fields", () => {
    expect(problems([{ addDiscount: {} }])[0]).toMatch(/percentage/);
    expect(problems([{ nope: 1 }]).join()).toMatch(/nope/);
    expect(
      problems([{ addDiscount: { percentage: 1 }, removeDiscount: "1" }]).join(),
    ).toMatch(/one/i);
  });
});

describe("fixtures", () => {
  test("loadFixtures reads the template format", () => {
    const [fixture] = loadFixtures(fixturePath("runs"));
    expect(fixture).toMatchObject({
      name: "one-line",
      target: TARGET,
      expectedOutput: { operations: [] },
    });
  });

  test("loadFixtures fails on a folder with no fixtures", () => {
    expect(() => loadFixtures(fixturePath("app"))).toThrow(/No \.json fixtures/);
  });

  test("withCartLines gives each line its own ID and leaves the original alone", () => {
    const input = { cart: { lines: [{ id: "a", n: 1 }, { id: "b", n: 2 }] } };
    const grown = withCartLines(input, 5);
    expect(grown.cart.lines.map(({ n }) => n)).toEqual([1, 2, 1, 2, 1]);
    expect(new Set(grown.cart.lines.map(({ id }) => id)).size).toBe(5);
    expect(input.cart.lines).toHaveLength(2);
    expect(() => withCartLines({ cart: { lines: [] } }, 5)).toThrow(/at least one/);
  });
});
