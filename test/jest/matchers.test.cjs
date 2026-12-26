// Checks the published CommonJS build in Jest's default mode.
const { matchers, analyzeQuery, LIMITS } = require("shopify-function-tester");
require("shopify-function-tester/jest");

const schema = "type Query { a: Int }";

test("the matchers are registered", () => {
  expect(Object.keys(matchers)).toHaveLength(4);
  expect(analyzeQuery("{ a }", schema)).toBeDeployable();
  expect(analyzeQuery("{ a @skip(if: true) }", schema)).not.toBeDeployable();
  expect(() => expect(analyzeQuery("{ b }", schema)).toBeDeployable()).toThrow(
    /Shopify would reject/,
  );
  expect(LIMITS.queryCost).toBe(30);
});
