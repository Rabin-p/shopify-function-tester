import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

import { analyzeQuery } from "../src/index.js";
import { fixturePath, schemaSource, TARGET } from "./helpers.js";

const analyze = (query: string) =>
  analyzeQuery(query, schemaSource, { target: TARGET });
const codes = (query: string) => analyze(query).issues.map(({ code }) => code);

describe("cost", () => {
  test("matches the worked example in Shopify's docs", () => {
    const query = readFileSync(
      fixturePath("app/extensions/good/src/run.graphql"),
      "utf8",
    );
    const report = analyze(query);
    expect(report.cost).toBe(8);
    expect(report.issues).toEqual([]);
  });

  test.each([
    ["containers and __typename are free", "{ __typename cart { __typename lines { __typename } } }", 0],
    ["a leaf costs 1", "{ cart { lines { quantity } } }", 1],
    ["hasAnyTag costs 3", '{ cart { buyerIdentity { customer { hasAnyTag(tags: ["a"]) } } } }', 3],
    ["everything in a metafield is free", '{ discount { metafield(key: "k") { value jsonValue } } }', 3],
    ["an alias is charged again", '{ discount { a: metafield(key: "a") { value } b: metafield(key: "b") { value } } }', 6],
    ["a metaobject costs 1, its handle 0 and each field 3", '{ metaobject(handle: "h") { handle field(key: "k") { value } } }', 4],
    ["metaobjects cost 5", '{ metaobjects(type: "t") { handle } }', 5],
    ["inline fragments count", "{ cart { lines { merchandise { __typename ... on ProductVariant { id sku } } } } }", 2],
  ])("%s", (_name, query, cost) => {
    expect(analyze(query).cost).toBe(cost);
  });

  test("a named fragment counts each time it's used", () => {
    const report = analyze(
      "{ cart { lines { ...L } deliveryGroups { cartLines { ...L } } } } fragment L on CartLine { id quantity }",
    );
    expect(report.cost).toBe(4);
    expect(report.fields.map(({ path }) => path)).toContain(
      "cart.deliveryGroups.cartLines.quantity",
    );
  });

  test("30 is allowed and 31 isn't", () => {
    const metafields = Array.from(
      { length: 10 },
      (_, i) => `m${i}: metafield(key: "k${i}") { value }`,
    ).join(" ");
    expect(codes(`{ discount { ${metafields} } }`)).toEqual([]);
    const over = analyze(`{ discount { ${metafields} } cart { lines { id } } }`);
    expect(over.issues).toEqual([
      { code: "cost", message: "Query has complexity of 31, which exceeds max complexity of 30" },
    ]);
  });
});

describe("rejections", () => {
  test("directives, even though they're valid GraphQL", () => {
    expect(
      codes("query Q($a: Boolean! = true) { cart { lines @include(if: $a) { id } } }"),
    ).toEqual(["directive"]);
  });

  test("fields the schema doesn't have", () => {
    const [issue] = analyze("{ cart {\n nope } }").issues;
    expect(issue?.code).toBe("schema");
    expect(issue?.message).toMatch(/nope.*line 2/);
  });

  test("fields that belong to another target", () => {
    const query = "{ fetchResult }";
    expect(codes(query)).toEqual(["restricted-field"]);
    expect(
      analyzeQuery(query, schemaSource, { target: "cart.other.run" }).issues,
    ).toEqual([]);
  });

  test("lists over 100 items", () => {
    const query = (size: number) =>
      `{ cart { buyerIdentity { customer { hasAnyTag(tags: [${'"t",'.repeat(size)}]) } } } }`;
    expect(codes(query(100))).toEqual([]);
    expect(codes(query(101))).toEqual(["list-length"]);
  });

  test("syntax errors are reported, not thrown", () => {
    expect(codes("{ cart {")).toEqual(["syntax"]);
  });

  test("a fragment that includes itself doesn't hang", () => {
    expect(
      codes("{ cart { ...C } } fragment C on Cart { ...C lines { id } }"),
    ).toContain("schema");
  });
});

describe("size", () => {
  test("comments don't count, but a # in a string does", () => {
    const report = analyze('# é\n{ discount { metafield(key: "#k") { value } } } # end');
    expect(report.bytes).toBe('\n{ discount { metafield(key: "#k") { value } } } '.length);
  });

  test("over 3000 bytes is rejected", () => {
    const query = (padding: number) => `{ cart { lines { id } } }${" ".repeat(padding)}`;
    expect(codes(query(3000 - 25))).toEqual([]);
    expect(codes(query(3001 - 25))).toEqual(["size"]);
    expect(codes(`{ cart { lines { id } } } #${"x".repeat(5000)}`)).toEqual([]);
  });
});
